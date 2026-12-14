-- ============================================================================================================
-- Varias actividades en un solo pago (carrito).
--
-- Cada actividad sigue siendo UNA reserva (con su proveedor, fecha, horario, anticipo y saldo), así todo el panel, las comisiones y los
-- reportes funcionan igual. Si el cliente reserva 2 o 3 actividades juntas, sus reservas comparten `group_id` (un identificador de la compra; la primera reserva es
-- la referencia del link de Bold y la única que guarda el link). Bold cobra la suma de los anticipos; al aprobarse, todas quedan pagadas.
-- Una reserva de una sola actividad tiene `group_id` vacío, exactamente como hasta ahora.
--
-- SOLO AGREGA una columna. Es idempotente (se puede aplicar dos veces).
-- ============================================================================================================
alter table public.bookings add column if not exists group_id uuid;
comment on column public.bookings.group_id is 'Compra de varias actividades con un solo pago: identificador compartido por las reservas del grupo (la primera lleva el link de Bold). Vacío = reserva de una sola actividad.';
create index if not exists bookings_group_idx on public.bookings (group_id) where group_id is not null;
