-- ============================================================================================================
-- Control de disponibilidad · CIERRE DE CADA SALIDA.
--
-- Regla del negocio: cada salida se cierra 30 minutos después de su hora (hora de Colombia). La salida de las 5:30 a. m. cierra a
-- las 6:00 a. m. («el día se cierra a las 6 a. m. porque se sale a las 5 a. m.»); las de la tarde, 30 minutos después de la suya.
-- Después del cierre, el proveedor ya no puede registrar ventas para ese día en esa salida.
--
--  · inventory_turn_closes_at(fecha, salida): el instante en que cierra la salida.
--  · Disparador en inventory_movements: rechaza una VENTA ('sale') de una salida que ya cerró → 'turn_closed'. Los AJUSTES
--    (correcciones) siguen permitidos: corregir un error de una salida pasada es válido.
--  · No toca las reservas de la empresa (la web ya cierra la salida de la mañana a las 8:00 p. m. del día anterior; las ventas
--    manuales del equipo no cambian).
--
-- Va aparte (no cambia record_inventory_units): volver a aplicar 20261208000000 o 20261215000000 no lo quita. No cambia ni borra
-- datos. Idempotente y en una transacción.
-- ============================================================================================================
begin;

create or replace function public.inventory_turn_closes_at(p_date date, p_turn text) returns timestamptz
language sql stable set search_path = public as
$$
  select case when p_date is null or p_turn !~ '^\d{1,2}:\d{2}$' then null
              else ((p_date + p_turn::time) at time zone 'America/Bogota') + interval '30 minutes' end
$$;
comment on function public.inventory_turn_closes_at(date, text) is 'Cuándo cierra una salida: 30 minutos después de su hora (hora de Colombia).';
revoke all on function public.inventory_turn_closes_at(date, text) from public, anon;
grant execute on function public.inventory_turn_closes_at(date, text) to authenticated, service_role;

create or replace function public.inventory_movements_closed_guard() returns trigger
language plpgsql set search_path = public as
$$
begin
  if new.kind = 'sale' and now() >= public.inventory_turn_closes_at(new.activity_date, new.turn) then
    raise exception 'turn_closed' using hint = 'Cada salida cierra 30 minutos después de su hora.';
  end if;
  return new;
end $$;

drop trigger if exists inventory_movements_closed_t on public.inventory_movements;
create trigger inventory_movements_closed_t before insert on public.inventory_movements
  for each row execute function public.inventory_movements_closed_guard();

notify pgrst, 'reload schema';

commit;
