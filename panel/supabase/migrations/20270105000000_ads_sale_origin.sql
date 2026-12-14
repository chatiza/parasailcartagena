-- ============================================================================================================
-- Anuncios · CAMBIAR EL ORIGEN de una venta a mano.
--
-- Caso típico: el cliente llegó por un anuncio (escribió por WhatsApp con su código), pero el asesor le pasó el link de la web y compró en
-- línea. La venta queda con canal «web» y, como las ventas de la web no se atribuyen, el anuncio pierde esa venta. Desde ahora el
-- administrador puede decir de qué anuncio viene una venta (de la web, de WhatsApp o de llamada):
--
--  · ads_sale_marks: además de «otros», guarda la marca «ad» con su código de anuncio (ad_code). Una sola marca por venta.
--  · ads_set_sale_origin(venta, código): asigna el anuncio de origen (PC-AD123 o PC-TR12). Solo el administrador y solo ventas contadas
--    (confirmada, reprogramada, con reprogramación solicitada o finalizada). Reemplaza la marca que tuviera.
--  · ads_mark_sale (otros) ahora también reemplaza una marca de anuncio; ads_unmark_sale vuelve la venta a su origen automático.
--  · ads_sales_base, ad_attribution_range, ads_summary y ads_sales: la venta con anuncio asignado cuenta para ESE anuncio (no como web) en la
--    atribución, el resumen, el informe, la lista de ventas, el reporte diario y los reportes a la medida. La marca del administrador manda.
--    ads_sales trae además «manual» (el origen lo puso el administrador) y «lead_code» (el código del primer cliente de Superchat con ese
--    celular, también para las ventas de la web: sirve de sugerencia).
--
-- NO cambia la venta: en Reservas sigue con su canal (web, WhatsApp o llamada). Es idempotente. Requiere 20261221000000_ads_sale_marks.sql.
-- ============================================================================================================

alter table public.ads_sale_marks add column if not exists ad_code text;
alter table public.ads_sale_marks drop constraint if exists ads_sale_marks_kind_check;
alter table public.ads_sale_marks drop constraint if exists ads_sale_marks_kind_code;
alter table public.ads_sale_marks add constraint ads_sale_marks_kind_check check (kind in ('other', 'ad'));
alter table public.ads_sale_marks add constraint ads_sale_marks_kind_code check (
  coalesce((kind = 'ad' and ad_code ~ '^PC-(AD[0-9]{3}|TR[0-9]{2})$') or (kind = 'other' and ad_code is null), false));
comment on table public.ads_sale_marks is 'Origen de una venta puesto por el administrador: «otros» (no viene de anuncios) o «ad» con su código. Solo se escribe con ads_mark_sale / ads_set_sale_origin / ads_unmark_sale.';
comment on column public.ads_sale_marks.ad_code is 'Código del anuncio de origen asignado a mano (solo con kind = ''ad'').';

-- ---------- Asignar el anuncio de origen ----------
create or replace function public.ads_set_sale_origin(p_booking uuid, p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare
  b uuid;
  c text := upper(btrim(coalesce(p_code, '')));
begin
  perform public.require_role('admin');
  if c !~ '^PC-(AD[0-9]{3}|TR[0-9]{2})$' then raise exception 'invalid_data'; end if;
  select x.id into b from public.bookings x
   where x.id = p_booking and x.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed');
  if b is null then raise exception 'not_found'; end if;
  insert into public.ads_sale_marks (booking_id, kind, ad_code, marked_by) values (b, 'ad', c, auth.uid())
  on conflict (booking_id) do update set kind = 'ad', ad_code = excluded.ad_code, marked_by = excluded.marked_by, created_at = now();
end $$;
revoke all on function public.ads_set_sale_origin(uuid, text) from public, anon;
grant execute on function public.ads_set_sale_origin(uuid, text) to authenticated;

-- ---------- «Otros»: igual que antes, pero ahora reemplaza una marca de anuncio ----------
create or replace function public.ads_mark_sale(p_booking uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b record;
begin
  perform public.require_role('admin');
  select x.id, x.created_at, x.sale_channel, right(regexp_replace(coalesce(x.holder_phone, ''), '\D', '', 'g'), 10) as p10
    into b
    from public.bookings x
   where x.id = p_booking and x.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed');
  if b.id is null then raise exception 'not_found'; end if;
  -- Las ventas de la web ya se registran como «web»: no se marcan.
  if b.sale_channel = 'web' then raise exception 'invalid_data'; end if;
  -- Una venta que ya tiene anuncio de origen no se puede marcar como «otros» (se perdería la atribución).
  if length(b.p10) = 10 and exists (
       select 1 from public.superchat_leads l where l.phone10 = b.p10 and l.ad_code is not null and l.arrived_at <= b.created_at) then
    raise exception 'already_attributed';
  end if;
  insert into public.ads_sale_marks (booking_id, kind, ad_code, marked_by) values (b.id, 'other', null, auth.uid())
  on conflict (booking_id) do update set kind = 'other', ad_code = null, marked_by = excluded.marked_by, created_at = now();
end $$;
revoke all on function public.ads_mark_sale(uuid) from public, anon;
grant execute on function public.ads_mark_sale(uuid) to authenticated;

-- ---------- Base de ventas: el anuncio asignado a mano manda (y la venta deja de ser «web» para Anuncios) ----------
create or replace function public.ads_sales_base(p_from date, p_to date)
returns table (id uuid, created_at timestamptz, day date, net bigint, is_web boolean, channel text, holder_name text, experience_id text,
               plan_name text, adults int, children int, infants int, code text)
language sql stable security definer set search_path = public as $$
  select s.id, s.created_at, s.day, s.net, (s.is_web and s.mcode is null) as is_web, s.channel, s.holder_name, s.experience_id, s.plan_name,
         s.adults, s.children, s.infants,
         case when s.mcode is not null then s.mcode when s.is_web then null else (
           select l.ad_code from public.superchat_leads l
            where length(s.p10) = 10 and l.phone10 = s.p10 and l.ad_code is not null and l.arrived_at <= s.created_at
            order by l.arrived_at limit 1) end as code
    from (
      select b.id, b.created_at, public.bogota_date(b.created_at) as day, (b.total_cop - b.discount_cop)::bigint as net,
             (b.sale_channel = 'web') as is_web, b.sale_channel as channel, b.holder_name, b.experience_id,
             nullif(btrim(coalesce(b.plan_name, '')), '') as plan_name, b.adults, b.children, coalesce(b.infants, 0) as infants,
             right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) as p10,
             (select k.ad_code from public.ads_sale_marks k where k.booking_id = b.id and k.kind = 'ad') as mcode
        from public.bookings b
       where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
         and public.bogota_date(b.created_at) between p_from and p_to
    ) s
$$;
revoke all on function public.ads_sales_base(date, date) from public, anon, authenticated;
-- ---------- Atribución por anuncio de un periodo (con «otros» y el anuncio asignado a mano) ----------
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
             order by l.arrived_at limit 1) end as code
      from sales s
  ),
  why as (
    select x.*,
      case
        when x.is_web then 'web'
        when x.is_other then 'other'
        when x.code is not null then 'ok'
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
    'other', jsonb_build_object('count', (select count(*) from matched where is_other), 'revenue_cop', coalesce((select sum(net) from matched where is_other), 0)),
    'other_sales', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', w.id, 'date', public.bogota_date(w.created_at), 'channel', w.sale_channel, 'net_cop', w.net,
               'name', w.holder_name, 'phone', w.holder_phone, 'product', coalesce(w.plan_name, w.experience_id), 'reason', w.reason)
             order by w.created_at desc, w.id)
        from (select * from why where reason = 'other' order by created_at desc, id limit 50) w), '[]'::jsonb),
    'attributable', jsonb_build_object('count', (select count(*) from matched where not is_web and not is_other), 'revenue_cop', coalesce((select sum(net) from matched where not is_web and not is_other), 0)),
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
        from (select * from why where reason not in ('web', 'ok', 'other') order by created_at desc, id limit 50) w), '[]'::jsonb),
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

-- ---------- Resumen del periodo (con el origen «otros» y el anuncio asignado a mano) ----------
create or replace function public.ads_summary(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform public.require_role('admin');
  perform public.ads_check_period(p_from, p_to);
  -- Una venta marcada como «otros» no cuenta como venta de un anuncio aunque su cliente tenga código: la marca del administrador manda.
  with s as (
    select b.id, b.created_at, b.day, b.net, b.is_web, b.channel, b.holder_name, b.experience_id, b.plan_name, b.adults, b.children, b.infants,
           case when k.kind = 'other' then null else b.code end as code, coalesce(k.kind = 'other', false) as is_other
      from public.ads_sales_base(p_from, p_to) b left join public.ads_sale_marks k on k.booking_id = b.id),
  orig as (
    select case when is_web then 'web' when is_other then 'other' when code like 'PC-AD%' then 'ad' when code like 'PC-TR%' then 'traffic' when channel = 'call' then 'call' else 'whatsapp' end as origin, net
      from s),
  by_origin as (select origin, count(*) as n, sum(net) as rev from orig group by origin),
  leads as (
    select public.ads_code_experience(ad_code) as entry, count(*) as n from public.superchat_leads
     where ad_code like 'PC-AD%' and public.bogota_date(arrived_at) between p_from and p_to group by 1),
  sold as (select public.ads_code_experience(code) as entry, count(*) as n, sum(net) as rev from s where code like 'PC-AD%' group by 1)
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'sales', jsonb_build_object(
      'count', (select count(*) from s), 'revenue_cop', coalesce((select sum(net) from s), 0),
      'adults', coalesce((select sum(adults) from s), 0), 'children', coalesce((select sum(children) from s), 0), 'infants', coalesce((select sum(infants) from s), 0)),
    'from_ads', jsonb_build_object('count', (select count(*) from s where code like 'PC-AD%'), 'revenue_cop', coalesce((select sum(net) from s where code like 'PC-AD%'), 0)),
    'by_origin', (
      select jsonb_agg(jsonb_build_object('origin', v.k, 'sales', coalesce(o.n, 0), 'revenue_cop', coalesce(o.rev, 0)) order by v.ord)
        from (values ('ad', 1), ('traffic', 2), ('whatsapp', 3), ('call', 4), ('web', 5), ('other', 6)) v(k, ord) left join by_origin o on o.origin = v.k),
    'by_experience', coalesce((
      select jsonb_agg(jsonb_build_object('experience', x.experience_id, 'sales', x.n, 'revenue_cop', x.rev, 'people', x.people) order by x.rev desc, x.experience_id)
        from (select experience_id, count(*) as n, sum(net) as rev, sum(adults + children + infants) as people from s group by experience_id) x), '[]'::jsonb),
    'by_entry', coalesce((
      select jsonb_agg(jsonb_build_object('entry', e.entry, 'leads', coalesce(l.n, 0), 'sales', coalesce(d.n, 0), 'revenue_cop', coalesce(d.rev, 0)) order by e.entry)
        from (select entry from leads union select entry from sold) e left join leads l on l.entry = e.entry left join sold d on d.entry = e.entry), '[]'::jsonb),
    'cross', coalesce((
      select jsonb_agg(jsonb_build_object('entry', x.entry, 'bought', x.experience_id, 'sales', x.n, 'revenue_cop', x.rev) order by x.entry, x.experience_id)
        from (select public.ads_code_experience(code) as entry, experience_id, count(*) as n, sum(net) as rev from s where code like 'PC-AD%' group by 1, 2) x), '[]'::jsonb),
    'by_day', coalesce((
      select jsonb_agg(jsonb_build_object('day', x.day, 'sales', x.n, 'revenue_cop', x.rev) order by x.day)
        from (select day, count(*) as n, sum(net) as rev from s group by day) x), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke all on function public.ads_summary(date, date) from public, anon;
grant execute on function public.ads_summary(date, date) to authenticated;

-- ---------- Lista de ventas del periodo (con la marca «otros», el anuncio asignado a mano y la sugerencia del cliente) ----------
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
             order by l.arrived_at limit 1) as lead_code
      from public.ads_sales_base(p_from, p_to) b left join public.ads_sale_marks k on k.booking_id = b.id)
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'total', (select count(*) from s),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'day', t.day, 'channel', t.channel, 'name', t.holder_name, 'product', coalesce(t.plan_name, t.experience_id),
               'people', t.adults + t.children + t.infants, 'net_cop', t.net, 'code', t.code, 'other', t.is_other,
               'manual', t.manual, 'lead_code', t.lead_code)
             order by t.created_at desc, t.id)
        from (select * from s order by created_at desc, id limit 300) t), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke all on function public.ads_sales(date, date) from public, anon;
grant execute on function public.ads_sales(date, date) to authenticated;

notify pgrst, 'reload schema';
