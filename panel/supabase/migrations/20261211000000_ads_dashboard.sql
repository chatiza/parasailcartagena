-- ============================================================================================================
-- Anuncios · tablero por PERIODO (Hoy, Ayer, 7 y 15 días, mes, personalizado): resumen, informe y lista de ventas.
--
-- Hasta ahora «Anuncios» solo miraba un mes. Esta migración agrega, solo para el administrador:
--   · ad_attribution_range(desde, hasta): la misma atribución por anuncio que ad_attribution(mes), para cualquier periodo.
--     ad_attribution(mes) sigue igual para quien la llame (ahora delega en la de periodo).
--   · ads_summary(desde, hasta): ventas del periodo (cuántas, valor, personas), cuáles vienen de un anuncio, por origen, por experiencia
--     comprada, por experiencia de ENTRADA (la del anuncio por el que llegó el cliente) con sus clientes, la matriz de venta cruzada y las
--     ventas por día. No lleva nombres ni celulares.
--   · ads_sales(desde, hasta): las 300 ventas más recientes del periodo (fecha, cliente, producto, personas, valor, canal y anuncio de origen).
--
-- Reglas (las mismas de siempre): «venta» = reserva confirmada, reprogramada, con reprogramación solicitada o finalizada, por fecha de
-- creación en hora de Colombia y valor neto (total − descuento). Las ventas de la WEB no se atribuyen a anuncios. Un cliente se enlaza por los
-- últimos 10 dígitos del celular con el primer cliente de Superchat con código que escribió antes de la venta. La experiencia de un anuncio
-- sale del 2.º dígito de su código: hoy todos los anuncios de venta (PC-AD…) son de Parasail.
--
-- SOLO AGREGA funciones (y reemplaza ad_attribution con el mismo resultado). Es idempotente.
-- Antes hay que haber aplicado las migraciones de Anuncios (20261205…20261210).
-- ============================================================================================================

-- ---------- Ayudas internas (nadie las llama desde fuera: solo otras funciones de la base) ----------

-- Experiencia de un código de anuncio de venta (2.º dígito = conjunto = experiencia); null si no es un anuncio de venta.
create or replace function public.ads_code_experience(p_code text) returns text
language sql immutable parallel safe set search_path = public as $$
  select case when p_code ~ '^PC-AD[0-9]{3}$' then 'parasail' end
$$;
revoke all on function public.ads_code_experience(text) from public, anon, authenticated;

-- Un periodo válido: de hasta 24 meses atrás a hoy (hora de Colombia), de máximo 400 días.
create or replace function public.ads_check_period(p_from date, p_to date) returns void
language plpgsql stable set search_path = public as $$
declare today date := public.bogota_date(now());
begin
  if p_from is null or p_to is null or p_from > p_to or p_to > today
     or p_from < (date_trunc('month', today) - interval '24 months')::date or p_to - p_from > 400 then
    raise exception 'invalid_date';
  end if;
end $$;
revoke all on function public.ads_check_period(date, date) from public, anon, authenticated;

-- Las ventas del periodo, cada una con el código del anuncio por el que entró su cliente (si lo hay).
create or replace function public.ads_sales_base(p_from date, p_to date)
returns table (id uuid, created_at timestamptz, day date, net bigint, is_web boolean, channel text, holder_name text, experience_id text,
               plan_name text, adults int, children int, infants int, code text)
language sql stable security definer set search_path = public as $$
  select s.id, s.created_at, s.day, s.net, s.is_web, s.channel, s.holder_name, s.experience_id, s.plan_name, s.adults, s.children, s.infants,
         case when s.is_web then null else (
           select l.ad_code from public.superchat_leads l
            where length(s.p10) = 10 and l.phone10 = s.p10 and l.ad_code is not null and l.arrived_at <= s.created_at
            order by l.arrived_at limit 1) end as code
    from (
      select b.id, b.created_at, public.bogota_date(b.created_at) as day, (b.total_cop - b.discount_cop)::bigint as net,
             (b.sale_channel = 'web') as is_web, b.sale_channel as channel, b.holder_name, b.experience_id,
             nullif(btrim(coalesce(b.plan_name, '')), '') as plan_name, b.adults, b.children, coalesce(b.infants, 0) as infants,
             right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) as p10
        from public.bookings b
       where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
         and public.bogota_date(b.created_at) between p_from and p_to
    ) s
$$;
revoke all on function public.ads_sales_base(date, date) from public, anon, authenticated;

-- ---------- Atribución por anuncio de un periodo ----------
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
    select b.id, b.created_at, (b.total_cop - b.discount_cop) as net, (b.sale_channel = 'web') as is_web, b.sale_channel,
           b.holder_name, b.holder_phone, b.experience_id, nullif(btrim(coalesce(b.plan_name, '')), '') as plan_name,
           right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) as p10
      from public.bookings b
     where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
       and public.bogota_date(b.created_at) between m and upto
  ),
  matched as (
    select s.*,
           case when s.is_web then null else (select l.ad_code from public.superchat_leads l
             where length(s.p10) = 10 and l.phone10 = s.p10 and l.ad_code is not null and l.arrived_at <= s.created_at
             order by l.arrived_at limit 1) end as code
      from sales s
  ),
  why as (
    select x.*,
      case
        when x.is_web then 'web'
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
    'attributable', jsonb_build_object('count', (select count(*) from matched where not is_web), 'revenue_cop', coalesce((select sum(net) from matched where not is_web), 0)),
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
        from (select * from why where reason not in ('web', 'ok') order by created_at desc, id limit 50) w), '[]'::jsonb),
    'leads', jsonb_build_object(
      'total', (select count(*) from public.superchat_leads where public.bogota_date(arrived_at) between m and upto),
      'with_code', coalesce((select sum(n) from leads_by_code), 0),
      'untagged', coalesce((select sum(n) from untagged), 0)),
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

-- ad_attribution(mes) sigue igual hacia afuera (mismo resultado y mismos errores): ahora delega en la de periodo.
create or replace function public.ad_attribution(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  today date := public.bogota_date(now());
  this_month date := date_trunc('month', today)::date;
  m date;
begin
  perform public.require_role('admin');
  m := date_trunc('month', coalesce(p_month, today))::date;
  if m > this_month or m < (this_month - interval '24 months')::date then raise exception 'invalid_date'; end if;
  return public.ad_attribution_range(m, least(today, (m + interval '1 month')::date - 1)) || jsonb_build_object('month', m);
end $$;
revoke all on function public.ad_attribution(date) from public, anon;
grant execute on function public.ad_attribution(date) to authenticated;

-- ---------- Resumen e informe del periodo ----------
create or replace function public.ads_summary(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform public.require_role('admin');
  perform public.ads_check_period(p_from, p_to);
  with s as (select * from public.ads_sales_base(p_from, p_to)),
  orig as (
    select case when is_web then 'web' when code like 'PC-AD%' then 'ad' when code like 'PC-TR%' then 'traffic' when channel = 'call' then 'call' else 'whatsapp' end as origin, net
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
        from (values ('ad', 1), ('traffic', 2), ('whatsapp', 3), ('call', 4), ('web', 5)) v(k, ord) left join by_origin o on o.origin = v.k),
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

-- ---------- Lista de ventas del periodo (las 300 más recientes) ----------
create or replace function public.ads_sales(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform public.require_role('admin');
  perform public.ads_check_period(p_from, p_to);
  with s as (select * from public.ads_sales_base(p_from, p_to))
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'total', (select count(*) from s),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'day', t.day, 'channel', t.channel, 'name', t.holder_name, 'product', coalesce(t.plan_name, t.experience_id),
               'people', t.adults + t.children + t.infants, 'net_cop', t.net, 'code', t.code)
             order by t.created_at desc, t.id)
        from (select * from s order by created_at desc, id limit 300) t), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke all on function public.ads_sales(date, date) from public, anon;
grant execute on function public.ads_sales(date, date) to authenticated;

notify pgrst, 'reload schema';
