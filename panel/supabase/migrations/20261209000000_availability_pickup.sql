-- ============================================================================================================
-- Control de disponibilidad · el guía ve el HOTEL DE RECOGIDA de cada reserva de la empresa (de sus productos autorizados).
--
-- Es el mismo dato que ya se guarda en cada reserva (`bookings.lodging`): en la web, «hotel o alojamiento donde te recogemos»; en la
-- venta manual, «Hotel o alojamiento del cliente (lugar de recogida)». Vacío = no se indicó.
--
-- SOLO reemplaza la vista availability_bookings con UNA columna nueva al final (`lodging`): no cambia datos, permisos ni nada más.
-- Las demás columnas y el filtro (solo usuarios de «Control de disponibilidad», solo sus productos, solo reservas activas) son idénticos.
-- Requiere 20261208000000_availability_control.sql (que desde ahora define la vista igual, con esta columna: los dos archivos se pueden
-- volver a aplicar en cualquier orden). Idempotente y en una transacción.
-- ORDEN: aplícala ANTES de publicar la versión nueva del panel (la lista de reservas del guía pide esta columna).
-- ============================================================================================================
begin;

create or replace view public.availability_bookings as
select
  b.id, b.date, b.experience_id, b.slot_id, b.start_time,
  public.inventory_turn(b.experience_id, b.slot_id, b.start_time) as turn,
  b.plan_name, b.holder_name, b.holder_phone,
  b.adults, b.children, b.infants, (b.adults + b.children) as pax,
  b.booking_status, b.attendance_status,
  (b.total_cop - b.discount_cop) as payable_cop,
  greatest(f.received_cop - f.refunded_cop, 0) as paid_cop,
  greatest(b.total_cop - b.discount_cop - greatest(f.received_cop - f.refunded_cop, 0), 0) as balance_cop,
  b.created_at,
  -- nueva: hotel o alojamiento de recogida
  nullif(btrim(b.lodging), '') as lodging
from public.bookings b
join public.booking_finance_def f on f.booking_id = b.id
where public.app_role() = 'availability'
  and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and b.experience_id = any(public.app_products());

revoke all on public.availability_bookings from public, anon, authenticated;
grant select on public.availability_bookings to authenticated;

-- Que la API (PostgREST) vea de inmediato la columna nueva.
notify pgrst, 'reload schema';

commit;
