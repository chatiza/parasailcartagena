-- ============================================================================================================
-- Control de disponibilidad · el proveedor REGISTRA PAGOS de las reservas de Parasail Cartagena (web o WhatsApp) que llegan con saldo.
--
-- Regla del negocio: un cliente de una reserva de Parasail Cartagena puede llegar con saldo pendiente y pagárselo al proveedor (o
-- transferirlo a Parasail Cartagena en el muelle). El proveedor lo registra desde su panel, igual que un asesor: valor, medio y QUIÉN
-- recibió el dinero (el proveedor o Parasail Cartagena). El pago queda «por verificar» y NO cuenta como recaudo hasta que el
-- administrador lo apruebe (verify_payment, igual que los pagos que registran los asesores).
--
--  · availability_report_payment(...): solo reservas de sus productos autorizados que ve en su panel (confirmada,
--    reprogramada o finalizada). No puede pasar del saldo (contando lo que ya está por verificar).
--  · availability_pending_payments(ids): los pagos por verificar de esas reservas (para que el panel diga «Pago por
--    verificar» y nadie lo registre dos veces). Solo valor, medio, quién lo recibió y si lo registró él.
--
-- El proveedor sigue SIN poder cambiar valores, aprobar pagos ni ver los de otras reservas. No cambia ni borra datos.
-- Idempotente y en una transacción.
-- ============================================================================================================
begin;

create or replace function public.availability_report_payment(p_booking uuid, p_amount int, p_method text, p_received_by text default 'provider',
                                                              p_reference text default null, p_note text default null, p_occurred timestamptz default now())
returns uuid language plpgsql security definer set search_path = public as
$$
declare b public.bookings; id uuid; payable int; pending int; recv text := lower(coalesce(p_received_by, 'provider'));
begin
  perform public.require_role('availability');
  select * into b from public.bookings bk where bk.id = p_booking for update;
  -- Solo las reservas que el proveedor ve en su panel (sus productos y estados vigentes).
  if not found or not (b.experience_id = any(public.app_products()))
     or b.booking_status not in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') then
    raise exception 'not_found';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if recv not in ('us', 'provider') then raise exception 'invalid_received_by'; end if;
  if recv = 'provider' and b.provider_id is null then raise exception 'provider_required'; end if;
  if lower(coalesce(p_method, '')) not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  payable := b.total_cop - b.discount_cop;
  select coalesce(sum(amount_cop), 0) into pending from public.payments where booking_id = p_booking and status = 'pending_verification';
  if public.net_paid(p_booking) + pending + p_amount > payable then raise exception 'amount_exceeds_balance'; end if;
  if p_occurred > now() + interval '5 minutes' then raise exception 'future_date'; end if;
  insert into public.payments (booking_id, kind, status, amount_cop, method, reference, note, occurred_at, reported_by, source, received_by)
  values (p_booking, 'manual', 'pending_verification', p_amount, lower(p_method), nullif(btrim(coalesce(p_reference, '')), ''),
          nullif(btrim(coalesce(p_note, '')), ''), coalesce(p_occurred, now()), auth.uid(), 'staff', recv)
  returning payments.id into id;
  return id;
end $$;
revoke all on function public.availability_report_payment(uuid, int, text, text, text, text, timestamptz) from public, anon;
grant execute on function public.availability_report_payment(uuid, int, text, text, text, text, timestamptz) to authenticated;

create or replace function public.availability_pending_payments(p_ids uuid[]) returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('availability');
  return coalesce((
    select json_agg(json_build_object('booking_id', p.booking_id, 'amount', p.amount_cop, 'method', p.method, 'received_by', p.received_by,
                                      'mine', p.reported_by = auth.uid(), 'created_at', p.created_at) order by p.created_at)
      from public.payments p join public.bookings b on b.id = p.booking_id
     where p.booking_id = any(coalesce(p_ids, '{}'::uuid[])) and p.status = 'pending_verification'
       and b.experience_id = any(public.app_products())), '[]'::json);
end $$;
revoke all on function public.availability_pending_payments(uuid[]) from public, anon;
grant execute on function public.availability_pending_payments(uuid[]) to authenticated;

notify pgrst, 'reload schema';

commit;
