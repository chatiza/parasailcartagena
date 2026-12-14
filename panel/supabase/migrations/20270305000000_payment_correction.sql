-- ============================================================================================================
-- CORREGIR UN PAGO: el medio (p. ej. se registró en efectivo y fue por transferencia), el valor y la referencia.
--
-- Pedido de Jaider (2026-12-03): poder cambiar los pagos que quedaron en efectivo a transferencia, y corregir el valor de un pago mal
-- registrado (p. ej. $128.000 que no era). Hasta ahora un pago aprobado no se podía editar (payments_guard: «Un pago aprobado no se
-- edita»).
--
--  · correct_payment(pago, medio, valor, referencia, motivo): solo el administrador.
--     - Medio: efectivo · transferencia · nequi · datáfono · otro. En pagos manuales y reembolsos (los de Bold / Wompi no).
--     - Valor: solo en pagos manuales, mayor que 0, CON MOTIVO (queda en Auditoría), y no si la reserva ya está en una liquidación con
--       el proveedor (la liquidación ya contó ese dinero: primero se anula) — igual que «quién recibió».
--     - Referencia: si se escribe, la reemplaza (p. ej. el número de la transferencia).
--     - No en un pago rechazado ni en un mes cerrado (como siempre: corrección extraordinaria).
--     - El motivo es opcional si solo cambia el medio: en Auditoría queda «Medio de pago: Efectivo → Transferencia».
--  · payments_guard: un pago aprobado sigue sin poder cambiar su estado, reserva, tipo, fecha ni transacción. Valor, medio y referencia
--    solo los cambia correct_payment (marca de la sesión que no se puede poner desde la API).
--
-- Cambiar el medio no cambia ninguna cuenta. Cambiar el valor sí cambia lo pagado y el saldo de la reserva (y, si la reserva es de un
-- proveedor y no está liquidada, lo que se le debe). SOLO AGREGA. Idempotente y en una transacción.
-- ============================================================================================================
begin;

-- ---------- 1. El guardián de los pagos: valor, medio y referencia de un pago aprobado, solo por correct_payment ----------
create or replace function public.payments_guard() returns trigger language plpgsql set search_path = public as
$$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.allow_delete', true) = 'on' and current_user not in ('authenticated', 'anon', 'service_role', 'authenticator') then
      return old;
    end if;
    raise exception 'payments_immutable' using hint = 'Los pagos no se borran; corrige con un reembolso o ajuste.';
  end if;
  if old.status = 'approved' and (new.status is distinct from old.status or new.booking_id is distinct from old.booking_id
      or new.kind is distinct from old.kind or new.occurred_at is distinct from old.occurred_at
      or new.provider_txn_id is distinct from old.provider_txn_id) then
    raise exception 'payment_approved_immutable' using hint = 'Un pago aprobado no se edita.';
  end if;
  -- Valor, medio y referencia de un pago aprobado: solo dentro de correct_payment (20270305000000), que pone la marca de la sesión
  -- y corre como dueño de la función (un usuario de la API no puede ponerla). El coalesce importa: en una sesión que nunca puso la
  -- marca, current_setting da null, y «not (null and …)» también es null, así que el if no bloquearía la edición.
  if old.status = 'approved' and (new.amount_cop is distinct from old.amount_cop or new.reference is distinct from old.reference
      or new.method is distinct from old.method)
     and not (coalesce(current_setting('app.allow_payment_correction', true), '') = 'on'
              and current_user not in ('authenticated', 'anon', 'service_role', 'authenticator')) then
    raise exception 'payment_approved_immutable' using hint = 'Un pago aprobado no se edita.';
  end if;
  if old.status = 'pending_verification' and new.status in ('approved', 'rejected') and (new.verified_by is null and not public.is_system()) then
    raise exception 'payment_needs_verifier';
  end if;
  -- Un pago manual o reembolso dentro de un periodo cerrado exige corrección extraordinaria.
  if tg_op = 'UPDATE' and not public.is_system() and public.period_locked(public.bogota_date(old.occurred_at)) then
    raise exception 'period_closed';
  end if;
  return new;
end $$;

-- ---------- 2. Corregir el medio, el valor y la referencia de un pago ----------
create or replace function public.correct_payment(p_id uuid, p_method text, p_amount int default null, p_reference text default null,
  p_reason text default null) returns void
language plpgsql security definer set search_path = public as
$$
declare
  p public.payments;
  b public.bookings;
  m text := lower(btrim(coalesce(p_method, '')));
  ref text := nullif(btrim(coalesce(p_reference, '')), '');
  why text := btrim(coalesce(p_reason, ''));
  amt int;
  names constant jsonb := '{"efectivo": "Efectivo", "transferencia": "Transferencia", "nequi": "Nequi", "datafono": "Datáfono", "otro": "Otro"}';
begin
  perform public.require_role('admin');
  if m not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  if ref is not null and length(ref) > 120 then raise exception 'invalid_data'; end if;
  select * into p from public.payments where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if p.kind = 'online' then raise exception 'online_method_locked'; end if;
  if p.status = 'rejected' then raise exception 'payment_rejected'; end if;
  if public.period_locked(public.bogota_date(p.occurred_at)) then raise exception 'period_closed'; end if;
  amt := coalesce(p_amount, p.amount_cop);
  if amt is distinct from p.amount_cop then
    if p.kind <> 'manual' then raise exception 'amount_manual_only'; end if;
    if amt <= 0 or amt > 100000000 then raise exception 'invalid_amount'; end if;
    if length(why) < 3 then raise exception 'reason_required'; end if;
    select * into b from public.bookings where id = p.booking_id;
    if b.commission_status in ('in_settlement', 'paid') then raise exception 'commission_locked'; end if;
  end if;
  -- Nada que cambiar.
  if p.method is not distinct from m and amt = p.amount_cop and (ref is null or ref is not distinct from p.reference) then return; end if;
  perform public.set_reason(left(case when why <> '' then why
    else format('Medio de pago: %s → %s', coalesce(names ->> p.method, p.method, 'sin medio'), names ->> m) end, 300));
  perform set_config('app.allow_payment_correction', 'on', true);
  update public.payments set method = m, amount_cop = amt, reference = coalesce(ref, reference) where id = p_id;
  perform set_config('app.allow_payment_correction', '', true);
end $$;
comment on function public.correct_payment(uuid, text, int, text, text) is 'El administrador corrige un pago: el medio (p. ej. efectivo → transferencia), el valor (pago manual, con motivo, sin liquidar) y la referencia. Queda en Auditoría.';
revoke all on function public.correct_payment(uuid, text, int, text, text) from public, anon;
grant execute on function public.correct_payment(uuid, text, int, text, text) to authenticated;

notify pgrst, 'reload schema';

commit;
