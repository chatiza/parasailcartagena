-- ============================================================================================================
-- LA COTIZACIÓN SIGUE LA FECHA DE SU RESERVA.
--
-- Al vender, la cotización crea una reserva por producto y cada producto guarda su `booking_id`. Si después se cambia la fecha o la hora
-- de la reserva (el administrador directo, o una novedad aprobada), la reserva cambiaba pero el producto de la cotización seguía con la
-- fecha vieja: la lista de cotizaciones, el asistente de IA, Copiloto y todo lo que lee `quote_items` mostraban la fecha anterior.
--
-- Ahora, cada vez que cambia `date` o `start_time` de una reserva, el producto de la cotización ligado a ella queda con la misma fecha y
-- hora. Una reserva de la web no tiene `start_time` (su horario es `slot_id`): ahí solo se copia la fecha.
-- Además se corrigen una vez los productos que ya quedaron con la fecha vieja (solo los de reservas no anuladas).
--
-- SOLO AGREGA una función y un disparador y actualiza la fecha/hora de los productos desfasados. No cambia precios, personas ni reservas.
-- Es idempotente y va en una transacción.
-- ============================================================================================================
begin;

create or replace function public.quote_items_follow_booking() returns trigger
language plpgsql security definer set search_path = public as
$$
begin
  update public.quote_items i
     set date = new.date,
         start_time = coalesce(new.start_time, i.start_time)
   where i.booking_id = new.id
     and (i.date is distinct from new.date or (new.start_time is not null and i.start_time is distinct from new.start_time));
  return null;
end $$;
revoke all on function public.quote_items_follow_booking() from public, anon, authenticated;

drop trigger if exists bookings_quote_items_follow on public.bookings;
create trigger bookings_quote_items_follow after update of date, start_time on public.bookings
  for each row when (old.date is distinct from new.date or old.start_time is distinct from new.start_time)
  execute function public.quote_items_follow_booking();

-- Una sola vez: los productos que ya quedaron con la fecha vieja.
update public.quote_items i
   set date = b.date,
       start_time = coalesce(b.start_time, i.start_time)
  from public.bookings b
 where b.id = i.booking_id
   and b.booking_status <> 'cancelled'
   and (i.date is distinct from b.date or (b.start_time is not null and i.start_time is distinct from b.start_time));

commit;
