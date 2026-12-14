-- ============================================================================================================
-- Aviso al equipo de RESERVA CERRADA (plantilla `alerta_reserva_cerrada`).
--
-- Antes, cuando un pago aprobado dejaba la reserva en $0 (el cliente abonó y después le pagó el saldo al guía, al proveedor o a nosotros),
-- el equipo recibía el mismo «✅ Venta pagada» de una venta nueva, que además dice «falta cobrar el resto». Ahora recibe su propio aviso de
-- cierre, con a quién se le pagó el saldo, cuánto, por qué medio, quién lo registró y lo que se había abonado antes.
--
--   · whatsapp_template_settings.closed_advisor_template_id   el ID de la plantilla (Comunicación → WhatsApp → Plantillas). Vacío: el de
--     Vercel (SUPERCHAT_TPL_CLOSED_ADVISOR) y, si tampoco hay, sale el «Venta pagada» de siempre con el detalle del cierre.
--   · claim_payment_received(p_payment)   ahora también devuelve el medio de pago, lo abonado antes de este pago, el proveedor de la
--     reserva y quién registró el pago. Lo demás no cambia (una sola vez por reserva, solo pagos manuales aprobados).
--
-- SOLO AGREGA (una columna) y reemplaza la función con el mismo comportamiento. Es idempotente.
-- ============================================================================================================

alter table public.whatsapp_template_settings add column if not exists closed_advisor_template_id text not null default '';
alter table public.whatsapp_template_settings drop constraint if exists whatsapp_template_settings_closed_ok;
alter table public.whatsapp_template_settings add constraint whatsapp_template_settings_closed_ok check (closed_advisor_template_id ~ '^([A-Za-z0-9_-]{3,80})?$');

create or replace function public.claim_payment_received(p_payment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.payments; b public.bookings; v_provider text; v_by text;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into p from public.payments where id = p_payment;
  if not found or p.status <> 'approved' or p.kind <> 'manual' then return null; end if;
  select * into b from public.bookings where id = p.booking_id for update;
  if not found or b.booking_status = 'cancelled' or b.payment_received_notified_at is not null then return null; end if;
  if b.date < public.bogota_date(now()) - 3 then return null; end if;
  if b.total_cop - coalesce(b.discount_cop, 0) - public.net_paid(b.id) > 0 then return null; end if;
  update public.bookings set payment_received_notified_at = now() where id = b.id;
  select name into v_provider from public.providers where id = b.provider_id;
  select full_name into v_by from public.staff where user_id = p.reported_by;
  return jsonb_build_object(
    'booking_id', b.id, 'holder_name', b.holder_name, 'holder_phone', b.holder_phone, 'plan_name', b.plan_name, 'experience_id', b.experience_id,
    'date', b.date, 'amount', p.amount_cop, 'received_by', p.received_by, 'total', b.total_cop - coalesce(b.discount_cop, 0), 'source', b.source,
    'method', p.method, 'paid_before', greatest(public.net_paid(b.id) - p.amount_cop, 0), 'provider_name', v_provider, 'reported_by_name', v_by);
end $$;
revoke all on function public.claim_payment_received(uuid) from public, anon, authenticated;
grant execute on function public.claim_payment_received(uuid) to service_role;
