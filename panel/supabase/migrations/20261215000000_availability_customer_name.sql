-- ============================================================================================================
-- Control de disponibilidad · el proveedor anota el NOMBRE DEL CLIENTE en cada venta que reporta (para llevar el control de sus
-- propias reservas).
--
--  · inventory_movements.customer_name: opcional, 2 a 120 letras. Solo en las ventas (los ajustes conservan el de la venta).
--  · record_inventory_units recibe p_customer (al final, opcional): la llamada anterior sigue funcionando igual.
--  · my_inventory_movements (el historial del proveedor) trae customer_name al final.
--
-- PRIVACIDAD (igual que el resto de los movimientos): el nombre lo ve SOLO el proveedor que lo escribió. El administrador no tiene
-- política RLS sobre los movimientos, la tabla no se audita y ni el tablero ni la lista de usuarios de disponibilidad lo devuelven.
--
-- Requiere 20261208000000_availability_control.sql (que desde ahora define todo esto igual: los dos archivos se pueden volver a aplicar
-- en cualquier orden). No cambia ni borra datos. Idempotente y en una transacción.
-- ORDEN: aplícala ANTES de publicar la versión nueva del panel (el historial del proveedor pide la columna nueva).
-- ============================================================================================================
begin;

alter table public.inventory_movements add column if not exists customer_name text;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.inventory_movements'::regclass and conname = 'inventory_movements_customer_name_check') then
    alter table public.inventory_movements add constraint inventory_movements_customer_name_check
      check (customer_name is null or char_length(btrim(customer_name)) between 2 and 120);
  end if;
end $$;
comment on column public.inventory_movements.customer_name is 'Nombre del cliente que escribió el proveedor (opcional). Solo lo ve ese proveedor.';

-- La firma cambia (un parámetro nuevo al final): se quita la anterior para que la API no encuentre dos funciones con el mismo nombre.
drop function if exists public.record_inventory_units(text, date, text, int, text);

-- Registrar unidades vendidas por fuera (con el nombre del cliente, opcional). Descuenta del inventario general de inmediato.
create or replace function public.record_inventory_units(p_experience text, p_date date, p_turn text, p_units int, p_note text default null, p_customer text default null) returns json
language plpgsql security definer set search_path = public as
$$
declare today date := public.bogota_date(now()); t text; n int; cap int; u record; id uuid; left_after int; note text := nullif(btrim(coalesce(p_note, '')), '');
        customer text := nullif(regexp_replace(btrim(coalesce(p_customer, '')), '\s+', ' ', 'g'), '');
begin
  perform public.require_role('availability');
  if p_experience is null or not (p_experience = any(public.app_products())) then raise exception 'product_not_authorized'; end if;
  if p_date is null or p_date < today or p_date > today + 365 then raise exception 'invalid_date'; end if;
  if p_units is null or p_units < 1 or p_units > 1000 then raise exception 'invalid_units'; end if;
  if note is not null and char_length(note) > 300 then raise exception 'note_too_long'; end if;
  if customer is not null and char_length(customer) not between 2 and 120 then raise exception 'invalid_customer_name'; end if;
  t := nullif(btrim(coalesce(p_turn, '')), '');
  if t is null then
    select count(*), min(turn) into n, t from public.inventory_turns where experience_id = p_experience and active;
    if n <> 1 then raise exception 'turn_required'; end if;
  elsif not exists (select 1 from public.inventory_turns where experience_id = p_experience and turn = t and active) then
    raise exception 'turn_not_available';
  end if;
  perform public.inventory_lock(p_experience, p_date, t);
  cap := public.inventory_capacity(p_experience, p_date, t);
  if cap is not null then
    select * into u from public.inventory_usage(p_experience, p_date, t);
    if u.company + u.held + u.providers + p_units > cap then
      raise exception 'sold_out' using hint = format('Quedan %s cupos.', greatest(cap - u.company - u.held - u.providers, 0));
    end if;
    left_after := cap - u.company - u.held - u.providers - p_units;
  end if;
  insert into public.inventory_movements (created_by, experience_id, activity_date, turn, units, kind, note, customer_name)
  values (auth.uid(), p_experience, p_date, t, p_units, 'sale', note, customer) returning inventory_movements.id into id;
  return json_build_object('id', id, 'turn', t, 'available', left_after);
end $$;
revoke all on function public.record_inventory_units(text, date, text, int, text, text) from public, anon;
grant execute on function public.record_inventory_units(text, date, text, int, text, text) to authenticated, service_role;

-- Historial propio del proveedor (RLS de la tabla: cada quien ve solo lo suyo): ahora con el nombre del cliente, al final.
create or replace view public.my_inventory_movements with (security_invoker = true) as
select m.id, m.created_at, m.experience_id, m.activity_date, m.turn, m.units, m.kind, m.corrects_id, m.note,
       case when m.kind = 'sale' then m.units + coalesce((select sum(a.units) from public.inventory_movements a where a.corrects_id = m.id), 0) end::int as net_units,
       m.customer_name
  from public.inventory_movements m;
revoke all on public.my_inventory_movements from public, anon, authenticated;
grant select on public.my_inventory_movements to authenticated;

notify pgrst, 'reload schema';

commit;
