-- ============================================================================================================
-- Anuncios · el ORIGEN REAL de las ventas que no vienen de un anuncio.
--
-- El equipo anota en Superchat el «Origen del Lead» de cada cliente (atributo de selección múltiple: AD112, Web 2, Instagram, Linktree,
-- Referido…). Hasta ahora el panel solo guardaba de ahí el código de anuncio: una venta sin anuncio salía como «Otros» o «Sin anuncio» aunque
-- el equipo supiera de dónde vino. Desde ahora:
--
--  · superchat_leads.origin_label: el «Origen del Lead» tal como está en Superchat (las opciones marcadas, separadas por coma; máx. 120). Es
--    una categoría, no un dato personal. Lo llena la sincronización (api/leads-sync) y el panel al cambiarlo (Anuncios → Ventas).
--  · ads_lead_label(celular, momento): el origen anotado del cliente con ese celular cuando NO vino por un anuncio (su fila no tiene código);
--    prefiere el cliente que escribió antes de la venta. Solo la usan las funciones de Anuncios (nadie la llama directo).
--  · ad_attribution_range: una venta sin anuncio cuyo cliente tiene su origen anotado cuenta en ESE origen («by_origin», una fila por origen):
--    deja de contar como «otros» o «sin anuncio» y sale de las «atribuibles» (como «otros», es un origen conocido que no es un anuncio).
--    Una venta con anuncio (automático o puesto a mano) y las ventas de la web no cambian.
--  · ads_sales: cada venta trae «lead_origin» (ese origen) para mostrarlo en la columna Origen de Anuncios → Ventas.
--
-- NO cambia ventas ni marcas. Es idempotente. Si se publica el código antes de aplicar este SQL, nada se rompe: el panel sigue como antes.
-- ============================================================================================================

alter table public.superchat_leads add column if not exists origin_label text;
alter table public.superchat_leads drop constraint if exists superchat_leads_origin_label_check;
alter table public.superchat_leads add constraint superchat_leads_origin_label_check check (origin_label is null or char_length(origin_label) between 1 and 120);
comment on column public.superchat_leads.origin_label is '«Origen del Lead» del contacto en Superchat tal como está (opciones marcadas, separadas por coma). Lo llenan api/leads-sync y el panel.';

-- ---------- El origen anotado de un cliente que no vino por un anuncio ----------
create or replace function public.ads_lead_label(p_p10 text, p_at timestamptz) returns text
language sql stable security definer set search_path = public as $$
  select l.origin_label from public.superchat_leads l
   where length(p_p10) = 10 and l.phone10 = p_p10 and l.ad_code is null and l.origin_label is not null
   order by (l.arrived_at > p_at), l.arrived_at desc
   limit 1
$$;
revoke all on function public.ads_lead_label(text, timestamptz) from public, anon, authenticated;

-- ---------- Atribución por anuncio de un periodo (con el origen real de las ventas sin anuncio) ----------
create or replace function public.ad_attribution_range(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  m date;
  upto date;
  res jsonb;
begin
  perform public.require_role('admin');
  perform public.ads_check_period(p_from, p_to);
  m := p_from;
  upto := p_to;

  with sales as (
    select b.id, b.created_at, (b.total_cop - b.discount_cop) as net, (b.sale_channel = 'web' and mk.ad_code is null) as is_web,
           coalesce(mk.kind = 'other', false) as is_other, mk.ad_code as mcode, b.sale_channel,
           b.holder_name, b.holder_phone, b.experience_id, nullif(btrim(coalesce(b.plan_name, '')), '') as plan_name,
           right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) as p10
      from public.bookings b left join public.ads_sale_marks mk on mk.booking_id = b.id
     where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
       and public.bogota_date(b.created_at) between m and upto
  ),
  matched as (
    select s.*,
           case when s.mcode is not null then s.mcode when s.is_web or s.is_other then null else (select l.ad_code from public.superchat_leads l
             where length(s.p10) = 10 and l.phone10 = s.p10 and l.ad_code is not null and l.arrived_at <= s.created_at
             order by l.arrived_at limit 1) end as code,
           -- El origen del cliente cuando NO vino por un anuncio (Web 2, Instagram…), tal como lo anotó el equipo en Superchat.
           case when s.is_web or s.mcode is not null then null else public.ads_lead_label(s.p10, s.created_at) end as label
      from sales s
  ),
  why as (
    select x.*,
      case
        when x.is_web then 'web'
        when x.code is not null then 'ok'
        -- Sin anuncio pero con su origen anotado: cuenta en ESE origen (no como «otros» ni como «sin anuncio»).
        when x.label is not null then 'origin'
        when x.is_other then 'other'
        when length(x.p10) <> 10 then 'no_phone'
        when not exists (select 1 from public.superchat_leads l where l.phone10 = x.p10) then 'no_lead'
        when exists (select 1 from public.superchat_leads l where l.phone10 = x.p10 and l.ad_code is not null) then 'late'
        else 'no_code'
      end as reason
      from matched x
  ),
  sales_by_code as (select code, count(*) as n, sum(net) as rev from matched where code is not null group by code),
  leads_by_code as (
    select ad_code as code, count(*) as n from public.superchat_leads
     where ad_code is not null and public.bogota_date(arrived_at) between m and upto group by ad_code),
  codes as (select code from sales_by_code union select code from leads_by_code),
  untagged as (
    select ad_title as title, count(*) as n from public.superchat_leads
     where ad_title is not null and ad_code is null and public.bogota_date(arrived_at) between m and upto
     group by ad_title)
  select jsonb_build_object(
    'month', date_trunc('month', m)::date,
    'from', m,
    'to', upto,
    'sales', jsonb_build_object('count', (select count(*) from sales), 'revenue_cop', coalesce((select sum(net) from sales), 0)),
    'web', jsonb_build_object('count', (select count(*) from matched where is_web), 'revenue_cop', coalesce((select sum(net) from matched where is_web), 0)),
    -- Ventas que el administrador marcó como «otros»: no vienen de anuncios (p. ej. vendidas antes de que empezaran). No cuentan como «sin anuncio».
    'other', jsonb_build_object('count', (select count(*) from why where reason = 'other'), 'revenue_cop', coalesce((select sum(net) from why where reason = 'other'), 0)),
    -- Ventas sin anuncio cuyo cliente tiene su «Origen del Lead» anotado en Superchat (Web 2, Instagram, Referido…): una fila por origen.
    'by_origin', coalesce((
      select jsonb_agg(jsonb_build_object('origin', o.label, 'sales', o.n, 'revenue_cop', o.rev) order by o.rev desc, o.label)
        from (select label, count(*) as n, sum(net) as rev from why where reason = 'origin' group by label) o), '[]'::jsonb),
    'other_sales', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', w.id, 'date', public.bogota_date(w.created_at), 'channel', w.sale_channel, 'net_cop', w.net,
               'name', w.holder_name, 'phone', w.holder_phone, 'product', coalesce(w.plan_name, w.experience_id), 'reason', w.reason)
             order by w.created_at desc, w.id)
        from (select * from why where reason = 'other' order by created_at desc, id limit 50) w), '[]'::jsonb),
    'attributable', jsonb_build_object('count', (select count(*) from why where reason not in ('web', 'other', 'origin')), 'revenue_cop', coalesce((select sum(net) from why where reason not in ('web', 'other', 'origin')), 0)),
    'attributed', jsonb_build_object('count', (select count(*) from matched where code is not null), 'revenue_cop', coalesce((select sum(net) from matched where code is not null), 0)),
    'unattributed', jsonb_build_object(
      'no_phone', (select count(*) from why where reason = 'no_phone'),
      'no_lead', (select count(*) from why where reason = 'no_lead'),
      'no_code', (select count(*) from why where reason = 'no_code'),
      'late', (select count(*) from why where reason = 'late')),
    'unattributed_sales', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', w.id, 'date', public.bogota_date(w.created_at), 'channel', w.sale_channel, 'net_cop', w.net,
               'name', w.holder_name, 'phone', w.holder_phone, 'product', coalesce(w.plan_name, w.experience_id), 'reason', w.reason)
             order by w.created_at desc, w.id)
        from (select * from why where reason not in ('web', 'ok', 'other', 'origin') order by created_at desc, id limit 50) w), '[]'::jsonb),
    'leads', jsonb_build_object(
      'total', (select count(*) from public.superchat_leads where public.bogota_date(arrived_at) between m and upto),
      'with_code', coalesce((select sum(n) from leads_by_code), 0),
      'untagged', coalesce((select sum(n) from untagged), 0),
      -- Clientes de anuncios a los que el servidor les dedujo el código por el título del anuncio (el flujo de Superchat no lo escribió).
      'inferred', (select count(*) from public.superchat_leads where code_inferred and public.bogota_date(arrived_at) between m and upto)),
    'untagged_titles', coalesce((
      select jsonb_agg(jsonb_build_object('title', t.title, 'leads', t.n) order by t.n desc, t.title)
        from (select title, n from untagged order by n desc, title limit 10) t), '[]'::jsonb),
    'by_code', coalesce((
      select jsonb_agg(jsonb_build_object('code', c.code, 'leads', coalesce(l.n, 0), 'sales', coalesce(sc.n, 0), 'revenue_cop', coalesce(sc.rev, 0)) order by c.code)
        from codes c left join leads_by_code l on l.code = c.code left join sales_by_code sc on sc.code = c.code), '[]'::jsonb),
    'sync', jsonb_build_object(
      'leads_total', (select count(*) from public.superchat_leads),
      'last_run_at', (select max(finished_at) from public.superchat_sync_runs),
      'last_ok_at', (select max(finished_at) from public.superchat_sync_runs where ok),
      'last_ok', (select ok from public.superchat_sync_runs order by id desc limit 1),
      'last_error', (select case when ok is false then left(detail->>'error', 200) end from public.superchat_sync_runs order by id desc limit 1),
      'caught_up', (select (detail->>'done')::boolean from public.superchat_sync_runs where ok order by id desc limit 1))
  ) into res;
  return res;
end $$;
revoke all on function public.ad_attribution_range(date, date) from public, anon;
grant execute on function public.ad_attribution_range(date, date) to authenticated;

-- ---------- Lista de ventas del periodo (con el origen real de cada una) ----------
create or replace function public.ads_sales(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform public.require_role('admin');
  perform public.ads_check_period(p_from, p_to);
  with s as (
    select b.id, b.created_at, b.day, b.net, b.is_web, b.channel, b.holder_name, b.experience_id, b.plan_name, b.adults, b.children, b.infants,
           case when k.kind = 'other' then null else b.code end as code, coalesce(k.kind = 'other', false) as is_other,
           (k.booking_id is not null) as manual,
           (select l.ad_code from public.bookings x join public.superchat_leads l
              on l.phone10 = right(regexp_replace(coalesce(x.holder_phone, ''), '\D', '', 'g'), 10)
             where x.id = b.id and l.ad_code is not null and l.arrived_at <= x.created_at
             order by l.arrived_at limit 1) as lead_code,
           (select public.ads_lead_label(right(regexp_replace(coalesce(x.holder_phone, ''), '\D', '', 'g'), 10), x.created_at)
              from public.bookings x where x.id = b.id) as lead_origin
      from public.ads_sales_base(p_from, p_to) b left join public.ads_sale_marks k on k.booking_id = b.id)
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'total', (select count(*) from s),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'day', t.day, 'channel', t.channel, 'name', t.holder_name, 'product', coalesce(t.plan_name, t.experience_id),
               'people', t.adults + t.children + t.infants, 'net_cop', t.net, 'code', t.code, 'other', t.is_other,
               'manual', t.manual, 'lead_code', t.lead_code, 'lead_origin', t.lead_origin)
             order by t.created_at desc, t.id)
        from (select * from s order by created_at desc, id limit 300) t), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke all on function public.ads_sales(date, date) from public, anon;
grant execute on function public.ads_sales(date, date) to authenticated;

notify pgrst, 'reload schema';
