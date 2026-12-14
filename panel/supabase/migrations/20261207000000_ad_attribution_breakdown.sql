-- ============================================================================================================
-- Anuncios · por qué una venta NO tiene anuncio de origen (y si la sincronización ya está al día).
--
-- ad_attribution() ya decía cuántas ventas del mes se enlazan con un anuncio. Ahora:
--   · Las ventas de la WEB (sale_channel = 'web') ya se registran como «web»: se cuentan aparte ('web') y NO se enlazan con anuncios ni cuentan
--     como «sin anuncio identificado». Solo las ventas por WhatsApp y llamada ('attributable') se atribuyen a un anuncio.
--   · De las ventas por WhatsApp y llamada que NO tienen anuncio, dice cuál es la causa, para saber qué arreglar en vez de adivinar:
--   · no_phone: el celular de la reserva no tiene 10 dígitos (no se puede enlazar).
--   · no_lead : no hay ningún cliente de Superchat con ese celular (la sincronización aún no lo trajo, escribió desde otro número…).
--   · no_code : hay cliente con ese celular, pero ninguno trae código de anuncio («Origen del Lead» vacío).
--   · late    : hay cliente con código, pero escribió DESPUÉS de crearse la venta.
-- y en 'sync' agrega caught_up: si la última corrida buena ya llegó al final de la lista de conversaciones (false = faltan clientes por traer).
--
-- Solo reemplaza la función (create or replace; misma firma, el resultado solo AGREGA campos). Es idempotente.
-- ============================================================================================================

create or replace function public.ad_attribution(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  today date := public.bogota_date(now());
  this_month date := date_trunc('month', today)::date;
  m date;
  upto date;
  res jsonb;
begin
  perform public.require_role('admin');
  m := date_trunc('month', coalesce(p_month, today))::date;
  if m > this_month or m < (this_month - interval '24 months')::date then raise exception 'invalid_date'; end if;
  upto := least(today, (m + interval '1 month')::date - 1);

  with sales as (
    select b.id, b.created_at, (b.total_cop - b.discount_cop) as net, (b.sale_channel = 'web') as is_web,
           right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) as p10
      from public.bookings b
     where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
       and public.bogota_date(b.created_at) between m and upto
  ),
  matched as (
    select s.id, s.net, s.p10, s.created_at, s.is_web,
           case when s.is_web then null else (select l.ad_code from public.superchat_leads l
             where length(s.p10) = 10 and l.phone10 = s.p10 and l.ad_code is not null and l.arrived_at <= s.created_at
             order by l.arrived_at limit 1) end as code
      from sales s
  ),
  why as (
    select
      case
        when is_web then 'web'
        when code is not null then 'ok'
        when length(p10) <> 10 then 'no_phone'
        when not exists (select 1 from public.superchat_leads l where l.phone10 = p10) then 'no_lead'
        when exists (select 1 from public.superchat_leads l where l.phone10 = p10 and l.ad_code is not null) then 'late'
        else 'no_code'
      end as reason
      from matched
  ),
  sales_by_code as (select code, count(*) as n, sum(net) as rev from matched where code is not null group by code),
  leads_by_code as (
    select ad_code as code, count(*) as n from public.superchat_leads
     where ad_code is not null and public.bogota_date(arrived_at) between m and upto group by ad_code),
  codes as (select code from sales_by_code union select code from leads_by_code)
  select jsonb_build_object(
    'month', m,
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
    'leads', jsonb_build_object(
      'total', (select count(*) from public.superchat_leads where public.bogota_date(arrived_at) between m and upto),
      'with_code', coalesce((select sum(n) from leads_by_code), 0)),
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
revoke all on function public.ad_attribution(date) from public, anon;
grant execute on function public.ad_attribution(date) to authenticated;
