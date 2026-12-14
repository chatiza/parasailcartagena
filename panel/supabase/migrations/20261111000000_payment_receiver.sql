-- ============================================================================================================
-- ¿Quién recibió cada pago? (nosotros o el proveedor) y cruce con el proveedor.
--  · payments.received_by: 'us' (por defecto; los pagos en línea siempre) o 'provider'. Se elige al registrar un pago o al
--    vender por WhatsApp / llamada, y un administrador puede corregirlo (set_payment_received_by) mientras no esté liquidado
--    ni en un mes cerrado.
--  · Cruce: saldo con el proveedor = su valor neto (comisión) − lo que él ya cobró a clientes. Positivo: se le paga la diferencia;
--    negativo: el proveedor nos debe. Lo usan la liquidación (neto = comisión + ajustes − cobrado por el proveedor),
--    el resumen por proveedor y el cierre del mes (recaudo por nosotros / por proveedores).
-- ============================================================================================================

alter table public.payments
  add column if not exists received_by text not null default 'us' check (received_by in ('us', 'provider'));
alter table public.payments drop constraint if exists payments_online_received_by_us;
alter table public.payments add constraint payments_online_received_by_us check (kind <> 'online' or received_by = 'us');

alter table public.provider_settlements
  add column if not exists collected_cop int not null default 0,
  add column if not exists net_cop int generated always as (commission_total_cop + adjustments_cop - collected_cop) stored;
comment on column public.provider_settlements.collected_cop is 'Lo que el proveedor ya cobró a los clientes de las reservas de esta liquidación (se descuenta)';
comment on column public.provider_settlements.net_cop is 'Neto del cruce: positivo = se le paga al proveedor; negativo = el proveedor nos debe';

create or replace view public.booking_finance with (security_invoker = true) as
select b.id as booking_id,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual')), 0)::int as received_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind = 'refund'), 0)::int as refunded_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'pending_verification'), 0)::int as unverified_cop,
  (count(p.id) filter (where p.status = 'pending_verification'))::int as unverified_n,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'us'), 0)::int as received_us_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'provider'), 0)::int as received_provider_cop
from public.bookings b left join public.payments p on p.booking_id = b.id
group by b.id;

create or replace view public.booking_finance_def as
select b.id as booking_id,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual')), 0)::int as received_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind = 'refund'), 0)::int as refunded_cop,
  (count(p.id) filter (where p.status = 'pending_verification'))::int as unverified_n,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'us'), 0)::int as received_us_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'provider'), 0)::int as received_provider_cop
from public.bookings b left join public.payments p on p.booking_id = b.id
group by b.id;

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
  f.received_us_cop as us_collected_cop, f.received_provider_cop as provider_collected_cop,
  case when b.provider_id is null then null else coalesce(b.commission_cop, 0) - f.received_provider_cop end as provider_net_cop
from public.bookings b
join public.booking_finance f on f.booking_id = b.id
left join public.providers pr on pr.id = b.provider_id
left join public.staff st on st.user_id = b.advisor_id;


-- Corregir quién recibió un pago (solo administrador): bloqueado si la reserva ya está en una liquidación o el mes está cerrado.
create or replace function public.set_payment_received_by(p_id uuid, p_received_by text, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
declare p public.payments; b public.bookings; recv text := lower(coalesce(p_received_by, ''));
begin
  perform public.require_role('admin');
  if recv not in ('us', 'provider') then raise exception 'invalid_received_by'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  select * into p from public.payments where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if p.kind = 'online' and recv <> 'us' then raise exception 'online_received_by_us'; end if;
  if p.kind = 'refund' then raise exception 'invalid_received_by'; end if;
  select * into b from public.bookings where id = p.booking_id;
  if recv = 'provider' and b.provider_id is null then raise exception 'provider_required'; end if;
  if b.commission_status in ('in_settlement', 'paid') then raise exception 'commission_locked'; end if;
  if public.period_locked(public.bogota_date(p.occurred_at)) then raise exception 'period_closed'; end if;
  perform public.set_reason(p_reason);
  update public.payments set received_by = recv where id = p_id;
end $$;
revoke all on function public.set_payment_received_by(uuid, text, text) from public, anon;
grant execute on function public.set_payment_received_by(uuid, text, text) to authenticated;

drop function if exists public.report_manual_payment(uuid, int, text, timestamptz, text, text);
drop function if exists public.create_manual_sale(text, text, text, text, uuid, text, date, text, date, text, int, int, int, int, text, text);

create or replace function public.report_manual_payment(p_booking uuid, p_amount int, p_method text, p_occurred timestamptz default now(),
                                                         p_reference text default null, p_note text default null, p_received_by text default 'us')
returns uuid language plpgsql security definer set search_path = public as
$$
declare b public.bookings; id uuid; payable int; pending int; recv text := lower(coalesce(p_received_by, 'us'));
begin
  perform public.require_role('admin', 'advisor');
  b := public.visible_booking(p_booking);
  perform 1 from public.bookings bk where bk.id = p_booking for update;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if b.booking_status = 'cancelled' then raise exception 'booking_cancelled'; end if;
  if recv not in ('us', 'provider') then raise exception 'invalid_received_by'; end if;
  if recv = 'provider' and b.provider_id is null then raise exception 'provider_required'; end if;
  if lower(coalesce(p_method, '')) not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  payable := b.total_cop - b.discount_cop;
  select coalesce(sum(amount_cop), 0) into pending from public.payments where booking_id = p_booking and status = 'pending_verification';
  if public.net_paid(p_booking) + pending + p_amount > payable then raise exception 'amount_exceeds_balance'; end if;
  if p_occurred > now() + interval '5 minutes' then raise exception 'future_date'; end if;
  insert into public.payments (booking_id, kind, status, amount_cop, method, reference, note, occurred_at, reported_by, source, received_by)
  values (p_booking, 'manual', 'pending_verification', p_amount, lower(p_method), nullif(btrim(coalesce(p_reference, '')), ''), nullif(btrim(coalesce(p_note, '')), ''),
          coalesce(p_occurred, now()), auth.uid(), 'staff', recv) returning payments.id into id;
  return id;
end $$;

create or replace function public.create_manual_sale(
  p_channel text, p_first_name text, p_last_name text, p_phone text, p_product uuid, p_plan text, p_date date, p_start_time text,
  p_sale_date date, p_hotel text, p_pax int, p_total int, p_discount int, p_deposit int, p_method text, p_notes text default null, p_received_by text default 'us')
returns uuid language plpgsql security definer set search_path = public as
$$
declare r text; id uuid; exp text; phone text; plan text; hotel text; advisor uuid; admin boolean; prod public.sale_products; recv text := lower(coalesce(p_received_by, 'us')); prov uuid; today date; sold date; made timestamptz; tm text;
begin
  r := public.require_role('admin', 'advisor');
  admin := r = 'admin';
  today := public.bogota_date(now());
  if p_channel not in ('whatsapp', 'call') then raise exception 'invalid_channel'; end if;
  if length(btrim(coalesce(p_first_name, ''))) < 1 or length(btrim(coalesce(p_last_name, ''))) < 1
     or length(btrim(p_first_name)) > 60 or length(btrim(p_last_name)) > 60 then raise exception 'invalid_name'; end if;
  phone := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  if length(regexp_replace(phone, '\D', '', 'g')) not between 7 and 15 then raise exception 'invalid_phone'; end if;
  if p_date is null then raise exception 'invalid_date'; end if;
  if p_product is not null then
    select * into prod from public.sale_products sp where sp.id = p_product and sp.active;
    if not found then raise exception 'product_not_found'; end if;
    plan := prod.name;
    exp := coalesce(prod.experience_id, 'otro');
  else
    plan := btrim(coalesce(p_plan, ''));
    if length(plan) < 2 or length(plan) > 120 then raise exception 'plan_required'; end if;
    exp := case lower(plan) when 'parasail' then 'parasail' else 'otro' end;
  end if;
  tm := nullif(btrim(coalesce(p_start_time, '')), '');
  if tm is not null and tm !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_time'; end if;
  sold := coalesce(p_sale_date, today);
  if sold > today then raise exception 'future_date'; end if;
  if sold < today and public.period_locked(sold) then raise exception 'period_closed'; end if;
  made := case when sold = today then now() else ((sold::text || ' 12:00:00-05')::timestamptz) end;
  hotel := nullif(btrim(coalesce(p_hotel, '')), '');
  if hotel is not null and length(hotel) > 120 then raise exception 'hotel_required'; end if;
  if recv not in ('us', 'provider') then raise exception 'invalid_received_by'; end if;
  if p_pax is null or p_pax not between 1 and 200 then raise exception 'invalid_pax'; end if;
  if p_total is null or p_total <= 0 or p_total > 500000000 then raise exception 'invalid_total'; end if;
  if p_discount is null or p_discount < 0 or p_discount >= p_total then raise exception 'invalid_discount'; end if;
  if p_deposit is null or p_deposit < 0 then raise exception 'invalid_amount'; end if;
  if p_deposit > p_total - p_discount then raise exception 'amount_exceeds_balance'; end if;
  if p_deposit > 0 and lower(coalesce(p_method, '')) not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  select user_id into advisor from public.staff where user_id = auth.uid();
  insert into public.bookings (created_at, status, experience_id, date, slot_id, duration_id, adults, children, total_cop, discount_cop, amount_due_cop,
      lang, holder_name, holder_email, holder_phone, lodging, source, booking_status, advisor_id, notes,
      sale_channel, plan_name, start_time, product_id)
  values (made, 'paid', exp, p_date, 'manual', 'manual', p_pax, 0, p_total, p_discount, p_deposit,
      'es', btrim(p_first_name) || ' ' || btrim(p_last_name), '', phone, coalesce(hotel, ''), 'manual', 'confirmed', advisor,
      nullif(btrim(coalesce(p_notes, '')), ''), p_channel, plan, tm, p_product)
  returning bookings.id, bookings.provider_id into id, prov;
  if recv = 'provider' and p_deposit > 0 and prov is null then raise exception 'provider_required'; end if;
  if p_deposit > 0 then
    insert into public.payments (booking_id, kind, status, amount_cop, method, occurred_at, reported_by, verified_by, verified_at, verification_result, source, note, received_by)
    values (id, 'manual', case when admin then 'approved' else 'pending_verification' end, p_deposit, lower(p_method), made, auth.uid(),
            case when admin then auth.uid() end, case when admin then now() end, case when admin then 'manual_aprobado' end, 'staff', 'Abono de la venta manual', case when p_deposit > 0 then recv end);
  end if;
  return id;
end $$;

create or replace function public.create_settlement(p_provider uuid, p_from date, p_to date, p_notes text default null) returns uuid
language plpgsql security definer set search_path = public as
$$
declare sid uuid; total bigint; n int; coll bigint;
begin
  perform public.require_role('admin');
  insert into public.provider_settlements (provider_id, period_from, period_to, commission_total_cop, notes, created_by)
  values (p_provider, p_from, p_to, 0, nullif(btrim(coalesce(p_notes, '')), ''), auth.uid()) returning provider_settlements.id into sid;
  -- Se reclaman las reservas y el total se calcula de lo REALMENTE reclamado (una segunda sesión concurrente reclama 0 y falla).
  with claimed as (
    update public.bookings set settlement_id = sid, commission_status = 'in_settlement'
     where provider_id = p_provider and commission_status = 'pending' and settlement_id is null
       and date between p_from and p_to and date <= public.bogota_date(now())
     returning commission_cop)
  select coalesce(sum(commission_cop), 0), count(*) into total, n from claimed;
  if n = 0 then raise exception 'nothing_to_settle'; end if;
  -- Lo que el proveedor ya cobró a los clientes de estas reservas se descuenta: el neto es lo que realmente se le paga (o nos debe).
  select coalesce(sum(pay.amount_cop), 0) into coll
    from public.payments pay join public.bookings bk on bk.id = pay.booking_id
   where bk.settlement_id = sid and pay.status = 'approved' and pay.kind in ('online', 'manual') and pay.received_by = 'provider';
  update public.provider_settlements set commission_total_cop = total, collected_cop = coll where id = sid;
  return sid;
end $$;

create or replace function public.pay_settlement(p_id uuid, p_method text, p_reference text default null, p_paid_at timestamptz default now()) returns void
language plpgsql security definer set search_path = public as
$$
declare s public.provider_settlements; coll bigint;
begin
  perform public.require_role('admin');
  select * into s from public.provider_settlements where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if s.status <> 'draft' then raise exception 'settlement_not_draft'; end if;
  if exists (select 1 from public.bookings where settlement_id = p_id and booking_status = 'cancelled') then raise exception 'settlement_has_cancelled'; end if;
  if s.commission_total_cop is distinct from (select coalesce(sum(commission_cop), 0) from public.bookings where settlement_id = p_id) then raise exception 'settlement_inconsistent'; end if;
  if public.period_locked(public.bogota_date(coalesce(p_paid_at, now()))) then raise exception 'period_closed'; end if;
  -- El cobro del proveedor se recalcula al cerrar: así incluye lo que se registró después de crear la liquidación.
  select coalesce(sum(pay.amount_cop), 0) into coll
    from public.payments pay join public.bookings bk on bk.id = pay.booking_id
   where bk.settlement_id = p_id and pay.status = 'approved' and pay.kind in ('online', 'manual') and pay.received_by = 'provider';
  update public.provider_settlements set collected_cop = coll where id = p_id;
  update public.provider_settlements set status = 'paid', paid_at = coalesce(p_paid_at, now()), paid_by = auth.uid(),
    payment_method = lower(coalesce(nullif(btrim(p_method), ''), 'otro')), payment_reference = nullif(btrim(coalesce(p_reference, '')), '') where id = p_id;
  update public.bookings set commission_status = 'paid' where settlement_id = p_id;
end $$;

create or replace function public.provider_summary(p_from date, p_to date) returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  return (select coalesce(json_agg(r order by r.name), '[]') from (select q.*, q.owed_now_cop - q.provider_collected_cop as net_owed_now_cop from (
    select p.id, p.name, p.active,
      count(b.id) filter (where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and b.date between p_from and p_to) as bookings,
      coalesce(sum(b.adults + b.children) filter (where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and b.date between p_from and p_to), 0) as passengers,
      coalesce(sum(b.total_cop - b.discount_cop) filter (where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and b.date between p_from and p_to), 0) as sales_cop,
      coalesce(sum(b.commission_cop) filter (where b.commission_status in ('pending', 'in_settlement', 'paid') and b.date between p_from and p_to), 0) as commission_generated_cop,
      coalesce(sum(b.commission_cop) filter (where b.commission_status = 'paid' and b.date between p_from and p_to), 0) as commission_paid_cop,
      coalesce(sum(b.commission_cop) filter (where b.commission_status = 'pending' and b.date between p_from and p_to), 0) as commission_pending_cop,
      (select coalesce(sum(a.amount_cop), 0) from public.settlement_adjustments a join public.provider_settlements s on s.id = a.settlement_id
        where s.provider_id = p.id and s.status <> 'void' and public.bogota_date(a.created_at) between p_from and p_to) as adjustments_cop,
      (select coalesce(sum(s.net_cop), 0) from public.provider_settlements s where s.provider_id = p.id and s.status = 'paid' and public.bogota_date(s.paid_at) between p_from and p_to) as settled_cop,
      -- Saldo pendiente por pagar HOY: comisiones sin pagar + ajustes de liquidaciones en borrador
      coalesce(sum(b.commission_cop) filter (where b.commission_status in ('pending', 'in_settlement')), 0)
        + (select coalesce(sum(s.adjustments_cop), 0) from public.provider_settlements s where s.provider_id = p.id and s.status = 'draft') as owed_now_cop,
      -- Lo que el proveedor ya cobró a clientes de reservas aún sin liquidar, y el saldo para cruzar (negativo = el proveedor nos debe)
      (select coalesce(sum(pay.amount_cop), 0) from public.payments pay join public.bookings bb on bb.id = pay.booking_id
        where bb.provider_id = p.id and bb.commission_status in ('pending', 'in_settlement') and pay.status = 'approved' and pay.kind in ('online', 'manual') and pay.received_by = 'provider') as provider_collected_cop
    from public.providers p left join public.bookings b on b.provider_id = p.id
    group by p.id, p.name, p.active) q) r);
end $$;

create or replace function public.month_report(p_period date) returns jsonb
language plpgsql stable security definer set search_path = public as
$$
declare s date := date_trunc('month', p_period)::date; e date := (date_trunc('month', p_period) + interval '1 month')::date; res jsonb; totals jsonb;
begin
  perform public.require_role('admin');
  select jsonb_build_object(
    'sales_created_n', count(*) filter (where is_sale and public.bogota_date(created_at) >= s and public.bogota_date(created_at) < e),
    'sales_created_cop', coalesce(sum(payable_cop) filter (where is_sale and public.bogota_date(created_at) >= s and public.bogota_date(created_at) < e), 0),
    'activities_n', count(*) filter (where is_sale and date >= s and date < e),
    'activities_pax', coalesce(sum(pax) filter (where is_sale and date >= s and date < e), 0),
    'attended_n', count(*) filter (where is_sale and date >= s and date < e and attendance_status = 'attended'),
    'no_show_n', count(*) filter (where is_sale and date >= s and date < e and attendance_status = 'no_show'),
    'cancellations_n', count(*) filter (where booking_status = 'cancelled' and coalesce(cancel_reason, '') not like 'auto:%' and cancelled_at is not null
                                         and public.bogota_date(cancelled_at) >= s and public.bogota_date(cancelled_at) < e),
    'balance_pending_cop', coalesce(sum(balance_due_cop) filter (where is_sale and date >= s and date < e), 0),
    'commissions_generated_cop', coalesce(sum(commission_cop) filter (where commission_status in ('pending', 'in_settlement', 'paid') and date >= s and date < e), 0),
    'commissions_pending_cop', coalesce(sum(commission_cop) filter (where commission_status = 'pending' and date >= s and date < e), 0)
  ) into totals from public.admin_bookings;

  totals := totals || jsonb_build_object(
    'reschedules_n', (select count(*) from public.booking_changes where approval_status = 'approved' and kind like '%reschedule' and applied_at >= s and applied_at < e),
    'cash_in_cop', (select coalesce(sum(amount_cop), 0) from public.payments where status = 'approved' and kind <> 'refund' and public.bogota_date(occurred_at) >= s and public.bogota_date(occurred_at) < e),
    'cash_in_us_cop', (select coalesce(sum(amount_cop), 0) from public.payments where status = 'approved' and kind <> 'refund' and received_by = 'us' and public.bogota_date(occurred_at) >= s and public.bogota_date(occurred_at) < e),
    'cash_in_provider_cop', (select coalesce(sum(amount_cop), 0) from public.payments where status = 'approved' and kind <> 'refund' and received_by = 'provider' and public.bogota_date(occurred_at) >= s and public.bogota_date(occurred_at) < e),
    'cash_refunds_cop', (select coalesce(sum(amount_cop), 0) from public.payments where status = 'approved' and kind = 'refund' and public.bogota_date(occurred_at) >= s and public.bogota_date(occurred_at) < e),
    'settlements_collected_cop', (select coalesce(sum(collected_cop), 0) from public.provider_settlements where status = 'paid' and public.bogota_date(paid_at) >= s and public.bogota_date(paid_at) < e),
    'settlements_net_cop', (select coalesce(sum(net_cop), 0) from public.provider_settlements where status = 'paid' and public.bogota_date(paid_at) >= s and public.bogota_date(paid_at) < e),
    'commissions_paid_cop', (select coalesce(sum(total_cop), 0) from public.provider_settlements where status = 'paid' and public.bogota_date(paid_at) >= s and public.bogota_date(paid_at) < e),
    'adjustments_cop', (select coalesce(sum(amount_cop), 0) from public.settlement_adjustments where public.bogota_date(created_at) >= s and public.bogota_date(created_at) < e));
  totals := totals || jsonb_build_object('cash_net_cop', (totals->>'cash_in_cop')::bigint - (totals->>'cash_refunds_cop')::bigint);

  res := jsonb_build_object(
    'period', s,
    'totals', totals,
    'by_experience', (select coalesce(jsonb_agg(r), '[]') from (
        select experience_id, count(*) filter (where is_sale and public.bogota_date(created_at) >= s and public.bogota_date(created_at) < e) as sales_n,
               coalesce(sum(payable_cop) filter (where is_sale and public.bogota_date(created_at) >= s and public.bogota_date(created_at) < e), 0) as sales_cop,
               count(*) filter (where is_sale and date >= s and date < e) as activities_n
          from public.admin_bookings group by experience_id order by 1) r),
    'by_provider', (select coalesce(jsonb_agg(r), '[]') from (
        select coalesce(provider_name, 'Sin proveedor') as provider_name,
               count(*) filter (where is_sale and date >= s and date < e) as activities_n, coalesce(sum(pax) filter (where is_sale and date >= s and date < e), 0) as pax,
               coalesce(sum(payable_cop) filter (where is_sale and date >= s and date < e), 0) as sales_cop,
               coalesce(sum(commission_cop) filter (where commission_status in ('pending', 'in_settlement', 'paid') and date >= s and date < e), 0) as commission_cop
          from public.admin_bookings group by provider_name order by 1) r),
    'bookings', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'date', date, 'created', public.bogota_date(created_at), 'experience', experience_id, 'pax', pax,
                    'provider', provider_name, 'payable_cop', payable_cop, 'net_paid_cop', net_paid_cop, 'balance_cop', balance_due_cop, 'status', booking_status,
                    'attendance', attendance_status, 'commission_cop', commission_cop) order by date, created_at), '[]')
          from public.admin_bookings where (date >= s and date < e) or (public.bogota_date(created_at) >= s and public.bogota_date(created_at) < e)),
    -- Diferencias de conciliación: cada una es algo que el administrador debe revisar antes de cerrar.
    'blockers', jsonb_build_object(
        'payments_pending_verification', (select count(*) from public.payments where status = 'pending_verification' and public.bogota_date(occurred_at) >= s and public.bogota_date(occurred_at) < e),
        'changes_pending_approval', (select count(*) from public.booking_changes c join public.bookings b on b.id = c.booking_id where c.approval_status = 'pending' and b.date >= s and b.date < e)),
    'warnings', jsonb_build_object(
        'attendance_pending', (select count(*) from public.admin_bookings where is_sale and date >= s and date < e and date < public.bogota_date(now()) and attendance_status = 'pending'),
        'paid_online_without_ledger', (select count(*) from public.bookings b where b.status = 'paid' and b.date >= s and b.date < e
                                         and not exists (select 1 from public.payments p where p.booking_id = b.id and p.kind = 'online' and p.status = 'approved')),
        'online_amount_differs', (select count(*) from public.payments p join public.bookings b on b.id = p.booking_id
                                   where p.kind = 'online' and p.status = 'approved' and p.amount_cop <> b.amount_due_cop and b.date >= s and b.date < e),
        'sales_without_provider', (select count(*) from public.admin_bookings where is_sale and date >= s and date < e and provider_id is null),
        'provider_without_commission_rule', (select count(*) from public.admin_bookings where is_sale and date >= s and date < e and provider_id is not null and commission_status = 'none'),
        'overpaid', (select count(*) from public.admin_bookings where net_paid_cop > payable_cop and date >= s and date < e),
        'integration_errors_open', (select count(*) from public.integration_log where resolved_at is null and level = 'error' and public.bogota_date(at) >= s and public.bogota_date(at) < e)));
  return res;
end $$;

revoke all on function public.report_manual_payment(uuid, int, text, timestamptz, text, text, text) from public, anon;
grant execute on function public.report_manual_payment(uuid, int, text, timestamptz, text, text, text) to authenticated;
revoke all on function public.create_manual_sale(text, text, text, text, uuid, text, date, text, date, text, int, int, int, int, text, text, text) from public, anon;
grant execute on function public.create_manual_sale(text, text, text, text, uuid, text, date, text, date, text, int, int, int, int, text, text, text) to authenticated;
revoke all on function public.create_settlement(uuid, date, date, text) from public, anon;
grant execute on function public.create_settlement(uuid, date, date, text) to authenticated;
revoke all on function public.pay_settlement(uuid, text, text, timestamptz) from public, anon;
grant execute on function public.pay_settlement(uuid, text, text, timestamptz) to authenticated;
revoke all on function public.provider_summary(date, date) from public, anon;
grant execute on function public.provider_summary(date, date) to authenticated, service_role;
revoke all on function public.month_report(date) from public, anon;
grant execute on function public.month_report(date) to authenticated, service_role;
