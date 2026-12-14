-- Pruebas del rol CONDUCTOR (ruta de recogidas) contra Postgres real. Ejecutar con supabase/tests/run.sh.
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
$$ begin if cond is not true then raise exception 'FALLÓ: %', msg; end if; raise notice 'ok  %', msg; end $$;

-- Como usuario autenticado: mensaje de error (o null si no falló).
create or replace function pg_temp.err(uid uuid, sql text) returns text language plpgsql as
$$
declare m text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  begin execute sql; exception when others then m := sqlerrm; end;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  return m;
end $$;

-- Como usuario autenticado: primer valor como texto (falla si la consulta falla).
create or replace function pg_temp.q(uid uuid, sql text) returns text language plpgsql as
$$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  execute sql into v;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  return v;
end $$;

-- Con el rol actual (dueño de la base / sistema, como el checkout): mensaje de error o null.
create or replace function pg_temp.err_su(sql text) returns text language plpgsql as
$$ declare m text; begin begin execute sql; exception when others then m := sqlerrm; end; return m; end $$;

-- Como el servidor (llave de servicio): primer valor como texto.
create or replace function pg_temp.svc(sql text) returns text language plpgsql as
$$
declare v text;
begin
  perform set_config('request.jwt.claim.role', 'service_role', true);
  set local role service_role;
  execute sql into v;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  return v;
end $$;

-- Tablas y vistas del esquema public en las que un usuario ve AL MENOS una fila (o null si la consulta da error de permiso).
create or replace function pg_temp.visible_relations(uid uuid) returns text[] language plpgsql as
$$
declare r record; n bigint; out text[] := '{}';
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  for r in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
            where s.nspname = 'public' and c.relkind in ('r', 'v', 'm') order by c.relname loop
    begin
      execute format('select count(*) from public.%I', r.relname) into n;
      if n > 0 then out := out || r.relname::text; end if;
    exception when others then null; -- sin permiso: no ve nada
    end;
  end loop;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  return out;
end $$;

\set adm   'dd000000-0000-0000-0000-000000000001'
\set ase   'dd000000-0000-0000-0000-000000000002'
\set juan  'dd000000-0000-0000-0000-000000000003'
\set luis  'dd000000-0000-0000-0000-000000000004'
\set guia  'dd000000-0000-0000-0000-000000000005'
insert into auth.users (id, email) values (:'adm', 'drv-admin@x.co'), (:'ase', 'drv-asesor@x.co'), (:'juan', 'juan@x.co'), (:'luis', 'luis@x.co'), (:'guia', 'drv-guia@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin Conductor'), (:'ase', 'advisor', 'Asesor Conductor');

-- ---------- El rol: solo el administrador lo crea y le asigna productos ----------
select pg_temp.ok(pg_temp.err(:'ase', format($$select admin_create_staff(%L, 'driver', 'Juan', null)$$, :'juan')) like '%forbidden%', 'D1. un asesor no crea conductores');
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'driver', 'Juan Conductor Pérez Gómez', null)::text$$, :'juan'));
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'driver', 'Luis Conductor', null)::text$$, :'luis'));
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'availability', 'Guía parasail', null)::text$$, :'guia'));
select pg_temp.ok((select role from staff where user_id = :'juan') = 'driver', 'D2. el administrador crea el conductor');
select pg_temp.ok(pg_temp.err(:'juan', format($$select admin_set_staff_products(%L, array['parasail'])$$, :'juan')) like '%forbidden%', 'D3. el conductor no se asigna productos');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_set_staff_products(%L, array['velero'])$$, :'juan')) like '%invalid_experience%', 'D3b. solo productos que existen (ya no hay velero, cabalgata ni paddle)');
-- Juan y Luis quedan dedicados al parasail (un solo producto): no ven los otros planes. Un conductor SIN productos ve todo (más abajo).
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'juan'));
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'luis'));
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'guia'));
select pg_temp.ok(pg_temp.q(:'juan', 'select app_products()::text') = '{parasail}', 'D4. Juan: parasail');
select pg_temp.ok(pg_temp.q(:'guia', 'select app_products()::text') = '{parasail}', 'D4b. el guía de disponibilidad sigue con sus productos');
select pg_temp.ok(pg_temp.err(:'ase', 'select admin_driver_users()') like '%forbidden%', 'D5. solo el administrador ve la lista de conductores');
select pg_temp.ok(json_array_length(pg_temp.q(:'adm', 'select admin_driver_users()::text')::json) = 2, 'D5b. el administrador ve a los 2 conductores');

-- ---------- Reservas de la empresa ----------
select pg_temp.q(:'ase', $$select create_manual_sale('whatsapp', 'Ana', 'Cliente', '3005550101', null, 'Parasail', current_date, '05:30', null, 'Hotel Sol', 3, 390000, 0, 100000, 'transferencia')$$) as c1 \gset
select pg_temp.q(:'ase', $$select create_manual_sale('whatsapp', 'Beto', 'Cliente', '3005550102', null, 'Parasail', current_date + 1, '05:30', null, 'Posada Mar', 2, 320000, 0, 0, null)$$) as v1 \gset
-- Otro plan (no es el parasail): experiencia «otro».
select pg_temp.q(:'ase', $$select create_manual_sale('whatsapp', 'Carla', 'Cliente', '3005550103', null, 'Tour en lancha nocturno', current_date, '18:15', null, 'Decameron', 2, 420000, 0, 0, null)$$) as p1 \gset
select pg_temp.q(:'ase', $$select create_manual_sale('whatsapp', 'Dora', 'Futura', '3005550104', null, 'Parasail', current_date + 5, '16:00', null, null, 1, 130000, 0, 0, null)$$) as c2 \gset

select pg_temp.ok(pg_temp.q(:'juan', 'select count(*)::text from driver_bookings') = '3', 'D6. Juan ve solo las reservas de parasail (3): no la del otro plan');
select pg_temp.ok(pg_temp.q(:'luis', format('select count(*)::text from driver_bookings where id = %L', :'p1')) = '0', 'D6b. Luis (también solo parasail) tampoco ve la del otro plan');
select pg_temp.ok(pg_temp.q(:'juan', format('select lodging from driver_bookings where id = %L', :'c1')) = 'Hotel Sol', 'D7. el conductor ve el hotel de recogida');
select pg_temp.ok(pg_temp.q(:'juan', format('select holder_phone from driver_bookings where id = %L', :'c1')) is not null, 'D7b. y el celular del cliente');
select pg_temp.ok(pg_temp.err(:'juan', 'select payable_cop from driver_bookings') is not null, 'D8. la vista del conductor no tiene dinero');
select pg_temp.ok(pg_temp.q(:'guia', 'select count(*)::text from driver_bookings') = '0', 'D9. un guía de disponibilidad no ve la ruta de los conductores');
select pg_temp.ok(pg_temp.q(:'ase', 'select count(*)::text from driver_bookings') = '0', 'D9b. un asesor tampoco');
select pg_temp.ok(pg_temp.q(:'juan', 'select count(*)::text from availability_bookings') = '0', 'D9c. el conductor no ve la vista con dinero del guía');

-- ---------- No vende ----------
select pg_temp.ok(pg_temp.err(:'juan', $$select create_manual_sale('whatsapp', 'X', 'Y', '3005550199', null, 'Parasail', current_date + 3, '05:30', null, null, 1, 130000, 0, 0, null)$$) like '%forbidden%', 'D10. el conductor no crea ventas');
select pg_temp.ok(pg_temp.err(:'juan', $$select record_inventory_units('parasail', current_date + 3, '05:30', 1, null, 'Cliente')$$) like '%forbidden%', 'D10b. ni registra unidades vendidas');
select pg_temp.ok(pg_temp.err(:'juan', format($$select availability_set_attendance(%L, 'attended')$$, :'c1')) like '%forbidden%', 'D10c. ni cambia la asistencia');
select pg_temp.ok(pg_temp.err(:'juan', 'select count(*) from bookings') is not null or pg_temp.q(:'juan', 'select count(*)::text from bookings') = '0', 'D10d. no lee la tabla de reservas');

-- ---------- Recogida ----------
select pg_temp.ok(pg_temp.q(:'juan', format('select pickup_status from driver_bookings where id = %L', :'c1')) = 'pending', 'D11. empieza pendiente');
select pg_temp.q(:'juan', format($$select driver_set_pickup(%L, 'picked_up')::text$$, :'c1'));
select pg_temp.ok(pg_temp.q(:'juan', format('select pickup_status from driver_bookings where id = %L', :'c1')) = 'picked_up', 'D12. marca recogido');
select pg_temp.ok((select booking_status from bookings where id = :'c1') = 'confirmed' and (select attendance_status from bookings where id = :'c1') = 'pending', 'D12b. marcar recogido no cambia la reserva ni la asistencia');
select pg_temp.q(:'juan', format($$select driver_set_pickup(%L, 'pending')::text$$, :'c1'));
select pg_temp.ok(pg_temp.q(:'juan', format('select coalesce(pickup_status_at::text, %L) from driver_bookings where id = %L', 'null', :'c1')) = 'null', 'D13. deshacer lo deja pendiente');
select pg_temp.q(:'juan', format($$select driver_set_pickup(%L, 'no_show')::text$$, :'v1'));
select pg_temp.ok(pg_temp.q(:'juan', format('select pickup_status from driver_bookings where id = %L', :'v1')) = 'no_show', 'D14. se puede marcar desde el día anterior (madrugada)');
select pg_temp.ok(pg_temp.err(:'juan', format($$select driver_set_pickup(%L, 'picked_up')$$, :'c2')) like '%activity_not_started%', 'D15. no se marca recogido días antes');
select pg_temp.ok(pg_temp.err(:'juan', format($$select driver_set_pickup(%L, 'picked_up')$$, :'p1')) like '%not_found%', 'D16. no toca reservas de productos que no tiene (el otro plan)');
select pg_temp.ok(pg_temp.err(:'juan', format($$select driver_set_pickup(%L, 'perdido')$$, :'c1')) like '%invalid_status%', 'D16b. solo estados válidos');
select pg_temp.ok(pg_temp.err(:'guia', format($$select driver_set_pickup(%L, 'picked_up')$$, :'c1')) like '%forbidden%', 'D16c. un guía no marca recogidas');

-- ---------- Hora de recogida y mensaje ----------
select pg_temp.q(:'juan', format($$select driver_set_pickup_time(%L, '05:00')::text$$, :'c1'));
select pg_temp.ok(pg_temp.q(:'juan', format('select pickup_time from driver_bookings where id = %L', :'c1')) = '05:00', 'D17. asigna la hora de recogida');
select pg_temp.ok(pg_temp.err(:'juan', format($$select driver_set_pickup_time(%L, '5am')$$, :'c1')) like '%invalid_time%', 'D17b. la hora debe ser HH:MM');
select pg_temp.q(:'juan', format($$select driver_mark_messaged(%L)::text$$, :'c1'));
select pg_temp.ok(pg_temp.q(:'juan', format('select (messaged_at is not null)::text from driver_bookings where id = %L', :'c1')) = 'true', 'D18. queda constancia del mensaje');
select pg_temp.ok(pg_temp.q(:'juan', format('select pickup_time from driver_bookings where id = %L', :'c1')) = '05:00', 'D18b. el mensaje no borra la hora');
select pg_temp.ok(pg_temp.q(:'juan', format('select (onway_at is null)::text from driver_bookings where id = %L', :'c1')) = 'true', 'D18c. el aviso de la noche no marca el de «voy en camino»');
select pg_temp.q(:'juan', format($$select driver_mark_messaged(%L, 'onway')::text$$, :'c1'));
select pg_temp.ok(pg_temp.q(:'juan', format('select (onway_at is not null and messaged_at is not null)::text from driver_bookings where id = %L', :'c1')) = 'true', 'D18d. quedan los 2 avisos');
select pg_temp.ok(pg_temp.err(:'juan', format($$select driver_mark_messaged(%L, 'otro')$$, :'c1')) like '%invalid_data%', 'D18e. solo los 2 tipos de aviso');

-- ---------- Perfil ----------
select pg_temp.q(:'juan', $$select driver_save_profile('300 555 0000', 'Van blanca', 'abc 123')::text$$);
select pg_temp.ok(pg_temp.q(:'juan', $$select driver_profile()->>'plate'$$) = 'ABC123', 'D19. guarda la placa normalizada');
select pg_temp.ok(pg_temp.q(:'juan', $$select driver_profile()->>'phone'$$) = '3005550000', 'D19b. y el celular solo con números');
select pg_temp.ok(pg_temp.err(:'juan', $$select driver_save_profile('12', null, null)$$) like '%invalid_phone%', 'D19c. celular inválido');
select pg_temp.ok(pg_temp.err(:'guia', $$select driver_profile()$$) like '%forbidden%', 'D19d. solo el conductor');

-- ---------- Cupos (solo lectura) ----------
-- La base trae las 4 salidas reales de Parasail (9:00, 11:00, 14:00 y 16:00, sin cupo); este escenario arma las suyas.
delete from inventory_turns where experience_id = 'parasail';
select pg_temp.q(:'adm', $$select admin_save_inventory_turn('parasail', '05:30', 10, true)::text$$);
select pg_temp.ok((pg_temp.q(:'juan', $$select driver_board(current_date, current_date, 'parasail')::text$$)::json -> 'slots' -> 0 ->> 'available') = '7', 'D20. ve los cupos libres (10 − 3)');
select pg_temp.ok(json_array_length(pg_temp.q(:'juan', $$select driver_board(current_date, current_date, 'otro')::text$$)::json -> 'slots') = 0, 'D20b. no ve cupos de lo que no es su producto');
select pg_temp.ok(pg_temp.err(:'juan', $$select admin_save_inventory_turn('parasail', '05:30', 20, true)$$) like '%forbidden%', 'D20c. no cambia la capacidad');
select pg_temp.ok(pg_temp.err(:'guia', $$select driver_board(current_date, current_date, null)$$) like '%forbidden%', 'D20d. driver_board es solo del conductor');

-- ---------- Cambio de rol y baja ----------
select pg_temp.q(:'adm', format($$select admin_update_staff(%L, 'driver', 'Luis Conductor', null, false)::text$$, :'luis'));
select pg_temp.ok(pg_temp.q(:'luis', 'select count(*)::text from driver_bookings') = '0', 'D21. un conductor desactivado no ve nada');
select pg_temp.ok((select count(*) from staff_products where user_id = :'luis') = 1, 'D21b. desactivar no le quita los productos');
select pg_temp.q(:'adm', format($$select admin_update_staff(%L, 'availability', 'Luis Conductor', null, true)::text$$, :'luis'));
select pg_temp.ok((select count(*) from staff_products where user_id = :'luis') = 0, 'D22. al cambiar de rol pierde los productos');

-- ---------- Barrido de fugas ----------
select pg_temp.ok(pg_temp.visible_relations(:'juan') <@ array['driver_bookings', 'staff', 'staff_products'],
  'D23. el conductor solo ve su ruta y su usuario: ' || array_to_string(pg_temp.visible_relations(:'juan'), ', '));
select pg_temp.ok(not (pg_temp.visible_relations(:'guia') && array['driver_bookings', 'booking_pickups', 'driver_profiles']), 'D23b. el guía no ve nada del conductor');
select pg_temp.ok(not (pg_temp.visible_relations(:'ase') && array['driver_bookings', 'booking_pickups', 'driver_profiles']), 'D23c. el asesor tampoco');
select pg_temp.ok('booking_pickups' = any(pg_temp.visible_relations(:'adm')), 'D24. el administrador puede consultar las recogidas');

-- ---------- Sin productos marcados, el conductor ve TODAS las reservas (20261221000100) ----------
\set pepe 'dd000000-0000-0000-0000-000000000006'
insert into auth.users (id, email) values (:'pepe', 'pepe@x.co');
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'driver', 'Pepe Conductor', null)::text$$, :'pepe'));
select pg_temp.q(:'ase', $$select create_manual_sale('whatsapp', 'Otro', 'Plan', '3005550177', null, 'Tour por la isla', current_date + 2, null, null, 'Hotel X', 2, 100000, 0, 0, null)$$) as otro \gset
select pg_temp.ok(pg_temp.q(:'pepe', 'select count(*)::text from driver_bookings')::int = (select count(*) from bookings where booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')),
  'D29. sin productos marcados ve todas las reservas activas');
select pg_temp.ok(pg_temp.q(:'pepe', format('select experience_id from driver_bookings where id = %L', :'otro')) = 'otro', 'D29b. también las de otros planes');
select pg_temp.ok(pg_temp.q(:'pepe', format($$select driver_set_pickup(%L, 'picked_up')->>'status'$$, :'p1')) = 'picked_up', 'D29c. y puede marcarlas');
select pg_temp.ok((pg_temp.q(:'pepe', 'select driver_profile()::text')::json ->> 'all_products') = 'true'
  and json_array_length(pg_temp.q(:'pepe', 'select driver_profile()::text')::json -> 'products') = 1, 'D29d. su perfil dice que ve todos los productos (hoy solo existe el parasail)');
select pg_temp.ok(json_array_length(pg_temp.q(:'pepe', $$select driver_board(current_date, current_date, 'parasail')::text$$)::json -> 'slots') >= 1, 'D29e. ve los cupos de todos los productos');
select pg_temp.ok(pg_temp.q(:'juan', format('select count(*)::text from driver_bookings where id = %L', :'otro')) = '0', 'D30. con productos marcados sigue viendo solo esos');
select pg_temp.ok(pg_temp.err(:'pepe', 'select payable_cop from driver_bookings') is not null, 'D30b. y nunca ve dinero');


-- ---------- Ventas de proveedores en la ruta del conductor (20261223000000) ----------
\set sara 'dd000000-0000-0000-0000-000000000007'
insert into auth.users (id, email) values (:'sara', 'sara-parasail@x.co');
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'availability', 'Sara Parasail', null)::text$$, :'sara'));
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'sara'));
select pg_temp.q(:'sara', $$select record_inventory_units('parasail', current_date + 1, '05:30', 2, null, 'Belen Vasquez')->>'id'$$) as mv1 \gset
select pg_temp.q(:'sara', format($$select set_sale_contact(%L, 'Hotel Grand Caribe', '+56 948984222')::text$$, :'mv1'));
select pg_temp.q(:'sara', $$select record_inventory_units('parasail', current_date + 1, '05:30', 1, null, 'Usuario Insta')->>'id'$$) as mv2 \gset
select pg_temp.q(:'sara', format($$select set_sale_contact(%L, null, '@carolina.sp')::text$$, :'mv2'));
select pg_temp.q(:'sara', $$select record_inventory_units('parasail', current_date + 1, '05:30', 1, null, 'Cancelada')->>'id'$$) as mv3 \gset
select pg_temp.q(:'sara', format($$select correct_inventory_movement(%L, 0, 'se canceló')::text$$, :'mv3'));

select pg_temp.ok(pg_temp.q(:'juan', format($$select source || '|' || seller || '|' || holder_name || '|' || pax || '|' || lodging || '|' || holder_phone from driver_bookings where id = %L$$, :'mv1'))
  = 'proveedor|Sara Parasail|Belen Vasquez|2|Hotel Grand Caribe|+56 948984222', 'D31. el conductor de parasail ve la venta de Sara: cliente, cupos, hotel y WhatsApp');
select pg_temp.ok(pg_temp.q(:'juan', format($$select holder_phone || '|' || contact from driver_bookings where id = %L$$, :'mv2')) = '|@carolina.sp', 'D31b. con un @usuario no hay celular, pero se ve el contacto');
select pg_temp.ok(pg_temp.q(:'juan', format('select count(*)::text from driver_bookings where id = %L', :'mv3')) = '0', 'D31c. una venta corregida a 0 no sale');
select pg_temp.ok(pg_temp.q(:'luis', format('select count(*)::text from driver_bookings where id = %L', :'mv1')) is null or pg_temp.q(:'luis', format('select count(*)::text from driver_bookings where id = %L', :'mv1')) = '0', 'D31d. quien ya no es conductor (Luis) no la ve');
select pg_temp.ok(pg_temp.q(:'pepe', format('select count(*)::text from driver_bookings where id = %L', :'mv1')) = '1', 'D31e. el conductor que ve todo, sí');

select pg_temp.ok(pg_temp.q(:'juan', format($$select driver_set_pickup(%L, 'picked_up')->>'status'$$, :'mv1')) = 'picked_up'
  and pg_temp.q(:'juan', format('select pickup_status from driver_bookings where id = %L', :'mv1')) = 'picked_up', 'D32. la marca como recogida');
select pg_temp.q(:'juan', format($$select driver_set_pickup_time(%L, '04:50')::text$$, :'mv1'));
select pg_temp.q(:'juan', format($$select driver_mark_messaged(%L, 'night')::text$$, :'mv1'));
select pg_temp.ok(pg_temp.q(:'juan', format($$select pickup_time || '|' || (messaged_at is not null) from driver_bookings where id = %L$$, :'mv1')) = '04:50|true', 'D32b. y le asigna hora y deja constancia del aviso');
select pg_temp.ok((select units from inventory_movements where id = :'mv1') = 2 and pg_temp.q(:'sara', format($$select units::text from my_inventory_movements where id = %L$$, :'mv1')) = '2',
  'D32c. la venta de Sara no cambia (sigue intacta en su historial)');
select pg_temp.ok(pg_temp.err(:'juan', format($$select driver_set_pickup(%L, 'picked_up')$$, :'mv3')) like '%not_found%', 'D32d. una venta en 0 no se puede marcar');
select pg_temp.ok(pg_temp.err(:'sara', format($$select driver_set_pickup(%L, 'picked_up')$$, :'mv1')) like '%forbidden%', 'D32e. el proveedor no usa las funciones del conductor');
select pg_temp.ok(not ('movement_pickups' = any(pg_temp.visible_relations(:'juan'))) and not ('inventory_sale_contacts' = any(pg_temp.visible_relations(:'juan'))),
  'D33. el conductor no lee las tablas directo (solo su vista)');

-- ---------- Todos los CANALES de sus productos: web pagada sí, web sin pagar no, manual sí, proveedor sí ----------
insert into bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('parasail', current_date + 1, 'morning', 'h1', 2, 0, 320000, 64000, 'Web Pagada', 'w@x.co', '+573001110000', 'Hotel Web', 'pending_payment') returning id as web_paid \gset
update bookings set status = 'paid', paid_at = now() where id = :'web_paid';
insert into bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('parasail', current_date + 1, 'morning', 'h1', 1, 0, 160000, 32000, 'Web Sin Pagar', 'n@x.co', '+573001110001', 'Hotel Web', 'pending_payment') returning id as web_unpaid \gset
select pg_temp.ok((select booking_status from bookings where id = :'web_paid') = 'confirmed', 'D34. (la venta web pagada queda confirmada)');
select pg_temp.ok(pg_temp.q(:'juan', format($$select source || '|' || holder_name || '|' || lodging from driver_bookings where id = %L$$, :'web_paid')) = 'empresa|Web Pagada|Hotel Web',
  'D34b. el conductor ve la venta de la WEB pagada de su producto, con su hotel');
select pg_temp.ok(pg_temp.q(:'juan', format('select count(*)::text from driver_bookings where id = %L', :'web_unpaid')) = '0', 'D34c. la de la web que aún no pagó no sale (todavía no va)');
select pg_temp.ok(pg_temp.q(:'juan', format('select count(*)::text from driver_bookings where id = %L', :'v1')) = '1', 'D34d. y las ventas manuales de Parasail Cartagena de su producto sí');
-- ---------- Mensajes de WhatsApp editables (20261225000000) ----------
select pg_temp.ok(pg_temp.q(:'juan', 'select driver_message_templates()::text') = '[]', 'M1. sin textos guardados: el panel usa los ejemplos');
select pg_temp.ok(pg_temp.err(:'juan', $$select admin_save_driver_message('parasail', 'night', 'Hola {nombre}')$$) like '%forbidden%', 'M2. el conductor no cambia los mensajes');
select pg_temp.ok(pg_temp.err(:'ase', 'select driver_message_templates()') like '%forbidden%', 'M2b. un asesor no los lee');
select pg_temp.q(:'adm', $$select admin_save_driver_message('parasail', 'night', '  Hola {nombre}, ida y regreso  ')::text$$);
select pg_temp.q(:'adm', $$select admin_save_driver_message('parasail', 'onway', 'Voy por ti {nombre}')::text$$);
select pg_temp.ok(pg_temp.q(:'juan', $$select string_agg(x->>'experience_id' || '|' || (x->>'kind') || '|' || (x->>'body'), ';' order by x->>'kind') from json_array_elements(driver_message_templates()) x$$)
  = 'parasail|night|Hola {nombre}, ida y regreso;parasail|onway|Voy por ti {nombre}',
  'M3. Juan ve los textos de su producto (parasail: aviso de la noche y «voy en camino»), sin espacios de más');
select pg_temp.ok(json_array_length(pg_temp.q(:'adm', 'select driver_message_templates()::text')::json) = 2, 'M3b. el administrador ve todos');
select pg_temp.q(:'adm', $$select admin_save_driver_message('parasail', 'night', 'Otro texto')::text$$);
select pg_temp.ok((select body from driver_message_templates where experience_id = 'parasail' and kind = 'night') = 'Otro texto', 'M4. guardar de nuevo lo reemplaza');
select pg_temp.q(:'adm', $$select admin_save_driver_message('parasail', 'night', '   ')::text$$);
select pg_temp.ok(not exists (select 1 from driver_message_templates where experience_id = 'parasail' and kind = 'night')
  and exists (select 1 from driver_message_templates where experience_id = 'parasail' and kind = 'onway'), 'M5. vacío = vuelve al ejemplo (solo ese aviso)');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_save_driver_message('kayak', 'night', 'x')$$) like '%invalid_experience%'
  and pg_temp.err(:'adm', $$select admin_save_driver_message('cabalgata', 'night', 'x')$$) like '%invalid_experience%', 'M6. producto desconocido (o de los que ya no existen): rechazado');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_save_driver_message('parasail', 'otro', 'x')$$) like '%invalid_data%', 'M6b. aviso desconocido: rechazado');
select pg_temp.ok(pg_temp.err(:'juan', 'select count(*) from driver_message_templates') is not null or pg_temp.q(:'juan', 'select count(*)::text from driver_message_templates') = '0', 'M7. la tabla no se lee directo');
\echo '=== PRUEBAS DEL CONDUCTOR: TODAS PASARON ==='
