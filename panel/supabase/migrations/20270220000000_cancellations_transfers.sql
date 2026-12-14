-- ============================================================================================================
-- CANCELACIONES CON MOTIVO, TRASLADOS DE SALDO ENTRE ACTIVIDADES Y «VENDIDO vs. REALIZADO».
--
-- Caso: un cliente compra Parasail (hoy) y Parasail (mañana). Por clima no se hace el Parasail y el cliente se va de Cartagena mañana:
-- el dinero del Parasail se usa en el Parasail. Hasta hoy eso se hacía cancelando el Parasail y registrando el dinero «a mano» en el Parasail,
-- lo que duplicaba el recaudo o hacía desaparecer el Parasail de los reportes.
--
--  1. MOTIVO DE LA CANCELACIÓN (bookings.cancel_category + cancel_provider_id):
--     clima · operador · cliente · problemas operativos/logísticos · otro (con descripción). cancel_activity() cancela la reserva con
--     su motivo («No realizada por clima: …») o clasifica una que ya estaba cancelada. El operador queda registrado (por defecto el
--     proveedor de la reserva). Las cancelaciones viejas sin categoría salen como «Sin clasificar»: ninguna desaparece.
--  2. TRASLADO DE SALDO (balance_transfers): el dinero pagado de una actividad CANCELADA (con motivo) pasa a otra actividad activa del
--     MISMO cliente (mismo celular o misma compra). NO es un pago ni una venta nueva:
--       · el ledger de pagos (payments) no se toca → el recaudo del día/mes no cambia (no se duplican ingresos);
--       · el saldo de cada reserva sí: la de origen queda con lo pagado menos lo trasladado y la receptora con lo trasladado a favor
--         (booking_finance, booking_finance_def, admin_bookings y net_paid lo incluyen, así que saldos, «pagada», cupos y avisos cuadran);
--       · dos formas: «pay_balance» abona al saldo de la receptora (su valor no cambia) o «add_value» suma el valor trasladado al valor
--         de la receptora (el cliente usa el dinero en más servicio: Parasail $150.000 → $250.000). En «add_value» el «valor original» de
--         la receptora sigue siendo $150.000 en los reportes de venta: el Parasail ($100.000) + el Parasail ($150.000) = $250.000 vendidos.
--       · solo se traslada dinero que recibió Parasail Cartagena (lo que cobró un proveedor se cruza en su liquidación);
--       · un traslado no se borra: se ANULA con motivo (void_balance_transfer) y queda en el historial.
--  3. REPORTE activity_report(desde, hasta): vendido (por fecha de venta), realizado / no realizado / por realizar (por fecha de la
--     actividad), cancelaciones por motivo y por operador, traslados (por fecha del traslado) y el detalle día por día.
--     month_report (cierre del mes) lo trae en el bloque «activity» y suma 4 cifras a sus totales.
--
-- SOLO AGREGA: no cambia pagos ni reservas existentes (las columnas nuevas nacen vacías). Las vistas se reemplazan con las mismas columnas
-- y las nuevas al final. Es idempotente y va en una transacción. ORDEN: aplícala ANTES de publicar el panel nuevo.
-- ============================================================================================================
begin;

-- ---------- 1. Motivo de la cancelación ----------
alter table public.bookings
  add column if not exists cancel_category text,
  add column if not exists cancel_provider_id uuid references public.providers (id) on delete set null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'bookings_cancel_category_check') then
    alter table public.bookings add constraint bookings_cancel_category_check
      check (cancel_category is null or cancel_category in ('weather', 'operator', 'client', 'logistics', 'other'));
  end if;
end $$;
comment on column public.bookings.cancel_category is 'Motivo de la cancelación: weather (clima), operator (operador), client (cliente), logistics (operativo/logístico), other. Solo con cancel_activity().';
comment on column public.bookings.cancel_provider_id is 'Operador de la actividad cancelada (el que la canceló o el que la iba a prestar).';
create index if not exists bookings_cancel_category_idx on public.bookings (cancel_category) where cancel_category is not null;

create or replace function public.cancel_category_label(p text) returns text language sql immutable as
$$ select case p when 'weather' then 'No realizada por clima' when 'operator' then 'Cancelada por el operador' when 'client' then 'Cancelada por el cliente'
                 when 'logistics' then 'No realizada por problemas operativos o logísticos' when 'other' then 'Cancelada por otro motivo' end $$;

-- ---------- 2. Traslados de saldo ----------
create table if not exists public.balance_transfers (
  id uuid primary key default gen_random_uuid(),
  from_booking_id uuid not null references public.bookings (id) on delete restrict,
  to_booking_id uuid not null references public.bookings (id) on delete restrict,
  amount_cop int not null check (amount_cop > 0),
  mode text not null check (mode in ('add_value', 'pay_balance')),
  from_value_cop int not null,        -- valor de la actividad de origen (lo que se vendió)
  from_category text,                 -- motivo de la cancelación del origen al trasladar
  to_value_before_cop int not null,   -- valor de la receptora antes del traslado
  to_value_after_cop int not null,    -- valor de la receptora después (igual al anterior en «pay_balance»)
  reason text not null check (length(btrim(reason)) >= 3),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  void_reason text,
  constraint balance_transfers_distinct check (from_booking_id <> to_booking_id)
);
create index if not exists balance_transfers_from_idx on public.balance_transfers (from_booking_id);
create index if not exists balance_transfers_to_idx on public.balance_transfers (to_booking_id);
create index if not exists balance_transfers_created_idx on public.balance_transfers (created_at);
comment on table public.balance_transfers is 'Dinero de una actividad cancelada aplicado a otra del mismo cliente. No es un pago ni una venta: el ledger no cambia. Solo se escribe con transfer_booking_balance / void_balance_transfer; nunca se borra.';

alter table public.balance_transfers enable row level security;
revoke all on public.balance_transfers from anon, authenticated;
grant select on public.balance_transfers to authenticated;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'balance_transfers' and policyname = 'balance_transfers_admin_select') then
    create policy balance_transfers_admin_select on public.balance_transfers for select to authenticated using (public.app_role() = 'admin');
  end if;
end $$;
drop trigger if exists audit_balance_transfers on public.balance_transfers;
create trigger audit_balance_transfers after insert or update or delete on public.balance_transfers for each row execute function public.audit_row();

-- Totales por reserva (solo cifras, sin nombres ni motivos). Vista del dueño: la leen las vistas de finanzas de cualquier rol del equipo.
create or replace view public.booking_transfer_totals as
select t.booking_id, sum(t.in_cop)::int as transfer_in_cop, sum(t.out_cop)::int as transfer_out_cop, sum(t.value_cop)::int as transfer_value_cop
from (
  select to_booking_id as booking_id, amount_cop as in_cop, 0 as out_cop, case when mode = 'add_value' then amount_cop else 0 end as value_cop
    from public.balance_transfers where voided_at is null
  union all
  select from_booking_id, 0, amount_cop, 0 from public.balance_transfers where voided_at is null
) t
where public.app_role() is not null or public.is_system()
group by t.booking_id;
revoke all on public.booking_transfer_totals from public, anon;
grant select on public.booking_transfer_totals to authenticated, service_role;

-- ---------- 3. Finanzas de cada reserva: lo trasladado cuenta como recibido (receptora) y como salido (origen) ----------
-- received_cop / refunded_cop siguen siendo lo que usan todas las vistas para pagado y saldo; las columnas nuevas (al final) dicen cuánto
-- de eso es traslado. received_us_cop / received_provider_cop / received_owner_cop siguen siendo solo dinero real del ledger.
create or replace view public.booking_finance with (security_invoker = true) as
select b.id as booking_id,
  (coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual')), 0) + coalesce(max(t.transfer_in_cop), 0))::int as received_cop,
  (coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind = 'refund'), 0) + coalesce(max(t.transfer_out_cop), 0))::int as refunded_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'pending_verification'), 0)::int as unverified_cop,
  (count(p.id) filter (where p.status = 'pending_verification'))::int as unverified_n,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'us'), 0)::int as received_us_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by in ('provider', 'owner')), 0)::int as received_provider_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'owner'), 0)::int as received_owner_cop,
  coalesce(max(t.transfer_in_cop), 0)::int as transfer_in_cop,
  coalesce(max(t.transfer_out_cop), 0)::int as transfer_out_cop,
  coalesce(max(t.transfer_value_cop), 0)::int as transfer_value_cop
from public.bookings b
left join public.payments p on p.booking_id = b.id
left join public.booking_transfer_totals t on t.booking_id = b.id
group by b.id;

create or replace view public.booking_finance_def as
select b.id as booking_id,
  (coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual')), 0) + coalesce(max(t.transfer_in_cop), 0))::int as received_cop,
  (coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind = 'refund'), 0) + coalesce(max(t.transfer_out_cop), 0))::int as refunded_cop,
  (count(p.id) filter (where p.status = 'pending_verification'))::int as unverified_n,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'us'), 0)::int as received_us_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by in ('provider', 'owner')), 0)::int as received_provider_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'owner'), 0)::int as received_owner_cop,
  coalesce(max(t.transfer_in_cop), 0)::int as transfer_in_cop,
  coalesce(max(t.transfer_out_cop), 0)::int as transfer_out_cop
from public.bookings b
left join public.payments p on p.booking_id = b.id
left join public.booking_transfer_totals t on t.booking_id = b.id
group by b.id;

-- Lo pagado neto de una reserva (lo usan reembolsos, «pago recibido», abonos y cupos): ledger + traslados vigentes.
create or replace function public.net_paid(p_booking uuid) returns int language sql stable security definer set search_path = public as
$$
  select (coalesce((select sum(case when kind = 'refund' then -amount_cop else amount_cop end) from public.payments where booking_id = p_booking and status = 'approved'), 0)
        + coalesce((select sum(case when to_booking_id = p_booking then amount_cop else -amount_cop end) from public.balance_transfers
                     where voided_at is null and (to_booking_id = p_booking or from_booking_id = p_booking)), 0))::int
$$;

-- admin_bookings: mismas columnas; «transferred» / «partial_transfer» como estado de pago del origen; columnas nuevas al final.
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
  f.received_us_cop as us_collected_cop, f.received_provider_cop as provider_collected_cop,
  case when b.provider_id is null then null else coalesce(b.commission_cop, 0) - f.received_provider_cop end as provider_net_cop,
  b.holder_document,
  b.infants,
  -- nuevas (cancelaciones y traslados)
  f.transfer_in_cop, f.transfer_out_cop, f.transfer_value_cop,
  b.cancel_category, b.cancel_provider_id, cp.name as cancel_provider_name
from public.bookings b
join public.booking_finance f on f.booking_id = b.id
left join public.providers pr on pr.id = b.provider_id
left join public.staff st on st.user_id = b.advisor_id
left join public.providers cp on cp.id = b.cancel_provider_id;

-- Si una reserva cancelada vuelve a estar activa, pierde el motivo; no puede volver si su dinero ya se trasladó.
create or replace function public.bookings_cancel_category_sync() returns trigger language plpgsql security definer set search_path = public as
$$
begin
  if old.booking_status = 'cancelled' and new.booking_status <> 'cancelled' then
    if exists (select 1 from public.balance_transfers where from_booking_id = new.id and voided_at is null) then
      raise exception 'has_transfers' using hint = 'El dinero de esta reserva se trasladó a otra actividad: anula el traslado antes de reactivarla.';
    end if;
    new.cancel_category := null;
    new.cancel_provider_id := null;
  end if;
  return new;
end $$;
-- «zz»: corre después de bookings_state_sync_t (los disparadores BEFORE van en orden alfabético).
drop trigger if exists bookings_zz_cancel_category_t on public.bookings;
create trigger bookings_zz_cancel_category_t before update on public.bookings for each row execute function public.bookings_cancel_category_sync();

-- «Perdida por el operador» también es una cancelación por el operador (si no tenía otro motivo).
create or replace function public.operator_loss_category() returns trigger language plpgsql security definer set search_path = public as
$$
begin
  update public.bookings set cancel_category = coalesce(cancel_category, 'operator'), cancel_provider_id = coalesce(cancel_provider_id, new.provider_id)
   where id = new.booking_id and cancel_category is null;
  return null;
end $$;
do $$ begin
  if to_regclass('public.operator_losses') is not null then
    drop trigger if exists operator_losses_category_t on public.operator_losses;
    create trigger operator_losses_category_t after insert on public.operator_losses for each row execute function public.operator_loss_category();
  end if;
end $$;

-- ---------- 4. Cancelar con motivo (o clasificar una ya cancelada) ----------
create or replace function public.cancel_activity(p_booking uuid, p_category text, p_provider uuid default null, p_detail text default null) returns void
language plpgsql security definer set search_path = public as
$$
declare b public.bookings; why text := btrim(coalesce(p_detail, '')); prov uuid; label text := public.cancel_category_label(p_category); txt text;
begin
  perform public.require_role('admin');
  if label is null then raise exception 'invalid_category'; end if;
  if p_category = 'other' and length(why) < 5 then raise exception 'detail_required'; end if;
  if length(why) > 500 then raise exception 'invalid_data'; end if;
  select * into b from public.bookings where id = p_booking for update;
  if not found then raise exception 'not_found'; end if;
  prov := coalesce(p_provider, b.provider_id);
  if prov is not null and not exists (select 1 from public.providers where id = prov) then raise exception 'provider_required'; end if;
  if p_category = 'operator' and prov is null then raise exception 'provider_required'; end if;
  txt := label || case when why <> '' then ': ' || why else '' end;

  if b.booking_status = 'cancelled' then
    -- Clasificar (o corregir el motivo de) una reserva ya cancelada. Un intento de pago vencido de la web no fue una venta.
    if coalesce(b.cancel_reason, '') like 'auto:%' then raise exception 'auto_cancelled'; end if;
    if public.period_locked(public.bogota_date(coalesce(b.cancelled_at, now()))) then
      raise exception 'period_closed' using hint = 'El mes de la cancelación está cerrado. El administrador debe autorizar una corrección extraordinaria.';
    end if;
    perform public.set_reason('Motivo de la cancelación: ' || txt);
    update public.bookings set cancel_category = p_category, cancel_provider_id = prov, cancel_reason = txt where id = p_booking;
  else
    if b.commission_status = 'in_settlement' then raise exception 'commission_locked'; end if;
    -- Los pagos NO se tocan: el dinero se traslada (transfer_booking_balance) o se reembolsa (register_refund) aparte.
    perform public.set_reason(txt);
    update public.bookings set booking_status = 'cancelled', cancel_reason = txt, cancel_category = p_category, cancel_provider_id = prov where id = p_booking;
  end if;
end $$;
revoke all on function public.cancel_activity(uuid, text, uuid, text) from public, anon;
grant execute on function public.cancel_activity(uuid, text, uuid, text) to authenticated;

-- ---------- 5. Trasladar el saldo ----------
-- Últimos 10 dígitos del celular (la web y el panel lo escriben con y sin +57).
create or replace function public.phone_key(p text) returns text language sql immutable as
$$ select nullif(right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 10), '') $$;

-- Cuánto se puede trasladar desde una reserva: lo pagado neto, y de eso lo que recibió Parasail Cartagena (lo del proveedor se cruza en su liquidación).
create or replace function public.transferable_cop(p_booking uuid) returns jsonb language sql stable security definer set search_path = public as
$$
  with pay as (
    select coalesce(sum(amount_cop) filter (where status = 'approved' and kind in ('online', 'manual') and received_by = 'us'), 0)
         - coalesce(sum(amount_cop) filter (where status = 'approved' and kind = 'refund'), 0) as us_net
      from public.payments where booking_id = p_booking),
  tr as (
    select coalesce(sum(case when to_booking_id = p_booking then amount_cop else -amount_cop end), 0) as net
      from public.balance_transfers where voided_at is null and (to_booking_id = p_booking or from_booking_id = p_booking))
  select jsonb_build_object('net_paid', public.net_paid(p_booking),
                            'available', greatest(least(public.net_paid(p_booking), (select us_net from pay) + (select net from tr)), 0))
$$;
revoke all on function public.transferable_cop(uuid) from public, anon, authenticated;

create or replace function public.transfer_booking_balance(p_from uuid, p_to uuid, p_amount int, p_mode text, p_reason text) returns uuid
language plpgsql security definer set search_path = public as
$$
declare o public.bookings; d public.bookings; why text := btrim(coalesce(p_reason, '')); avail jsonb; d_payable int; new_id uuid;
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
  if p_amount > (avail->>'net_paid')::int then raise exception 'transfer_exceeds_paid'; end if;
  if p_amount > (avail->>'available')::int then raise exception 'transfer_provider_money'; end if;
  d_payable := d.total_cop - coalesce(d.discount_cop, 0);
  if p_mode = 'pay_balance' and p_amount > d_payable - public.net_paid(p_to) then raise exception 'transfer_exceeds_balance'; end if;
  if p_mode = 'add_value' then
    if d.commission_status in ('in_settlement', 'paid') then raise exception 'commission_locked'; end if;
    if public.period_locked(public.bogota_date(d.created_at)) then
      raise exception 'period_closed' using hint = 'El mes de la venta receptora está cerrado. El administrador debe autorizar una corrección extraordinaria.';
    end if;
  end if;

  perform public.set_reason('Traslado de saldo: ' || why);
  insert into public.balance_transfers (from_booking_id, to_booking_id, amount_cop, mode, from_value_cop, from_category, to_value_before_cop, to_value_after_cop, reason, created_by)
  values (o.id, d.id, p_amount, p_mode, o.total_cop - coalesce(o.discount_cop, 0), o.cancel_category, d_payable,
          d_payable + case when p_mode = 'add_value' then p_amount else 0 end, why, auth.uid())
  returning id into new_id;
  -- «Suma al valor»: la receptora vale más (su comisión se recalcula sola si aún está pendiente).
  if p_mode = 'add_value' then update public.bookings set total_cop = total_cop + p_amount where id = d.id; end if;
  return new_id;
end $$;
revoke all on function public.transfer_booking_balance(uuid, uuid, int, text, text) from public, anon;
grant execute on function public.transfer_booking_balance(uuid, uuid, int, text, text) to authenticated;

-- Anular un traslado (no se borra: queda anulado con su motivo). Devuelve el dinero al origen y, en «add_value», el valor de la receptora.
create or replace function public.void_balance_transfer(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
declare t public.balance_transfers; d public.bookings; why text := btrim(coalesce(p_reason, ''));
begin
  perform public.require_role('admin');
  if length(why) < 3 then raise exception 'reason_required'; end if;
  select * into t from public.balance_transfers where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if t.voided_at is not null then raise exception 'already_voided'; end if;
  perform 1 from public.bookings where id in (t.from_booking_id, t.to_booking_id) order by id for update;
  select * into d from public.bookings where id = t.to_booking_id;
  -- El dinero ya se usó en la receptora (se reembolsó o se volvió a trasladar): primero hay que deshacer eso.
  if public.net_paid(t.to_booking_id) - t.amount_cop < 0 then raise exception 'transfer_in_use'; end if;
  if t.mode = 'add_value' then
    if d.commission_status in ('in_settlement', 'paid') then raise exception 'commission_locked'; end if;
    if public.period_locked(public.bogota_date(d.created_at)) then raise exception 'period_closed'; end if;
    if d.total_cop - t.amount_cop < coalesce(d.discount_cop, 0) then raise exception 'transfer_in_use'; end if;
  end if;
  perform public.set_reason('Traslado anulado: ' || why);
  update public.balance_transfers set voided_at = now(), voided_by = auth.uid(), void_reason = why where id = p_id;
  if t.mode = 'add_value' then update public.bookings set total_cop = total_cop - t.amount_cop where id = t.to_booking_id; end if;
end $$;
revoke all on function public.void_balance_transfer(uuid, text) from public, anon;
grant execute on function public.void_balance_transfer(uuid, text) to authenticated;

-- Traslados de una reserva (entrada y salida), para su ficha.
create or replace function public.booking_transfers(p_booking uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'direction', case when t.from_booking_id = p_booking then 'out' else 'in' end,
      'other_id', ob.id, 'other_holder', ob.holder_name, 'other_experience', ob.experience_id, 'other_plan', ob.plan_name, 'other_date', ob.date,
      'other_status', ob.booking_status, 'amount_cop', t.amount_cop, 'mode', t.mode, 'from_value_cop', t.from_value_cop, 'from_category', t.from_category,
      'to_value_before_cop', t.to_value_before_cop, 'to_value_after_cop', t.to_value_after_cop, 'reason', t.reason, 'created_at', t.created_at,
      'created_by_name', cs.full_name, 'voided_at', t.voided_at, 'void_reason', t.void_reason, 'voided_by_name', vs.full_name) order by t.created_at), '[]')
    from public.balance_transfers t
    join public.bookings ob on ob.id = case when t.from_booking_id = p_booking then t.to_booking_id else t.from_booking_id end
    left join public.staff cs on cs.user_id = t.created_by
    left join public.staff vs on vs.user_id = t.voided_by
   where t.from_booking_id = p_booking or t.to_booking_id = p_booking);
end $$;
revoke all on function public.booking_transfers(uuid) from public, anon;
grant execute on function public.booking_transfers(uuid) to authenticated;

-- A dónde se puede trasladar: las ventas activas del mismo cliente, con su valor, lo pagado y el saldo.
create or replace function public.transfer_candidates(p_booking uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$
declare o public.bookings;
begin
  perform public.require_role('admin');
  select * into o from public.bookings where id = p_booking;
  if not found then raise exception 'not_found'; end if;
  return jsonb_build_object(
    'origin', jsonb_build_object('id', o.id, 'status', o.booking_status, 'category', o.cancel_category, 'value_cop', o.total_cop - coalesce(o.discount_cop, 0))
              || public.transferable_cop(p_booking),
    'candidates', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'holder_name', b.holder_name, 'experience_id', b.experience_id, 'plan_name', b.plan_name, 'date', b.date, 'pax', b.adults + b.children,
        'payable_cop', b.total_cop - coalesce(b.discount_cop, 0), 'net_paid_cop', public.net_paid(b.id),
        'open_cop', greatest(b.total_cop - coalesce(b.discount_cop, 0) - public.net_paid(b.id), 0),
        'commission_status', b.commission_status, 'same_purchase', o.group_id is not null and b.group_id = o.group_id) order by b.date, b.created_at), '[]')
      from public.bookings b
     where b.id <> o.id and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
       and ((o.group_id is not null and b.group_id = o.group_id) or public.phone_key(b.holder_phone) = public.phone_key(o.holder_phone))));
end $$;
revoke all on function public.transfer_candidates(uuid) from public, anon;
grant execute on function public.transfer_candidates(uuid) to authenticated;

-- ---------- 6. Vendido vs. realizado, cancelaciones y traslados ----------
-- Vendido: por la FECHA DE LA VENTA (igual que «Ventas del mes»): ventas activas + canceladas que sí fueron venta (con motivo, venta del
--   panel o con dinero recibido). Valor = valor de la reserva SIN lo que le sumó un traslado (así no se cuenta dos veces).
-- Realizado / no realizado / por realizar: por la FECHA DE LA ACTIVIDAD. Realizado = venta activa que ya pasó (o marcada «asistió») y
--   no es «no asistió»; su valor es el aplicado (incluye lo que le sumó un traslado). No realizado = cancelada (por motivo).
-- Traslados: por la FECHA DEL TRASLADO; los anulados no suman (se cuentan aparte).
create or replace function public.activity_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as
$$
declare today date := public.bogota_date(now()); res jsonb;
begin
  if not public.is_system() then perform public.require_role('admin'); end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'invalid_range'; end if;
  if p_to - p_from > 400 then raise exception 'range_too_large'; end if;

  with ab as (
    select a.*, public.bogota_date(a.created_at) as sale_day,
           (a.is_sale or (a.booking_status = 'cancelled' and coalesce(a.cancel_reason, '') not like 'auto:%'
             and (a.cancel_category is not null or a.source <> 'web' or a.received_cop - a.transfer_in_cop > 0))) as was_sale,
           (a.payable_cop - a.transfer_value_cop) as sold_value
      from public.admin_bookings a
     where (public.bogota_date(a.created_at) between p_from and p_to) or (a.date between p_from and p_to)),
  sold as (select * from ab where was_sale and sale_day between p_from and p_to),
  acts as (select *, case
                 when booking_status = 'cancelled' then 'not_realized'
                 when attendance_status = 'no_show' then 'no_show'
                 when attendance_status = 'pending' and date >= today then 'upcoming'
                 else 'realized' end as outcome
             from ab where was_sale and date between p_from and p_to),
  cx as (select *, coalesce(cancel_category, 'uncategorized') as cat, coalesce(cancel_provider_name, provider_name, 'Sin operador') as operator
           from acts where outcome = 'not_realized'),
  tr as (select t.*, public.bogota_date(t.created_at) as tday from public.balance_transfers t where public.bogota_date(t.created_at) between p_from and p_to),
  trv as (select * from tr where voided_at is null)
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'totals', jsonb_build_object(
      'sold_n', (select count(*) from sold), 'sold_cop', (select coalesce(sum(sold_value), 0) from sold), 'sold_pax', (select coalesce(sum(pax), 0) from sold),
      'activities_n', (select count(*) from acts),
      'realized_n', (select count(*) from acts where outcome = 'realized'), 'realized_pax', (select coalesce(sum(pax), 0) from acts where outcome = 'realized'),
      'realized_cop', (select coalesce(sum(payable_cop), 0) from acts where outcome = 'realized'),
      'upcoming_n', (select count(*) from acts where outcome = 'upcoming'), 'upcoming_cop', (select coalesce(sum(payable_cop), 0) from acts where outcome = 'upcoming'),
      'no_show_n', (select count(*) from acts where outcome = 'no_show'), 'no_show_cop', (select coalesce(sum(payable_cop), 0) from acts where outcome = 'no_show'),
      'not_realized_n', (select count(*) from cx), 'not_realized_pax', (select coalesce(sum(pax), 0) from cx),
      'not_realized_cop', (select coalesce(sum(sold_value), 0) from cx),
      'not_realized_paid_cop', (select coalesce(sum(received_cop - transfer_in_cop), 0) from cx),
      'not_realized_transferred_cop', (select coalesce(sum(transfer_out_cop), 0) from cx),
      'not_realized_refunded_cop', (select coalesce(sum(refunded_cop - transfer_out_cop), 0) from cx),
      'not_realized_retained_cop', (select coalesce(sum(greatest(net_paid_cop, 0)), 0) from cx),
      'transfers_n', (select count(*) from trv), 'transferred_cop', (select coalesce(sum(amount_cop), 0) from trv),
      'transferred_add_value_cop', (select coalesce(sum(amount_cop) filter (where mode = 'add_value'), 0) from trv),
      'transferred_pay_balance_cop', (select coalesce(sum(amount_cop) filter (where mode = 'pay_balance'), 0) from trv),
      'transfer_receivers_n', (select count(distinct to_booking_id) from trv),
      'transfers_voided_n', (select count(*) from tr where voided_at is not null)),
    'by_category', (select coalesce(jsonb_agg(r order by r.n desc), '[]') from (
        select cat as category, count(*) as n, sum(pax) as pax, sum(sold_value) as value_cop, sum(transfer_out_cop) as transferred_cop,
               sum(refunded_cop - transfer_out_cop) as refunded_cop, sum(greatest(net_paid_cop, 0)) as retained_cop from cx group by cat) r),
    'by_operator', (select coalesce(jsonb_agg(r order by r.n desc), '[]') from (
        select operator, count(*) as n, sum(sold_value) as value_cop,
               count(*) filter (where cat = 'weather') as weather_n, count(*) filter (where cat = 'operator') as operator_n,
               count(*) filter (where cat = 'client') as client_n, count(*) filter (where cat = 'logistics') as logistics_n,
               count(*) filter (where cat in ('other', 'uncategorized')) as other_n from cx group by operator) r),
    'by_experience', (select coalesce(jsonb_agg(r order by r.experience_id), '[]') from (
        select experience_id, count(*) as activities_n, count(*) filter (where outcome = 'realized') as realized_n,
               count(*) filter (where outcome = 'not_realized') as not_realized_n, count(*) filter (where outcome = 'upcoming') as upcoming_n,
               count(*) filter (where outcome = 'no_show') as no_show_n from acts group by experience_id) r),
    'cancellations', (select coalesce(jsonb_agg(jsonb_build_object(
        'booking_id', id, 'holder_name', holder_name, 'experience', experience_id, 'plan_name', plan_name, 'activity_date', date, 'sale_date', sale_day,
        'pax', pax, 'value_cop', sold_value, 'category', cat, 'reason', cancel_reason, 'operator', operator, 'advisor_name', advisor_name,
        'paid_cop', received_cop - transfer_in_cop, 'transferred_cop', transfer_out_cop, 'refunded_cop', refunded_cop - transfer_out_cop,
        'retained_cop', greatest(net_paid_cop, 0), 'cancelled_at', cancelled_at) order by date, holder_name), '[]') from cx),
    'transfers', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'day', t.tday, 'created_at', t.created_at, 'amount_cop', t.amount_cop, 'mode', t.mode, 'reason', t.reason,
        'voided', t.voided_at is not null, 'void_reason', t.void_reason, 'by', cs.full_name,
        'from_id', t.from_booking_id, 'from_holder', fb.holder_name, 'from_experience', fb.experience_id, 'from_plan', fb.plan_name, 'from_date', fb.date,
        'from_value_cop', t.from_value_cop, 'from_category', t.from_category,
        'to_id', t.to_booking_id, 'to_experience', tb.experience_id, 'to_plan', tb.plan_name, 'to_date', tb.date,
        'to_value_before_cop', t.to_value_before_cop, 'to_value_after_cop', t.to_value_after_cop,
        'to_applied_cop', t.to_value_before_cop + t.amount_cop) order by t.created_at), '[]')
      from tr t join public.bookings fb on fb.id = t.from_booking_id join public.bookings tb on tb.id = t.to_booking_id
      left join public.staff cs on cs.user_id = t.created_by),
    'by_day', (select coalesce(jsonb_agg(jsonb_build_object(
        'day', g.d,
        'sold_n', (select count(*) from sold where sale_day = g.d), 'sold_cop', (select coalesce(sum(sold_value), 0) from sold where sale_day = g.d),
        'activities_n', (select count(*) from acts where date = g.d),
        'realized_n', (select count(*) from acts where date = g.d and outcome = 'realized'),
        'realized_cop', (select coalesce(sum(payable_cop), 0) from acts where date = g.d and outcome = 'realized'),
        'not_realized_n', (select count(*) from cx where date = g.d), 'not_realized_cop', (select coalesce(sum(sold_value), 0) from cx where date = g.d),
        'weather_n', (select count(*) from cx where date = g.d and cat = 'weather'),
        'operator_n', (select count(*) from cx where date = g.d and cat = 'operator'),
        'client_n', (select count(*) from cx where date = g.d and cat = 'client'),
        'other_n', (select count(*) from cx where date = g.d and cat not in ('weather', 'operator', 'client')),
        'transferred_cop', (select coalesce(sum(amount_cop), 0) from trv where tday = g.d)) order by g.d), '[]')
      from (select gs::date as d from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') gs) g)
  ) into res;
  return res;
end $$;
revoke all on function public.activity_report(date, date) from public, anon;
grant execute on function public.activity_report(date, date) to authenticated, service_role;

-- ---------- 7. Cierre del mes: el bloque «activity» y 4 cifras en los totales (la foto del cierre las guarda) ----------
create or replace function pg_temp.patch_fn(p_name text, p_from text, p_to text, p_times int default 1) returns void
language plpgsql as
$$
declare o oid; def text; n int;
begin
  select p.oid into o from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = p_name;
  if o is null then raise notice 'Parche de %: la función no existe en esta base (se omite)', p_name; return; end if;
  def := pg_get_functiondef(o);
  if position(p_to in def) > 0 then return; end if;
  n := (length(def) - length(replace(def, p_from, ''))) / length(p_from);
  if n <> p_times then raise exception 'Parche de %: «%» aparece % veces (se esperaban %)', p_name, p_from, n, p_times; end if;
  execute replace(def, p_from, p_to);
end $$;

select pg_temp.patch_fn('month_report', $q$  return res;$q$,
  $q$  -- Vendido vs. realizado, cancelaciones por motivo y traslados de saldo (los traslados no son recaudo ni venta).
  select jsonb_set(res, '{totals}', (res->'totals') || jsonb_build_object(
           'not_realized_n', x.a->'totals'->'not_realized_n', 'not_realized_cop', x.a->'totals'->'not_realized_cop',
           'transfers_n', x.a->'totals'->'transfers_n', 'transferred_cop', x.a->'totals'->'transferred_cop'))
         || jsonb_build_object('activity', x.a)
    into res from (select public.activity_report(s, e - 1) as a) x;
  return res;$q$);

commit;
