-- ============================================================================================================
-- OPERADOR ALTERNATIVO · Fase 3: reportes, lista de reservas, confirmación al operador y aviso de cambio.
--
--  1. admin_bookings: la misma vista de 20270223000000_transfer_provider_money (cancelaciones, traslados y dinero del proveedor) con 3
--     columnas nuevas AL FINAL: fulfillment, operator_id y operator_name (la lista de reservas marca «Operador alterno»). Las dos
--     migraciones definen la vista idéntica, así el resultado es el mismo en cualquier orden. Requiere aplicar ANTES 20270220000000 y
--     20270223000000_transfer_provider_money.
--  2. alternative_month(mes) y el cierre del mes (month_report): por FECHA DE LA VENTA (igual que «Ventas del mes»), cuántas ventas
--     fueron con capacidad habitual y cuántas con operador alternativo; de las alternativas: valor de la venta, lo que se le paga al
--     operador y la utilidad de Parasail Cartagena, por operador, por asesor y la lista. Totales nuevos: alt_sales_n / alt_sales_cop / alt_pax /
--     alt_cost_cop / alt_margin_cop y regular_sales_n / regular_sales_cop. Siguen contando como ventas normales.
--  3. mark_operator_notified(reserva): el asesor o el administrador marcan que ya le enviaron la confirmación al operador alternativo
--     (botón «Confirmar al operador» de la ficha, que abre WhatsApp con el mensaje armado). Queda la hora en el historial.
--  4. whatsapp_template_settings.operator_change_template_id: la plantilla «aviso_cambio_operador» (Comunicación → WhatsApp →
--     Plantillas). Con ella aprobada, a quien deja de operar una reserva (p. ej. Marine Parasail o el contacto del proveedor cuando la venta pasa a otro barco) le
--     llega un aviso. Vacía: no sale nada automático (la ficha ofrece avisarle a mano).
--
-- SOLO AGREGA. Idempotente y en una transacción.
-- ============================================================================================================
begin;

-- ---------- 1. La vista de reservas del administrador con el operador ----------
create or replace view public.admin_bookings with (security_invoker = true) as
select
  b.id, b.created_at, b.updated_at, b.date, b.slot_id, b.experience_id, b.duration_id, b.adults, b.children,
  (b.adults + b.children) as pax,
  b.holder_name, b.holder_email, b.holder_phone, b.lodging, b.lang,
  b.status as online_status, b.booking_status, b.attendance_status,
  b.total_cop, b.discount_cop, (b.total_cop - b.discount_cop) as payable_cop,
  round(b.total_cop::numeric / nullif(b.adults + b.children, 0))::int as unit_price_cop,
  b.amount_due_cop as deposit_cop,
  f.received_cop, f.refunded_cop, (f.received_cop - f.refunded_cop) as net_paid_cop, f.unverified_cop, f.unverified_n,
  case when (f.received_cop - f.refunded_cop) > 0 and b.booking_status <> 'cancelled'
       then greatest(b.total_cop - b.discount_cop - (f.received_cop - f.refunded_cop), 0) else 0 end as balance_due_cop,
  case
    when f.transfer_out_cop > 0 and f.received_cop - f.refunded_cop <= 0 then 'transferred'
    when f.transfer_out_cop > 0 and f.refunded_cop = f.transfer_out_cop then 'partial_transfer'
    when f.refunded_cop > 0 and f.received_cop - f.refunded_cop <= 0 then 'refunded'
    when f.refunded_cop > 0 then 'partial_refund'
    when f.unverified_n > 0 and f.received_cop - f.refunded_cop < b.total_cop - b.discount_cop then 'in_verification'
    when f.received_cop - f.refunded_cop > 0 and f.received_cop - f.refunded_cop >= b.total_cop - b.discount_cop then 'paid'
    when f.received_cop - f.refunded_cop > 0 then 'partial'
    else 'pending' end as payment_status,
  (b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')) as is_sale,
  b.original_date, b.reschedule_count, b.cancel_reason, b.cancelled_at, b.notes, b.source,
  b.provider_id, pr.name as provider_name, b.advisor_id, st.full_name as advisor_name,
  b.commission_cop, b.commission_rule, b.commission_status, b.settlement_id,
  b.bold_payment_id,
  coalesce(b.attribution->>'utm_source', case when b.attribution->>'fbclid' is not null then 'facebook'
    when b.attribution->>'gclid' is not null then 'google' else 'directo' end) as origin,
  b.sale_channel, b.plan_name, b.hotel_name, b.check_out, b.start_time, b.product_id,
  f.received_us_cop as us_collected_cop, (f.received_provider_cop + public.provider_transfer_net(b.id)) as provider_collected_cop,
  case when b.provider_id is null then null else coalesce(b.commission_cop, 0) - (f.received_provider_cop + public.provider_transfer_net(b.id)) end as provider_net_cop,
  b.holder_document,
  b.infants,
  f.transfer_in_cop, f.transfer_out_cop, f.transfer_value_cop,
  b.cancel_category, b.cancel_provider_id, cp.name as cancel_provider_name,
  -- operador alternativo (20270221000000 / 20270224000000): las mismas columnas al final, para no quitarlas si ya están en la vista.
  b.fulfillment, b.operator_id, op.name as operator_name
from public.bookings b
join public.booking_finance f on f.booking_id = b.id
left join public.providers pr on pr.id = b.provider_id
left join public.staff st on st.user_id = b.advisor_id
left join public.providers cp on cp.id = b.cancel_provider_id
left join public.providers op on op.id = b.operator_id;

-- ---------- 2. El bloque del cierre del mes ----------
create or replace function public.alternative_month(p_period date) returns jsonb
language sql stable security definer set search_path = public as
$$
  with v as (
    select a.id, a.holder_name, a.experience_id, a.plan_name, a.date as activity_date, public.bogota_date(a.created_at) as sale_date,
           a.pax, a.payable_cop, a.commission_cop, a.advisor_name, a.provider_name, b.fulfillment, o.name as operator_name,
           (select x.reason from public.booking_assignments x where x.booking_id = a.id order by x.assigned_at desc limit 1) as reason
      from public.admin_bookings a
      join public.bookings b on b.id = a.id
      left join public.providers o on o.id = b.operator_id
     where a.is_sale
       and public.bogota_date(a.created_at) >= date_trunc('month', p_period)::date
       and public.bogota_date(a.created_at) < (date_trunc('month', p_period) + interval '1 month')::date
  ), alt as (select * from v where fulfillment = 'alternative')
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'regular_sales_n', (select count(*) from v where fulfillment = 'regular'),
      'regular_sales_cop', (select coalesce(sum(payable_cop), 0) from v where fulfillment = 'regular'),
      'alt_sales_n', (select count(*) from alt),
      'alt_sales_cop', (select coalesce(sum(payable_cop), 0) from alt),
      'alt_pax', (select coalesce(sum(pax), 0) from alt),
      'alt_cost_cop', (select coalesce(sum(commission_cop), 0) from alt),
      'alt_margin_cop', (select coalesce(sum(payable_cop - coalesce(commission_cop, 0)), 0) from alt)),
    'by_operator', (select coalesce(jsonb_agg(r order by r.sales_cop desc), '[]') from (
        select coalesce(operator_name, 'Sin operador') as operator_name, coalesce(provider_name, 'Sin proveedor') as provider_name,
               count(*) as n, sum(pax) as pax, sum(payable_cop) as sales_cop, sum(coalesce(commission_cop, 0)) as cost_cop,
               sum(payable_cop - coalesce(commission_cop, 0)) as margin_cop
          from alt group by 1, 2) r),
    'by_advisor', (select coalesce(jsonb_agg(r order by r.sales_cop desc), '[]') from (
        select coalesce(advisor_name, 'Sin asesor (web)') as advisor_name, count(*) as n, sum(payable_cop) as sales_cop,
               sum(payable_cop - coalesce(commission_cop, 0)) as margin_cop
          from alt group by 1) r),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('booking_id', id, 'holder_name', holder_name, 'experience', experience_id, 'plan_name', plan_name,
                'activity_date', activity_date, 'sale_date', sale_date, 'operator_name', operator_name, 'provider_name', provider_name,
                'advisor_name', advisor_name, 'pax', pax, 'sales_cop', payable_cop, 'cost_cop', commission_cop,
                'margin_cop', payable_cop - coalesce(commission_cop, 0), 'reason', reason) order by sale_date, holder_name), '[]') from alt))
$$;
revoke all on function public.alternative_month(date) from public, anon, authenticated;

-- month_report: se toma la versión vigente y se cambia SOLO su final (mismo resultado + las claves nuevas).
create or replace function pg_temp.patch_fn(p_name text, p_from text, p_to text, p_times int default 1) returns void
language plpgsql as
$q$
declare o oid; def text; n int;
begin
  select p.oid into o from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = p_name;
  if o is null then raise notice 'Parche de %: la función no existe en esta base (se omite)', p_name; return; end if;
  def := pg_get_functiondef(o);
  if position(p_to in def) > 0 then return; end if;
  n := (length(def) - length(replace(def, p_from, ''))) / length(p_from);
  if n <> p_times then raise exception 'Parche de %: «%» aparece % veces (se esperaban %)', p_name, p_from, n, p_times; end if;
  execute replace(def, p_from, p_to);
end $q$;

select pg_temp.patch_fn('month_report', $q$  return res;$q$,
  $q$  -- Ventas con capacidad habitual y con operador alternativo (por fecha de la venta): valor, costo del operador y utilidad.
  res := jsonb_set(res, '{totals}', (res->'totals') || (public.alternative_month(s)->'totals'))
         || jsonb_build_object('alternative', public.alternative_month(s) - 'totals');
  return res;$q$);

-- ---------- 3. Confirmación enviada al operador alternativo ----------
create or replace function public.mark_operator_notified(p_booking uuid) returns timestamptz
language plpgsql security definer set search_path = public as
$$
declare r text := public.require_role('admin', 'advisor'); b public.bookings; a uuid; t timestamptz := now();
begin
  select * into b from public.bookings where id = p_booking;
  if not found then raise exception 'not_found'; end if;
  if r = 'advisor' and b.advisor_id is not null and b.advisor_id <> auth.uid() then raise exception 'forbidden' using errcode = '42501'; end if;
  if b.fulfillment <> 'alternative' then raise exception 'not_alternative'; end if;
  select x.id into a from public.booking_assignments x where x.booking_id = p_booking order by x.assigned_at desc limit 1;
  if a is null then raise exception 'not_alternative'; end if;
  update public.booking_assignments set operator_notified_at = t where id = a;
  return t;
end $$;
revoke all on function public.mark_operator_notified(uuid) from public, anon;
grant execute on function public.mark_operator_notified(uuid) to authenticated;

-- ---------- 4. Plantilla del aviso de cambio de operador ----------
alter table public.whatsapp_template_settings add column if not exists operator_change_template_id text not null default '';
alter table public.whatsapp_template_settings drop constraint if exists whatsapp_template_settings_operator_change_ok;
alter table public.whatsapp_template_settings add constraint whatsapp_template_settings_operator_change_ok check (operator_change_template_id ~ '^([A-Za-z0-9_-]{3,80})?$');

notify pgrst, 'reload schema';

commit;
