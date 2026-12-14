-- ============================================================================================================
-- PARASAIL CARTAGENA · Llave del celular: vuelve la regla de los 7 dígitos
--
-- `20270220000000_cancellations_transfers.sql` redefinió `public.phone_key` como «los últimos 10 dígitos» y se perdió la regla de
-- `20270117000000_customers.sql`: un número con menos de 7 dígitos NO tiene llave (null). Sin ella, «12» era una llave válida: se
-- podían crear clientes con celulares cortos y `set_customer_stay('12', …)` respondía `not_found` en vez de `invalid_phone`.
-- Esta migración restaura la definición original (también `parallel safe`). Con 7 dígitos o más el resultado no cambia (los últimos
-- 10), así que la búsqueda por celular, los traslados y el directorio de clientes siguen igual.
-- Idempotente.
-- ============================================================================================================
create or replace function public.phone_key(p text) returns text language sql immutable parallel safe as $$
  select case when length(d) >= 7 then right(d, 10) end from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;
