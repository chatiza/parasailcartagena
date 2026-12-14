-- ============================================================================================================
-- Infantes (0-4 años) en las reservas de la web.
--
-- Los infantes no pagan ni ocupan cupo: no cambian el total, el anticipo ni el número de personas (adultos + niños). Solo se registran, para que
-- el equipo sepa cuántos van. Las reservas anteriores y las de venta manual quedan en 0.
--
-- SOLO AGREGA una columna. Es idempotente (se puede aplicar dos veces).
-- ============================================================================================================
alter table public.bookings add column if not exists infants int not null default 0 check (infants >= 0 and infants <= 20);
comment on column public.bookings.infants is 'Infantes de 0 a 4 años (gratis, sin cupo): solo registro. Adultos y niños siguen en adults y children.';
