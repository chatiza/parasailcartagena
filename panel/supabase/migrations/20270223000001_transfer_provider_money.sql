-- ============================================================================================================
-- TRASLADAR EL DINERO QUE COBRÓ EL PROVEEDOR (mismo proveedor en las dos actividades).
--
-- Caso: Joel pagó $104.000 del Parasail directamente a Marine Parasail; el Parasail no se hizo por clima y el cliente quiere usar ese dinero en
-- el Parasail, que también es de Marine Parasail. Hasta hoy el traslado solo movía dinero que recibió Parasail Cartagena («se puede trasladar $0»).
--
--  · Si la actividad de origen y la receptora tienen el MISMO proveedor, también se puede trasladar lo que cobró ese proveedor (o la
--    dueña del parasail): el dinero no cambia de manos, solo de actividad.
--  · Cada traslado guarda cuánto de su valor era dinero del proveedor (balance_transfers.provider_cop). Primero se usa lo del proveedor.
--  · Liquidación: lo que el proveedor ya tiene por un traslado se descuenta en la liquidación de la receptora, igual que si el cliente le
--    hubiera pagado esa actividad (create_settlement, pay_settlement, provider_summary). En la ficha de la reserva sale en «Ya cobrado
--    por el proveedor» (admin_bookings.provider_collected_cop / provider_net_cop).
--  · No se puede trasladar dinero del proveedor a una actividad cuya liquidación ya se pagó, ni anular un traslado así (quedaría sin cruzar).
--  · Un proveedor distinto sigue sin poder recibir el dinero que tiene otro: ese se cruza en la liquidación de quien lo cobró.
--
-- SOLO AGREGA: los traslados existentes quedan con provider_cop = 0 (dinero de Parasail Cartagena, como hasta hoy). Requiere
-- 20270220000000_cancellations_transfers.sql y 20270221000000_alternative_operator.sql (admin_bookings lleva al final las columnas del
-- operador alternativo: fulfillment, operator_id y operator_name). Idempotente y en una transacción.
-- ============================================================================================================
begin;

-- ---------- 1. Cuánto de cada traslado era dinero del proveedor ----------
alter table public.balance_transfers add column if not exists provider_cop int not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'balance_transfers_provider_cop_check') then
    alter table public.balance_transfers add constraint balance_transfers_provider_cop_check check (provider_cop >= 0 and provider_cop <= amount_cop);
  end if;
end $$;
comment on column public.balance_transfers.provider_cop is 'Parte del traslado que era dinero cobrado por el proveedor (o el dueño del parasail). Solo entre actividades del mismo proveedor; se descuenta en la liquidación de la receptora.';

-- Dinero del proveedor que una reserva recibió por traslados menos el que trasladó (solo traslados vigentes). Solo una cifra, como
-- booking_transfer_totals: la lee admin_bookings para cualquier rol del equipo (sin rol del equipo da 0).
create or replace function public.provider_transfer_net(p_booking uuid) returns int language sql stable security definer set search_path = public as
$$
  select coalesce(sum(case when to_booking_id = p_booking then provider_cop else -provider_cop end), 0)::int
    from public.balance_transfers where voided_at is null and provider_cop > 0 and (to_booking_id = p_booking or from_booking_id = p_booking)
     and (public.app_role() is not null or public.is_system())
$$;
revoke all on function public.provider_transfer_net(uuid) from public, anon;
grant execute on function public.provider_transfer_net(uuid) to authenticated, service_role;

-- ---------- 2. Cuánto se puede trasladar: lo de Parasail Cartagena («available») y lo que tiene el proveedor («provider_held») ----------
create or replace function public.transferable_cop(p_booking uuid) returns jsonb language sql stable security definer set search_path = public as
$$
  with pay as (
    select coalesce(sum(amount_cop) filter (where status = 'approved' and kind in ('online', 'manual') and received_by = 'us'), 0)
         - coalesce(sum(amount_cop) filter (where status = 'approved' and kind = 'refund'), 0) as us_net,
           coalesce(sum(amount_cop) filter (where status = 'approved' and kind in ('online', 'manual') and received_by in ('provider', 'owner')), 0) as prov
      from public.payments where booking_id = p_booking),
  tr as (
    select coalesce(sum(case when to_booking_id = p_booking then amount_cop - provider_cop else provider_cop - amount_cop end), 0) as us_net,
           coalesce(sum(case when to_booking_id = p_booking then provider_cop else -provider_cop end), 0) as prov
      from public.balance_transfers where voided_at is null and (to_booking_id = p_booking or from_booking_id = p_booking)),
  v as (
    select public.net_paid(p_booking) as np,
           greatest(least(public.net_paid(p_booking), (select us_net from pay) + (select us_net from tr)), 0) as us_av,
           (select prov from pay) + (select prov from tr) as prov)
  select jsonb_build_object('net_paid', np, 'available', us_av, 'provider_held', greatest(least(np - us_av, prov), 0)) from v
$$;
revoke all on function public.transferable_cop(uuid) from public, anon, authenticated;

-- ---------- 3. Trasladar: también el dinero del proveedor si la receptora es del mismo proveedor ----------
create or replace function public.transfer_booking_balance(p_from uuid, p_to uuid, p_amount int, p_mode text, p_reason text) returns uuid
language plpgsql security definer set search_path = public as
$$
declare o public.bookings; d public.bookings; why text := btrim(coalesce(p_reason, '')); avail jsonb; d_payable int; new_id uuid;
        us_av int; prov_av int; prov_part int;
begin
  perform public.require_role('admin');
  if p_from is null or p_to is null or p_from = p_to then raise exception 'invalid_data'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if p_mode is null or p_mode not in ('add_value', 'pay_balance') then raise exception 'invalid_data'; end if;
  if length(why) < 3 then raise exception 'reason_required'; end if;
  if length(why) > 500 then raise exception 'invalid_data'; end if;
  -- Las dos reservas, bloqueadas en orden fijo (dos traslados a la vez no se cruzan).
  perform 1 from public.bookings where id in (p_from, p_to) order by id for update;
  select * into o from public.bookings where id = p_from;
  select * into d from public.bookings where id = p_to;
  if o.id is null or d.id is null then raise exception 'not_found'; end if;
  -- Origen: una actividad que no se realizó, con su motivo registrado.
  if o.booking_status <> 'cancelled' or o.cancel_category is null then raise exception 'origin_not_cancelled'; end if;
  -- Receptora: una venta activa del MISMO cliente (misma compra o mismo celular).
  if d.booking_status not in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') then raise exception 'destination_not_active'; end if;
  if not ((o.group_id is not null and o.group_id = d.group_id) or public.phone_key(o.holder_phone) = public.phone_key(d.holder_phone)) then
    raise exception 'different_customer';
  end if;
  avail := public.transferable_cop(p_from);
  us_av := (avail->>'available')::int;
  -- Lo que cobró el proveedor solo pasa a otra actividad del MISMO proveedor (el dinero no cambia de manos).
  prov_av := case when o.provider_id is not null and o.provider_id = d.provider_id then (avail->>'provider_held')::int else 0 end;
  if p_amount > (avail->>'net_paid')::int then raise exception 'transfer_exceeds_paid'; end if;
  if p_amount > us_av + prov_av then raise exception 'transfer_provider_money'; end if;
  -- Primero lo que tiene el proveedor: así no queda dinero suyo colgado en una actividad que no se hizo.
  prov_part := least(p_amount, prov_av);
  if prov_part > 0 and d.commission_status = 'paid' then raise exception 'commission_locked'; end if;
  d_payable := d.total_cop - coalesce(d.discount_cop, 0);
  if p_mode = 'pay_balance' and p_amount > d_payable - public.net_paid(p_to) then raise exception 'transfer_exceeds_balance'; end if;
  if p_mode = 'add_value' then
    if d.commission_status in ('in_settlement', 'paid') then raise exception 'commission_locked'; end if;
    if public.period_locked(public.bogota_date(d.created_at)) then
      raise exception 'period_closed' using hint = 'El mes de la venta receptora está cerrado. El administrador debe autorizar una corrección extraordinaria.';
    end if;
  end if;

  perform public.set_reason('Traslado de saldo: ' || why);
  insert into public.balance_transfers (from_booking_id, to_booking_id, amount_cop, provider_cop, mode, from_value_cop, from_category, to_value_before_cop, to_value_after_cop, reason, created_by)
  values (o.id, d.id, p_amount, prov_part, p_mode, o.total_cop - coalesce(o.discount_cop, 0), o.cancel_category, d_payable,
          d_payable + case when p_mode = 'add_value' then p_amount else 0 end, why, auth.uid())
  returning id into new_id;
  -- «Suma al valor»: la receptora vale más (su comisión se recalcula sola si aún está pendiente).
  if p_mode = 'add_value' then update public.bookings set total_cop = total_cop + p_amount where id = d.id; end if;
  return new_id;
end $$;
revoke all on function public.transfer_booking_balance(uuid, uuid, int, text, text) from public, anon;
grant execute on function public.transfer_booking_balance(uuid, uuid, int, text, text) to authenticated;

-- ---------- 4. Parches puntuales (se cambia SOLO el texto indicado de la versión vigente) ----------
create or replace function pg_temp.patch_fn(p_name text, p_from text, p_to text, p_times int default 1) returns void
language plpgsql as
$$
declare o oid; def text; n int;
begin
  select p.oid into o from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = p_name;
  if o is null then raise exception 'Parche de %: la función no existe en esta base', p_name; end if;
  def := pg_get_functiondef(o);
  if position(p_to in def) > 0 then return; end if;
  n := (length(def) - length(replace(def, p_from, ''))) / length(p_from);
  if n <> p_times then raise exception 'Parche de %: «%» aparece % veces (se esperaban %)', p_name, p_from, n, p_times; end if;
  execute replace(def, p_from, p_to);
end $$;

-- Anular: un traslado con dinero del proveedor no se anula si la liquidación de la receptora ya se pagó.
select pg_temp.patch_fn('void_balance_transfer', $q$  perform public.set_reason('Traslado anulado: ' || why);$q$,
  $q$  if t.provider_cop > 0 and d.commission_status = 'paid' then raise exception 'commission_locked'; end if;
  perform public.set_reason('Traslado anulado: ' || why);$q$);

-- Candidatas: quién es el proveedor del origen y cuáles receptoras son del mismo proveedor.
select pg_temp.patch_fn('transfer_candidates', $q$'value_cop', o.total_cop - coalesce(o.discount_cop, 0))$q$,
  $q$'value_cop', o.total_cop - coalesce(o.discount_cop, 0),
                                 'provider_name', (select pr.name from public.providers pr where pr.id = o.provider_id))$q$);
select pg_temp.patch_fn('transfer_candidates', $q$'same_purchase', o.group_id is not null and b.group_id = o.group_id)$q$,
  $q$'same_purchase', o.group_id is not null and b.group_id = o.group_id,
        'same_provider', o.provider_id is not null and b.provider_id = o.provider_id)$q$);

-- Liquidación: lo que el proveedor ya tiene por traslados cuenta como cobrado por él en la receptora.
select pg_temp.patch_fn('create_settlement', $q$pay.received_by in ('provider', 'owner');$q$,
  $q$pay.received_by in ('provider', 'owner');
  coll := coll + (select coalesce(sum(public.provider_transfer_net(bk.id)), 0) from public.bookings bk where bk.settlement_id = sid);$q$);
select pg_temp.patch_fn('pay_settlement', $q$pay.received_by in ('provider', 'owner');$q$,
  $q$pay.received_by in ('provider', 'owner');
  coll := coll + (select coalesce(sum(public.provider_transfer_net(bk.id)), 0) from public.bookings bk where bk.settlement_id = p_id);$q$);
select pg_temp.patch_fn('provider_summary', $q$pay.received_by in ('provider', 'owner')) as provider_collected_cop$q$,
  $q$pay.received_by in ('provider', 'owner'))
        + (select coalesce(sum(public.provider_transfer_net(bb.id)), 0) from public.bookings bb
            where bb.provider_id = p.id and bb.commission_status in ('pending', 'in_settlement')) as provider_collected_cop$q$);

-- ---------- 5. Ficha de la reserva: «Ya cobrado por el proveedor» incluye lo que recibió por traslado ----------
-- Misma definición de 20270220000000; solo cambian provider_collected_cop y provider_net_cop.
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

-- Traslados de una reserva (para su ficha): también cuánto era del proveedor.
select pg_temp.patch_fn('booking_transfers', $q$'amount_cop', t.amount_cop, 'mode'$q$, $q$'amount_cop', t.amount_cop, 'provider_cop', t.provider_cop, 'mode'$q$);

commit;
