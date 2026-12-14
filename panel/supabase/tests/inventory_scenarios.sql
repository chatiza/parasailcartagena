-- Pruebas del CONTROL DE DISPONIBILIDAD (inventario centralizado, rol «Control de disponibilidad» y matriz de avisos de WhatsApp)
-- contra Postgres real. Ejecutar con supabase/tests/run.sh (después de las migraciones). Autónomo: crea sus propias cuentas y reservas.
-- Falla (ON_ERROR_STOP) en la primera aserción rota. Los números de las pruebas obligatorias (P1…P10) aparecen en cada mensaje.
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

-- Disponibilidad de un horario en el tablero de un usuario (null si el horario no aparece).
create or replace function pg_temp.avail(uid uuid, exp text, d date, turn text, field text default 'available') returns text language plpgsql as
$$
begin
  return pg_temp.q(uid, format($q$select s->>%L from json_array_elements(availability_board(%L::date, %L::date, %L)->'slots') s where s->>'turn' = %L$q$, field, d, d, exp, turn));
end $$;

-- ---------- Datos base ----------
\set adm 'da000000-0000-0000-0000-000000000001'
\set ase 'da000000-0000-0000-0000-000000000002'
\set oscar 'da000000-0000-0000-0000-000000000003'
\set pedro 'da000000-0000-0000-0000-000000000004'
\set guia 'da000000-0000-0000-0000-000000000005'
\set sinp 'da000000-0000-0000-0000-000000000006'
\set provu 'da000000-0000-0000-0000-000000000007'
\set baja 'da000000-0000-0000-0000-000000000008'
\set provid 'db000000-0000-0000-0000-000000000001'
insert into auth.users (id, email) values (:'adm', 'inv-admin@x.co'), (:'ase', 'inv-asesor@x.co'), (:'oscar', 'oscar@x.co'), (:'pedro', 'pedro@x.co'),
  (:'guia', 'guia-parasail@x.co'), (:'sinp', 'inv-sinprod@x.co'), (:'provu', 'inv-prov@x.co'), (:'baja', 'baja@x.co');
insert into providers (id, name) values (:'provid', 'Marine Inventario');
insert into staff (user_id, role, full_name, provider_id) values
  (:'adm', 'admin', 'Admin Inventario', null), (:'ase', 'advisor', 'Asesor Inventario', null), (:'sinp', 'availability', 'Disponibilidad sin productos', null),
  (:'provu', 'provider', 'Proveedor Inventario', :'provid');

-- ---------- Rol «Control de disponibilidad»: solo el administrador lo crea y le asigna productos ----------
select pg_temp.ok(pg_temp.err(:'ase', format($$select admin_create_staff(%L, 'availability', 'Oscar', null)$$, :'oscar')) like '%forbidden%', 'R1. un asesor no crea usuarios de disponibilidad');
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'availability', 'Oscar Guía', null)::text$$, :'oscar'));
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'availability', 'Pedro Proveedor', null)::text$$, :'pedro'));
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'availability', 'Guía Parasail', null)::text$$, :'guia'));
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'availability', 'Usuario de baja', null)::text$$, :'baja'));
select pg_temp.ok((select role from staff where user_id = :'oscar') = 'availability', 'R2. el administrador crea el usuario con el rol nuevo');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select admin_set_staff_products(%L, array['parasail'])$$, :'oscar')) like '%forbidden%', 'R3. un usuario de disponibilidad no se asigna productos');
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'oscar'));
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'pedro'));
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'guia'));
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'baja'));
select pg_temp.ok(pg_temp.q(:'oscar', 'select app_products()::text') = '{parasail}' and pg_temp.q(:'guia', 'select app_products()::text') = '{parasail}', 'R4. Oscar y la guía: parasail autorizado');
select pg_temp.ok(pg_temp.q(:'sinp', 'select app_products()::text') = '{}', 'R4b. un usuario de disponibilidad sin productos asignados no tiene ninguno');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])$$, :'ase')) like '%not_found%', 'R5. solo se asignan productos a usuarios de disponibilidad');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_set_staff_products(%L, array['hotel'])$$, :'oscar')) like '%invalid_experience%'
  and pg_temp.err(:'adm', format($$select admin_set_staff_products(%L, array['velero'])$$, :'oscar')) like '%invalid_experience%', 'R5b. solo productos válidos (el único es parasail)');
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail', 'parasail'])::text$$, :'oscar'));
select pg_temp.ok((select count(*) from staff_products where user_id = :'oscar') = 1, 'R5c. reasignar la misma lista no duplica');
select pg_temp.ok(pg_temp.err(:'ase', 'select admin_availability_users()') like '%forbidden%', 'R6. solo el administrador ve la lista de usuarios de disponibilidad');

-- ---------- Sin capacidad configurada nada cambia (como hasta hoy) ----------
\set d '(current_date + 10)'
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30', 'capacity') is null, 'C0. sin capacidad configurada el horario no tiene control');
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Sin', 'Control', '3001110000', null, 'Parasail', current_date + 10, null, null, null, 30, 3900000, 0, 0, null)$$) as sin_control \gset
select pg_temp.ok(:'sin_control' is not null, 'C0b. sin capacidad, una venta manual de parasail sin hora y de 30 personas se registra igual que antes');
select pg_temp.ok(pg_temp.svc($$select public_availability('parasail', current_date + 10, current_date + 10)::text$$) = '{}', 'C0c. la web no recibe ningún límite mientras no se configure');
select pg_temp.q(:'adm', format($$select admin_cancel_booking(%L, 'prueba sin control')::text$$, :'sin_control'));

-- ---------- Configuración de capacidad (solo administrador, auditada) ----------
-- La base trae las 4 salidas reales de Parasail (9:00, 11:00, 14:00 y 16:00, sin cupo); este escenario arma las suyas.
delete from inventory_turns where experience_id = 'parasail';
select pg_temp.ok(pg_temp.err(:'ase', $$select admin_save_inventory_turn('parasail', '17:30', 20, true)$$) like '%forbidden%', 'C1. un asesor no cambia la capacidad');
select pg_temp.ok(pg_temp.err(:'oscar', $$select admin_save_inventory_turn('parasail', '17:30', 20, true)$$) like '%forbidden%', 'C1b. un usuario de disponibilidad tampoco');
select pg_temp.q(:'adm', $$select admin_save_inventory_turn('parasail', '17:30', 20, true)::text$$);
select pg_temp.q(:'adm', $$select admin_save_inventory_turn('parasail', '05:30', 20, true)::text$$);
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_save_inventory_turn('parasail', '25:00', 20, true)$$) like '%invalid_time%', 'C2. la hora debe ser HH:MM');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_save_inventory_turn('parasail', '17:30', -1, true)$$) like '%invalid_capacity%', 'C2b. la capacidad no es negativa');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_save_inventory_turn('velero', '05:30', 8, true)$$) like '%invalid_experience%', 'C2c. solo productos válidos (velero ya no existe)');
select pg_temp.ok((select count(*) from audit_log where table_name = 'inventory_turns' and actor_id = :'adm') >= 2, 'C3. los cambios de capacidad quedan en la auditoría');
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30', 'capacity') = '20' and pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30') = '20', 'C4. capacidad inicial 20 y 20 disponibles');

-- PENDIENTE: los horarios web de Parasail aún no están definidos (inventory_slot_time solo ubica la hora de las ventas manuales). Con dos
-- horarios con cupo, una reserva web todavía no cae en ninguno: la base la rechaza en vez de dejarla sin control.
select pg_temp.ok(pg_temp.err_su($$insert into bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
  values ('parasail', current_date + 10, 'afternoon_1730', 'h1', 1, 0, 130000, 26000, 'Web Sin Horario', 'x@x.co', '+573', 'Hotel', 'pending_payment')$$) = 'turn_required'
  and (select count(*) from bookings where holder_name = 'Web Sin Horario') = 0, 'C5. sin horarios web definidos, una reserva web con varios horarios con cupo pide el turno (turn_required)');
-- Catálogo de PRUEBA: salida web → hora del inventario, como quedará cuando se definan los horarios web de Parasail (mañana 5:30 a. m.,
-- tarde 5:30 p. m.). Así el resto de pruebas cubre también el canal web. Se vuelve a cargar cada vez que la prueba reaplica la migración.
create or replace function pg_temp.web_slots() returns void language plpgsql as
$f$
begin
  execute $q$create or replace function public.inventory_slot_time(p_experience text, p_slot text, p_start_time text) returns text
    language sql immutable as
    $s$ select case when p_slot = 'manual' then p_start_time
                    when p_experience = 'parasail' then case p_slot when 'morning' then '05:30' when 'afternoon_1730' then '17:30' end end $s$$q$;
end $f$;
select pg_temp.web_slots();

-- ============================================================================================================
-- P1. Una reserva de la empresa descuenta disponibilidad (web con pago en curso, pagada y venta manual)
-- ============================================================================================================
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('dc000001-0000-0000-0000-000000000001', 'parasail', current_date + 10, 'afternoon_1730', 'h1', 2, 1, 390000, 78000, 'Ana Web', 'ana@x.co', '+57 3001234567', 'Hotel Sol', 'pending_payment');
\set w1 'dc000001-0000-0000-0000-000000000001'
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30', 'held') = '3' and pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30') = '17', 'P1. una reserva web con el pago en curso retiene 3 cupos (20 → 17)');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-INV-1' where id = :'w1';
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30', 'company') = '3' and pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30', 'held') = '0'
  and pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30') = '17', 'P1b. al pagarse pasa de retenida a reserva de la empresa (sigue en 17)');
select pg_temp.q(:'ase', $$select create_manual_sale('whatsapp', 'Mario', 'Manual', '3005550001', null, 'Parasail', current_date + 10, '17:30', null, null, 5, 650000, 0, 100000, 'transferencia')$$) as m1 \gset
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30', 'company') = '8' and pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30') = '12', 'P1c. la venta manual de 5 personas también descuenta: 8 de la empresa, quedan 12');
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '05:30') = '20', 'P1d. otros horarios del mismo día no se tocan');

-- ============================================================================================================
-- P2. Un reporte de proveedor también descuenta disponibilidad
-- ============================================================================================================
select pg_temp.q(:'oscar', $$select record_inventory_units('parasail', current_date + 10, '17:30', 5, 'Grupo de Riohacha')::text$$)::json as r1 \gset
select pg_temp.ok((:'r1'::json->>'available')::int = 7, 'P2. Oscar reporta 5 unidades: quedan 7');
select pg_temp.q(:'pedro', $$select record_inventory_units('parasail', current_date + 10, '17:30', 2)::text$$)::json as r2 \gset
select pg_temp.ok((:'r2'::json->>'available')::int = 5, 'P2b. Pedro reporta 2: quedan 5 (20 − 8 − 5 − 2 = 5)');
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30', 'providers') = '7', 'P2c. el administrador ve 7 unidades comprometidas por proveedores (el total)');
select pg_temp.ok(pg_temp.err(:'oscar', $$select record_inventory_units('parasail', current_date + 10, null, 1)$$) like '%turn_required%', 'P2d. con varios horarios hay que indicar el turno');
select pg_temp.ok(pg_temp.err(:'oscar', $$select record_inventory_units('parasail', current_date + 10, '05:00', 1)$$) like '%turn_not_available%', 'P2e. solo horarios del inventario');
select pg_temp.ok(pg_temp.err(:'oscar', $$select record_inventory_units('parasail', current_date - 1, '17:30', 1)$$) like '%invalid_date%', 'P2f. no se reportan fechas pasadas');
select pg_temp.ok(pg_temp.err(:'oscar', $$select record_inventory_units('parasail', current_date + 10, '17:30', 0)$$) like '%invalid_units%', 'P2g. la cantidad es de 1 en adelante');
-- Con un solo horario activo no se pide el turno: se retira un momento el de 5:30 a. m. y se vuelve a activar.
select pg_temp.q(:'adm', $$select admin_save_inventory_turn('parasail', '05:30', 20, false)::text$$);
select pg_temp.q(:'oscar', $$select record_inventory_units('parasail', current_date + 14, null, 2)::text$$)::json as r3 \gset
select pg_temp.ok(:'r3'::json->>'turn' = '17:30' and (:'r3'::json->>'available')::int = 18, 'P2h. un producto con un solo horario activo no pide el turno (17:30: 20 − 2 = 18)');
select pg_temp.q(:'adm', $$select admin_save_inventory_turn('parasail', '05:30', 20, true)::text$$);

-- ============================================================================================================
-- P3. Ambos movimientos actualizan la página web (y todos los canales muestran el mismo número)
-- ============================================================================================================
select pg_temp.ok((pg_temp.svc($$select public_availability('parasail', current_date + 10, current_date + 10)::text$$)::json -> (current_date + 10)::text ->> '17:30')::int = 5,
  'P3. la web recibe 5 cupos para el parasail de las 5:30 p. m.');
select pg_temp.ok(pg_temp.avail(:'ase', 'parasail', current_date + 10, '17:30') = '5', 'P3b. el panel de asesores muestra los mismos 5');
select pg_temp.ok(pg_temp.avail(:'oscar', 'parasail', current_date + 10, '17:30') = '5' and pg_temp.avail(:'pedro', 'parasail', current_date + 10, '17:30') = '5', 'P3c. el panel de disponibilidad (Oscar y Pedro) muestra los mismos 5');
select pg_temp.ok(pg_temp.err(:'oscar', $$select public_availability('parasail', current_date, current_date + 1)$$) like '%permission denied%'
  and pg_temp.err(:'ase', $$select public_availability('parasail', current_date, current_date + 1)$$) like '%permission denied%', 'P3d. la disponibilidad pública solo la consulta el servidor');
select pg_temp.ok(pg_temp.svc($$select public_availability('parasail', current_date + 10, current_date + 10)::text$$) not like '%company%'
  and pg_temp.svc($$select public_availability('parasail', current_date + 10, current_date + 10)::text$$) not like '%provider%', 'P3e. a la web solo le llegan números de cupos libres');

-- ============================================================================================================
-- P4. No existen sobreventas (en ningún canal) y nunca disponibilidad negativa
-- ============================================================================================================
select pg_temp.ok(pg_temp.err_su($$insert into bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
  values ('parasail', current_date + 10, 'afternoon_1730', 'h1', 6, 0, 780000, 156000, 'Exceso Web', 'x@x.co', '+573', 'Hotel', 'pending_payment')$$) = 'sold_out'
  and (select count(*) from bookings where holder_name = 'Exceso Web') = 0, 'P4. la web no puede vender 6 cupos si quedan 5');
-- El servidor de la web inserta con la llave de servicio: el control vive en la base, no se puede saltar.
select pg_temp.ok(pg_temp.svc($$select count(*) from bookings$$) is not null, 'P4a. (la llave de servicio puede leer reservas)');
do $$ begin
  begin
    perform set_config('request.jwt.claim.role', 'service_role', true);
    set local role service_role;
    insert into bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
    values ('parasail', current_date + 10, 'afternoon_1730', 'h1', 6, 0, 780000, 156000, 'Exceso Servicio', 'x@x.co', '+573', 'Hotel', 'pending_payment');
    raise exception 'no debió insertar';
  exception when others then
    if sqlerrm <> 'sold_out' then raise; end if;
  end;
  reset role;
end $$;
select pg_temp.ok(true, 'P4b. ni siquiera la llave de servicio (checkout) sobrevende: sold_out');
select pg_temp.ok(pg_temp.err(:'ase', $$select create_manual_sale('call', 'Exceso', 'Manual', '3005550002', null, 'Parasail', current_date + 10, '17:30', null, null, 6, 780000, 0, 0, null)$$) like '%sold_out%', 'P4c. la venta manual tampoco');
select pg_temp.ok(pg_temp.err(:'oscar', $$select record_inventory_units('parasail', current_date + 10, '17:30', 6)$$) like '%sold_out%', 'P4d. ni el reporte de un proveedor');
select pg_temp.ok(pg_temp.err(:'ase', $$select create_manual_sale('call', 'Sin', 'Hora', '3005550003', null, 'Parasail', current_date + 10, null, null, null, 1, 130000, 0, 0, null)$$) like '%turn_required%', 'P4e. una venta manual de parasail sin hora no puede saltarse el inventario');
select pg_temp.ok(pg_temp.err(:'ase', $$select create_manual_sale('call', 'Otra', 'Hora', '3005550004', null, 'Parasail', current_date + 10, '05:00', null, null, 1, 130000, 0, 0, null)$$) like '%turn_not_available%', 'P4f. ni con una hora que no es un horario del inventario');
-- Las 5 que quedan sí se venden; después nada más.
select pg_temp.q(:'pedro', $$select record_inventory_units('parasail', current_date + 10, '17:30', 4)::text$$) is not null as _ \gset
select pg_temp.q(:'ase', $$select create_manual_sale('whatsapp', 'Último', 'Cupo', '3005550005', null, 'Parasail', current_date + 10, '17:30', null, null, 1, 130000, 0, 0, null)$$) as m2 \gset
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30') = '0', 'P4g. se venden exactamente los 5 que quedaban: 0 disponibles');
select pg_temp.ok((pg_temp.svc($$select public_availability('parasail', current_date + 10, current_date + 10)::text$$)::json -> (current_date + 10)::text ->> '17:30')::int = 0, 'P4h. la web ve 0 y no deja reservar ese horario');
select pg_temp.ok(pg_temp.err_su($$insert into bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
  values ('parasail', current_date + 10, 'afternoon_1730', 'h1', 1, 0, 130000, 26000, 'Uno Más', 'x@x.co', '+573', 'Hotel', 'pending_payment')$$) = 'sold_out', 'P4i. agotado: ni 1 cupo más por la web');
-- Reprogramar o sumar personas hacia un cupo lleno tampoco.
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('dc000002-0000-0000-0000-000000000002', 'parasail', current_date + 11, 'afternoon_1730', 'h1', 2, 0, 260000, 52000, 'Beto Mover', 'b@x.co', '+573002', 'Hotel', 'pending_payment');
update bookings set status = 'paid', paid_at = now() where id = 'dc000002-0000-0000-0000-000000000002';
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_update_booking('dc000002-0000-0000-0000-000000000002', jsonb_build_object('date', current_date + 10), 'cliente pide otro día')$$) like '%sold_out%', 'P4j. no se reprograma una reserva hacia un horario agotado');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_update_booking('dc000002-0000-0000-0000-000000000002', '{"adults": 30, "total_cop": 3900000}'::jsonb, 'más personas')$$) like '%sold_out%', 'P4k. ni se suman personas por encima de la capacidad');
select pg_temp.q(:'adm', $$select admin_update_booking('dc000002-0000-0000-0000-000000000002', '{"adults": 3, "total_cop": 390000}'::jsonb, 'una persona más')::text$$);
select pg_temp.ok((select adults from bookings where id = 'dc000002-0000-0000-0000-000000000002') = 3, 'P4l. sumar personas con cupo libre sí se puede');
select pg_temp.q(:'adm', $$select admin_update_booking('dc000002-0000-0000-0000-000000000002', '{"adults": 2, "total_cop": 260000}'::jsonb, 'una persona menos')::text$$);
select pg_temp.ok((select adults from bookings where id = 'dc000002-0000-0000-0000-000000000002') = 2, 'P4m. bajar personas nunca se bloquea');
-- Cancelar libera el cupo.
select pg_temp.q(:'adm', format($$select admin_cancel_booking(%L, 'el cliente no viaja')::text$$, :'m2'));
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30') = '1', 'P4n. cancelar una reserva libera su cupo');
-- Un pago en curso retiene 45 minutos; pasado ese tiempo el cupo se libera aunque el vencimiento automático no haya corrido.
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('dc000003-0000-0000-0000-000000000003', 'parasail', current_date + 10, 'afternoon_1730', 'h1', 1, 0, 130000, 26000, 'Carla Tarde', 'c@x.co', '+573003', 'Hotel', 'pending_payment');
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30') = '0', 'P4o. el último cupo queda retenido mientras el cliente paga');
update bookings set created_at = now() - interval '50 minutes' where id = 'dc000003-0000-0000-0000-000000000003';
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30') = '1', 'P4p. a los 45 minutos sin pagar el cupo se libera');
select pg_temp.q(:'oscar', $$select record_inventory_units('parasail', current_date + 10, '17:30', 1)::text$$);
-- Si ese cliente paga tarde (el dinero ya entró), el pago NO se rechaza: queda la reserva y una advertencia de sobrecupo.
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-TARDE' where id = 'dc000003-0000-0000-0000-000000000003';
select pg_temp.ok((select booking_status from bookings where id = 'dc000003-0000-0000-0000-000000000003') = 'confirmed', 'P4q. un pago tardío nunca se pierde: la reserva queda confirmada');
select pg_temp.ok(exists (select 1 from integration_log where source = 'inventory' and booking_id = 'dc000003-0000-0000-0000-000000000003' and message like 'Sobrecupo%'), 'P4r. y queda la advertencia de sobrecupo para el administrador');
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30') = '0' and pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30', 'over') = '1', 'P4s. la disponibilidad nunca es negativa (0) y el sobrecupo se ve aparte');
-- Cerrar un día (capacidad 0) bloquea todas las ventas de ese día.
select pg_temp.ok(pg_temp.q(:'adm', $$select admin_set_inventory_override('parasail', current_date + 12, current_date + 12, null, 0, 'Mantenimiento de la lancha')::text$$) = '2', 'P4t. el administrador cierra el parasail un día (sus 2 horarios)');
select pg_temp.ok(pg_temp.err(:'ase', $$select create_manual_sale('whatsapp', 'Vela', 'Cerrada', '3005550006', null, 'Parasail', current_date + 12, '05:30', null, null, 1, 160000, 0, 0, null)$$) like '%sold_out%', 'P4u. ese día nadie vende parasail');
-- Con un solo horario activo, una venta manual con otra hora cuenta en ese horario: se retira un momento el de 5:30 p. m.
select pg_temp.q(:'adm', $$select admin_save_inventory_turn('parasail', '17:30', 20, false)::text$$);
select pg_temp.q(:'ase', $$select create_manual_sale('whatsapp', 'Vela', 'Abierta', '3005550007', null, 'Parasail', current_date + 13, '05:00', null, null, 2, 320000, 0, 0, null)$$) as v1 \gset
select pg_temp.ok((select inventory_turn(experience_id, slot_id, start_time) from bookings where id = :'v1') = '05:30', 'P4v. con una sola salida activa, la venta manual «5:00» cuenta en esa salida (5:30)');
select pg_temp.q(:'adm', $$select admin_save_inventory_turn('parasail', '17:30', 20, true)::text$$);
select pg_temp.ok(pg_temp.q(:'adm', $$select admin_set_inventory_override('parasail', current_date + 12, current_date + 12, null, null)::text$$) = '2', 'P4w. quitar la excepción devuelve la capacidad base');

-- ============================================================================================================
-- P5. El administrador NO consulta los detalles privados de los proveedores
-- ============================================================================================================
select pg_temp.ok(pg_temp.q(:'adm', 'select count(*) from inventory_movements') = '0', 'P5. el administrador no lee ningún movimiento de proveedores');
select pg_temp.ok(pg_temp.q(:'adm', 'select count(*) from my_inventory_movements') = '0', 'P5b. ni por la vista del historial');
select pg_temp.ok((select count(*) from audit_log where table_name = 'inventory_movements') = 0, 'P5c. la auditoría (que lee el administrador) no guarda el detalle de los movimientos');
select pg_temp.ok(pg_temp.q(:'adm', $$select availability_board(current_date + 10, current_date + 10, 'parasail')::text$$) not like '%"mine"%', 'P5d. el tablero del administrador trae el total de proveedores, nunca lo de cada uno');
select pg_temp.ok(pg_temp.q(:'adm', $$select (select u->>'last_update' from json_array_elements(admin_availability_users()) u where u->>'user_id' = '$$ || :'oscar' || $$')$$) is not null, 'P5e. el administrador sí ve cuándo actualizó Oscar por última vez');
select pg_temp.ok(pg_temp.q(:'adm', 'select admin_availability_users()::text') not like '%units%' and pg_temp.q(:'adm', 'select admin_availability_users()::text') not like '%Riohacha%', 'P5f. pero no qué ni cuánto vendió, ni sus notas');
select pg_temp.ok(pg_temp.err(:'adm', 'select record_inventory_units(''parasail'', current_date + 20, ''17:30'', 1)') like '%forbidden%', 'P5g. el administrador no registra unidades a nombre de proveedores');

-- ============================================================================================================
-- P6. Los proveedores no consultan los movimientos de otros proveedores
-- ============================================================================================================
select pg_temp.ok(pg_temp.q(:'pedro', 'select count(*) from inventory_movements') = '2' and pg_temp.q(:'pedro', 'select count(*) from inventory_movements where created_by <> auth.uid()') = '0', 'P6. Pedro solo ve sus 2 reportes');
select pg_temp.ok(pg_temp.q(:'oscar', 'select count(*) from my_inventory_movements') = '3', 'P6b. Oscar ve sus 3 reportes en su historial');
select pg_temp.ok(pg_temp.q(:'guia', 'select count(*) from inventory_movements') = '0', 'P6c. la guía (mismo producto) no ve los de nadie más');
select (select id from inventory_movements where created_by = :'oscar' and units = 5) as mo \gset
select pg_temp.ok(pg_temp.err(:'pedro', format($$select correct_inventory_movement(%L, 1, 'no es mío')$$, :'mo')) like '%not_found%', 'P6d. Pedro no puede corregir un reporte de Oscar');
select pg_temp.ok(pg_temp.q(:'pedro', $$select availability_board(current_date + 10, current_date + 10, 'parasail')::text$$) not like '%Riohacha%', 'P6e. en el tablero nadie ve las notas de otro');
select pg_temp.ok(pg_temp.avail(:'pedro', 'parasail', current_date + 10, '17:30', 'mine') = '6' and pg_temp.avail(:'pedro', 'parasail', current_date + 10, '17:30', 'others') = '6',
  'P6f. Pedro ve lo suyo (6) y el resto de canales externos solo como un total (6)');

-- Corregir errores con ajustes trazables (sin borrar el historial).
select pg_temp.q(:'oscar', format($$select correct_inventory_movement(%L, 3, 'Eran 3, no 5')::text$$, :'mo'))::json as c1 \gset
select pg_temp.ok((:'c1'::json->>'delta')::int = -2, 'P6g. Oscar corrige 5 → 3: se registra un ajuste de −2');
select pg_temp.ok(pg_temp.q(:'oscar', format($$select net_units from my_inventory_movements where id = %L$$, :'mo')) = '3' and pg_temp.q(:'oscar', 'select count(*) from my_inventory_movements') = '4', 'P6h. el reporte original queda (neto 3) y el ajuste se agrega al historial');
select pg_temp.ok(pg_temp.avail(:'adm', 'parasail', current_date + 10, '17:30') = '1', 'P6i. el ajuste devuelve 2 cupos al inventario (el sobrecupo de 1 se absorbe: queda 1)');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select correct_inventory_movement(%L, 3, 'igual')$$, :'mo')) like '%no_change%', 'P6j. corregir a la misma cantidad no hace nada');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select correct_inventory_movement(%L, 9, 'subir mucho')$$, :'mo')) like '%sold_out%', 'P6k. corregir hacia arriba también respeta el cupo');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select correct_inventory_movement(%L, 2, '')$$, :'mo')) like '%reason_required%', 'P6l. un ajuste exige motivo');
select pg_temp.ok(pg_temp.err_su(format($$update inventory_movements set units = 1 where id = %L$$, :'mo')) like '%inventory_movement_immutable%', 'P6m. nadie edita un movimiento, ni siquiera el dueño de la base');
select pg_temp.ok(pg_temp.err_su(format($$delete from inventory_movements where id = %L$$, :'mo')) like '%inventory_movement_immutable%', 'P6n. ni lo borra');
select pg_temp.ok(pg_temp.err(:'oscar', format($$delete from inventory_movements where id = %L$$, :'mo')) is not null and pg_temp.err(:'oscar', $$insert into inventory_movements (created_by, experience_id, activity_date, turn, units, kind) values (auth.uid(), 'parasail', current_date + 10, '17:30', -50, 'sale')$$) is not null,
  'P6o. un usuario no escribe la tabla directamente (solo con las funciones)');

-- Nombre del cliente en cada venta del proveedor: lo ve SOLO él (control de sus propias reservas).
select pg_temp.q(:'oscar', $$select record_inventory_units('parasail', current_date + 15, '05:30', 2, 'pagó en efectivo', '  María   Gómez ')::text$$)::json as rn \gset
select pg_temp.ok(pg_temp.q(:'oscar', format($$select customer_name from my_inventory_movements where id = %L$$, :'rn'::json->>'id')) = 'María Gómez', 'N1. el proveedor anota el nombre del cliente (sin espacios de más) y lo ve en su historial');
select pg_temp.ok(pg_temp.err(:'oscar', $$select record_inventory_units('parasail', current_date + 15, '05:30', 1, null, 'M')$$) like '%invalid_customer_name%', 'N2. el nombre debe tener al menos 2 letras');
select pg_temp.ok(pg_temp.q(:'oscar', $$select record_inventory_units('parasail', current_date + 15, '05:30', 1)::text$$) is not null, 'N3. el nombre es opcional (la llamada anterior, sin nombre, sigue funcionando)');
select pg_temp.ok(pg_temp.q(:'pedro', $$select count(*) from my_inventory_movements where customer_name is not null$$) = '0'
  and pg_temp.q(:'pedro', $$select count(*) from inventory_movements where customer_name = 'María Gómez'$$) = '0', 'N4. otro proveedor no ve los clientes de Oscar');
select pg_temp.ok(pg_temp.q(:'adm', $$select count(*) from inventory_movements where customer_name is not null$$) = '0'
  and (select count(*) from audit_log where new_values::text like '%María Gómez%' or old_values::text like '%María Gómez%') = 0
  and pg_temp.q(:'adm', $$select admin_availability_users()::text || availability_board(current_date + 15, current_date + 15, 'parasail')::text$$) not like '%María%',
  'N5. el administrador no ve los clientes de los proveedores (ni en la tabla, ni en la auditoría, ni en el tablero, ni en la lista de usuarios)');
select pg_temp.q(:'oscar', format($$select correct_inventory_movement(%L, 1, 'uno canceló')::text$$, :'rn'::json->>'id'));
select pg_temp.ok(pg_temp.q(:'oscar', format($$select customer_name || ' · ' || net_units from my_inventory_movements where id = %L$$, :'rn'::json->>'id')) = 'María Gómez · 1', 'N6. una corrección conserva el nombre del cliente de la venta');

-- ============================================================================================================
-- P7. Los proveedores consultan las reservas de la empresa (de sus productos)
-- ============================================================================================================
select pg_temp.ok(pg_temp.q(:'oscar', format($$select holder_name || '|' || holder_phone || '|' || payable_cop || '|' || paid_cop || '|' || balance_cop || '|' || booking_status || '|' || attendance_status || '|' || turn from availability_bookings where id = %L$$, :'w1'))
  = 'Ana Web|+57 3001234567|390000|78000|312000|confirmed|pending|17:30', 'P7. Oscar ve la reserva web: cliente, teléfono, valor, abono, saldo, estado, asistencia y horario');
select pg_temp.ok(pg_temp.q(:'oscar', format($$select paid_cop || '|' || balance_cop from availability_bookings where id = %L$$, :'m1')) = '0|650000', 'P7b. y la venta manual (abono del asesor aún sin verificar: abono 0, saldo 650.000)');
select pg_temp.ok(pg_temp.q(:'oscar', $$select count(*) from availability_bookings where booking_status = 'pending_confirmation'$$) = '0', 'P7c. no ve reservas sin pagar');
select pg_temp.ok(pg_temp.q(:'oscar', format($$select count(*) from availability_bookings where id = %L$$, :'m2')) = '0', 'P7d. ni canceladas');
select pg_temp.ok(pg_temp.q(:'oscar', format($$select lodging from availability_bookings where id = %L$$, :'w1')) = 'Hotel Sol', 'P7e. y el hotel de recogida que dejó el cliente en la web');
select pg_temp.ok(pg_temp.q(:'oscar', format($$select coalesce(lodging, 'vacío') from availability_bookings where id = %L$$, :'m1')) = 'vacío', 'P7f. una venta manual sin hotel sale vacía (no un texto en blanco)');

-- ============================================================================================================
-- P8. Actualizan la asistencia sin modificar pagos
-- ============================================================================================================
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('dc000004-0000-0000-0000-000000000004', 'parasail', current_date, 'afternoon_1730', 'h2', 2, 0, 420000, 84000, 'Diana Hoy', 'd@x.co', '+573004', 'Hotel', 'pending_payment');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-HOY' where id = 'dc000004-0000-0000-0000-000000000004';
\set hoy 'dc000004-0000-0000-0000-000000000004'
select (select count(*) || '|' || sum(amount_cop) || '|' || string_agg(status, ',' order by id) from payments where booking_id = :'hoy') as pays_before,
       (select total_cop || '|' || discount_cop || '|' || amount_due_cop || '|' || status || '|' || commission_status from bookings where id = :'hoy') as money_before \gset
select pg_temp.q(:'oscar', format($$select availability_set_attendance(%L, 'attended')::text$$, :'hoy'));
select pg_temp.ok((select attendance_status || '|' || booking_status from bookings where id = :'hoy') = 'attended|completed', 'P8. Oscar marca «asistió» (la reserva queda finalizada)');
select pg_temp.ok((select count(*) || '|' || sum(amount_cop) || '|' || string_agg(status, ',' order by id) from payments where booking_id = :'hoy') = :'pays_before'
  and (select total_cop || '|' || discount_cop || '|' || amount_due_cop || '|' || status || '|' || commission_status from bookings where id = :'hoy') = :'money_before', 'P8b. pagos, valor, abono, saldo y comisión no cambian');
select pg_temp.q(:'oscar', format($$select availability_set_attendance(%L, 'no_show')::text$$, :'hoy'));
select pg_temp.q(:'oscar', format($$select availability_set_attendance(%L, 'pending')::text$$, :'hoy'));
select pg_temp.ok((select attendance_status || '|' || booking_status from bookings where id = :'hoy') = 'pending|confirmed', 'P8c. puede corregirla (no asistió → pendiente) y la reserva vuelve a confirmada');
select pg_temp.ok(exists (select 1 from audit_log where table_name = 'bookings' and record_id = :'hoy' and actor_role = 'availability' and new_values ? 'attendance_status'), 'P8d. cada cambio de asistencia queda auditado con su rol');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select availability_set_attendance(%L, 'attended')$$, :'w1')) like '%activity_not_started%', 'P8e. no se marca la asistencia antes del día de la actividad');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select availability_set_attendance(%L, 'incident')$$, :'hoy')) like '%invalid_status%', 'P8f. solo pendiente / asistió / no asistió');
-- No pueden tocar nada comercial ni financiero.
select pg_temp.ok(pg_temp.err(:'oscar', format($$select report_manual_payment(%L, 1000, 'efectivo')$$, :'hoy')) like '%forbidden%', 'P8g. no registran pagos');
select pg_temp.ok(pg_temp.err(:'oscar', $$select create_manual_sale('whatsapp', 'No', 'Puede', '3005550009', null, 'Parasail', current_date + 20, '17:30', null, null, 1, 130000, 0, 0, null)$$) like '%forbidden%', 'P8h. no crean reservas ni clientes');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select admin_update_booking(%L, '{"total_cop": 1}'::jsonb, 'precio')$$, :'hoy')) like '%forbidden%', 'P8i. no cambian precios, abonos ni saldos');
select pg_temp.ok(pg_temp.err(:'oscar', format($$update bookings set total_cop = 1 where id = %L$$, :'hoy')) is not null and (select total_cop from bookings where id = :'hoy') = 420000, 'P8j. ni escribiendo la tabla directamente');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select set_attendance(%L, 'attended')$$, :'hoy')) like '%forbidden%', 'P8k. no usan las funciones del panel de asesores');
select pg_temp.ok(pg_temp.err(:'oscar', 'select ops_summary()') like '%forbidden%' and pg_temp.err(:'oscar', $$select admin_dashboard(current_date - 30, current_date, 'created')$$) like '%forbidden%', 'P8l. no consultan métricas, ingresos ni el resumen del asesor');
select pg_temp.ok(pg_temp.err(:'oscar', $$select provider_summary(current_date - 30, current_date)$$) like '%forbidden%', 'P8m. ni comisiones de proveedores');

-- ============================================================================================================
-- P9. Solo acceden a sus productos autorizados
-- ============================================================================================================
-- Con un solo producto (parasail), «producto ajeno» es: un usuario sin productos asignados y las ventas de otros planes ('otro').
select pg_temp.ok(pg_temp.q(:'sinp', 'select count(*) from availability_bookings') = '0' and pg_temp.q(:'guia', 'select count(*) from availability_bookings')::int > 0
  and pg_temp.q(:'guia', 'select string_agg(distinct experience_id, '','') from availability_bookings') = 'parasail', 'P9. sin productos asignados no ve ninguna reserva; la guía solo ve las de parasail');
select pg_temp.q(:'ase', $$select create_manual_sale('whatsapp', 'Otro', 'Plan', '3005550010', null, 'Tour Islas del Rosario', current_date + 10, '09:00', null, null, 2, 400000, 0, 0, null)$$) as otro1 \gset
select pg_temp.ok((select experience_id from bookings where id = :'otro1') = 'otro'
  and pg_temp.q(:'oscar', format($$select count(*) from availability_bookings where id = %L or experience_id <> 'parasail'$$, :'otro1')) = '0', 'P9b. Oscar no ve las ventas de otros planes');
select pg_temp.ok(pg_temp.err(:'sinp', $$select record_inventory_units('parasail', current_date + 10, '17:30', 1)$$) like '%product_not_authorized%', 'P9c. sin el producto no se reportan unidades de parasail');
select pg_temp.ok(pg_temp.err(:'sinp', format($$select availability_set_attendance(%L, 'attended')$$, :'hoy')) like '%not_found%'
  and pg_temp.err(:'guia', format($$select availability_set_attendance(%L, 'attended')$$, :'otro1')) like '%not_found%', 'P9d. ni se marca asistencia de un producto ajeno');
select pg_temp.ok(pg_temp.q(:'sinp', $$select availability_board(current_date + 10, current_date + 10)->>'products'$$) = '[]'
  and pg_temp.q(:'sinp', $$select json_array_length(availability_board(current_date + 10, current_date + 10)->'slots')$$) = '0', 'P9e. su tablero de disponibilidad no trae ningún horario');
select pg_temp.ok(pg_temp.q(:'sinp', $$select json_array_length(availability_board(current_date + 10, current_date + 10, 'parasail')->'slots')$$) = '0', 'P9f. pedir un producto no autorizado devuelve vacío');
select pg_temp.ok(pg_temp.q(:'sinp', 'select availability_profile()->>''products''') = '[]' and pg_temp.q(:'guia', 'select availability_profile()->>''products''') like '%parasail%', 'P9g. su perfil no muestra productos (el de la guía, parasail y sus horarios)');
-- Quitarle el producto le quita el acceso de inmediato (y devolvérselo se lo devuelve).
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array[]::text[])::text$$, :'oscar'));
select pg_temp.ok(pg_temp.err(:'oscar', format($$select availability_set_attendance(%L, 'attended')$$, :'hoy')) like '%not_found%'
  and pg_temp.err(:'oscar', $$select record_inventory_units('parasail', current_date + 10, '17:30', 1)$$) like '%product_not_authorized%', 'P9h. al quitarle parasail a Oscar deja de verlo y de reportarlo');
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'oscar'));
select pg_temp.ok(pg_temp.q(:'oscar', 'select app_products()::text') = '{parasail}', 'P9h2. al devolvérselo vuelve a tener acceso');
-- Un usuario desactivado no ve nada.
update staff set active = false where user_id = :'baja';
select pg_temp.ok(pg_temp.q(:'baja', 'select count(*) from availability_bookings') = '0' and pg_temp.err(:'baja', 'select availability_profile()') like '%forbidden%', 'P9i. un usuario desactivado no ve nada');
-- Cambiarle el rol borra sus productos.
select pg_temp.q(:'adm', format($$select admin_update_staff(%L, 'advisor', 'Usuario de baja', null, false)::text$$, :'baja'));
select pg_temp.ok((select count(*) from staff_products where user_id = :'baja') = 0, 'P9j. si deja de ser de disponibilidad pierde los productos asignados');

-- Barrido de fugas: en TODO el esquema, ¿qué ve un usuario de disponibilidad?
-- (20261224000000) Un usuario sin nivel guardado es GUÍA: ve también las ventas de los demás vendedores de su producto (availability_partner_sales).
select pg_temp.ok(pg_temp.visible_relations(:'pedro') <@ array['availability_bookings', 'availability_partner_sales', 'my_inventory_movements', 'inventory_movements', 'staff', 'staff_products'],
  'P9k. un usuario de disponibilidad solo ve sus reservas autorizadas, sus movimientos y su propio usuario (ninguna otra tabla o vista del sistema): ' || array_to_string(pg_temp.visible_relations(:'pedro'), ', '));
select pg_temp.ok(not (pg_temp.visible_relations(:'sinp') && array['availability_bookings', 'inventory_movements', 'my_inventory_movements', 'staff_products', 'inventory_turns', 'whatsapp_recipient_products']),
  'P9l. un usuario de disponibilidad sin productos no ve nada del inventario');
select pg_temp.ok(not (pg_temp.visible_relations(:'ase') && array['availability_bookings', 'inventory_movements', 'my_inventory_movements', 'inventory_turns', 'inventory_overrides', 'whatsapp_recipient_products']),
  'P9m. un asesor tampoco lee las tablas: solo el tablero (totales)');
select pg_temp.ok(pg_temp.q(:'provu', 'select count(*) from availability_bookings') = '0' and pg_temp.err(:'provu', $$select availability_board(current_date, current_date)$$) like '%forbidden%', 'P9n. el rol Proveedor (empresa) no entra al control de disponibilidad');

-- ============================================================================================================
-- P10. Matriz de avisos de WhatsApp por persona y producto (el envío se prueba en api/recipients.test.ts)
-- ============================================================================================================
insert into whatsapp_recipients (id, name, phone) values
  ('dd000001-0000-0000-0000-000000000001', 'Oscar', '+573001112201'),
  ('dd000002-0000-0000-0000-000000000002', 'Guía', '+573001112202'),
  ('dd000003-0000-0000-0000-000000000003', 'Asesor 1', '+573001112203');
select pg_temp.ok((select count(*) from whatsapp_recipient_products) = 0, 'P10. sin configurar, nadie tiene filas: todos reciben todo (como hasta hoy)');
select pg_temp.q(:'adm', $$select admin_set_recipient_product('dd000001-0000-0000-0000-000000000001', 'parasail', false)::text$$);
select pg_temp.q(:'adm', $$select admin_set_recipient_product('dd000002-0000-0000-0000-000000000002', 'parasail', false)::text$$);
select pg_temp.q(:'adm', $$select admin_set_recipient_product('dd000002-0000-0000-0000-000000000002', 'otro', false)::text$$);
select pg_temp.ok((select string_agg(r.name || ':' || p.experience_id || '=' || p.enabled, ' ' order by r.name, p.experience_id) from whatsapp_recipient_products p join whatsapp_recipients r on r.id = p.recipient_id)
  = 'Guía:otro=false Guía:parasail=false Oscar:parasail=false', 'P10b. cada combinación persona/producto se guarda por separado');
select pg_temp.q(:'adm', $$select admin_set_recipient_product('dd000001-0000-0000-0000-000000000001', 'parasail', true)::text$$);
select pg_temp.ok((select enabled from whatsapp_recipient_products where recipient_id = 'dd000001-0000-0000-0000-000000000001' and experience_id = 'parasail')
  and (select count(*) from whatsapp_recipient_products where recipient_id = 'dd000002-0000-0000-0000-000000000002' and not enabled) = 2, 'P10c. encender uno de Oscar no cambia a la Guía');
select pg_temp.ok(pg_temp.err(:'ase', $$select admin_set_recipient_product('dd000001-0000-0000-0000-000000000001', 'parasail', false)$$) like '%forbidden%'
  and pg_temp.err(:'oscar', $$select admin_set_recipient_product('dd000001-0000-0000-0000-000000000001', 'parasail', false)$$) like '%forbidden%', 'P10d. solo el administrador cambia la matriz');
select pg_temp.ok(pg_temp.q(:'ase', 'select count(*) from whatsapp_recipient_products') = '0' and pg_temp.q(:'adm', 'select count(*) from whatsapp_recipient_products') = '3', 'P10e. y solo él la lee');
select pg_temp.ok((select count(*) from audit_log where table_name = 'whatsapp_recipient_products') >= 4, 'P10f. cada cambio queda en la auditoría');
delete from whatsapp_recipients where id = 'dd000003-0000-0000-0000-000000000003';
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_set_recipient_product('dd000003-0000-0000-0000-000000000003', 'parasail', false)$$) like '%not_found%', 'P10g. no se configura un número que no existe');

-- ---------- Tablero: avisos de reservas sin horario ----------
select pg_temp.ok(pg_temp.q(:'adm', $$select json_array_length(availability_board(current_date + 10, current_date + 10, 'parasail')->'unassigned')$$) = '0', 'T1. sin reservas sin horario no hay aviso');
select pg_temp.ok(pg_temp.err(:'adm', $$select availability_board(current_date, current_date + 90)$$) like '%invalid_range%', 'T2. el tablero pide como máximo 62 días');
select pg_temp.ok(pg_temp.err(:'baja', $$select availability_board(current_date, current_date)$$) like '%forbidden%', 'T3. un usuario desactivado no ve el tablero');

-- ---------- Cierre de cada salida: 30 minutos después de su hora (la de 5:30 a. m. cierra a las 6:00 a. m.) ----------
select pg_temp.ok(inventory_turn_closes_at('2026-11-10', '05:30') = '2026-11-10 06:00:00-05'::timestamptz
  and inventory_turn_closes_at('2026-11-10', '17:30') = '2026-11-10 18:00:00-05'::timestamptz, 'K1. la salida de 5:30 a. m. cierra a las 6:00 a. m. y la de 5:30 p. m. a las 6:00 p. m. (hora de Colombia)');
select pg_temp.ok(pg_temp.err_su(format($$insert into inventory_movements (created_by, experience_id, activity_date, turn, units, kind) values (%L, 'parasail', current_date - 1, '17:30', 1, 'sale')$$, :'oscar')) like '%turn_closed%',
  'K2. una venta de una salida que ya pasó se rechaza en la base, aunque no venga del panel');
select pg_temp.ok(pg_temp.err_su(format($$insert into inventory_movements (created_by, experience_id, activity_date, turn, units, kind) values (%L, 'parasail', current_date + 30, '05:30', 1, 'sale')$$, :'oscar')) is null,
  'K3. una venta de una salida futura sí entra');
-- Hoy a las 5:30 a. m.: cerrada si ya son las 6:00 a. m. o más (depende de la hora a la que corre la prueba).
select pg_temp.ok(case when now() >= inventory_turn_closes_at(current_date, '05:30')
                       then pg_temp.err(:'oscar', $$select record_inventory_units('parasail', current_date, '05:30', 1, null, 'Cliente tarde')$$) like '%turn_closed%'
                       else true end, 'K4. el proveedor no registra la salida de las 5:30 a. m. de hoy después de las 6:00 a. m.');
select pg_temp.ok(pg_temp.err(:'oscar', $$select record_inventory_units('parasail', current_date + 30, '05:30', 1, null, 'Cliente futuro')$$) is null, 'K5. la misma salida otro día sí se registra');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select correct_inventory_movement(%L, 0, 'error de digitación')$$, (select id from inventory_movements where customer_name = 'Cliente futuro'))) is null,
  'K6. corregir (un ajuste) sigue permitido');
\i migrations/20261208000000_availability_control.sql
\i migrations/20261215000000_availability_customer_name.sql
select pg_temp.web_slots();
select pg_temp.ok(pg_temp.err_su(format($$insert into inventory_movements (created_by, experience_id, activity_date, turn, units, kind) values (%L, 'parasail', current_date - 1, '17:30', 1, 'sale')$$, :'oscar')) like '%turn_closed%',
  'K7. volver a aplicar las migraciones anteriores no quita el cierre');

-- ---------- Hotel y contacto del cliente en las ventas del proveedor (solo él los ve) ----------
select (select id from inventory_movements where customer_name = 'Cliente futuro' and kind = 'sale') as sale_id \gset
select pg_temp.ok(pg_temp.err(:'oscar', format($$select set_sale_contact(%L, '  Hotel   Tower ', '+57 300 123 4567')$$, :'sale_id')) is null
  and pg_temp.q(:'oscar', format($$select lodging || '|' || contact from inventory_sale_contacts where movement_id = %L$$, :'sale_id')) = 'Hotel Tower|+57 300 123 4567',
  'HC1. el proveedor guarda el hotel y el WhatsApp de su venta (espacios de más se limpian)');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select set_sale_contact(%L, null, '@laura.melo')$$, :'sale_id')) is null
  and pg_temp.q(:'oscar', format($$select coalesce(lodging, '-') || '|' || contact from inventory_sale_contacts where movement_id = %L$$, :'sale_id')) = '-|@laura.melo',
  'HC2. se puede cambiar después (por ejemplo, un usuario en vez del número)');
select pg_temp.ok(pg_temp.err(:'pedro', format($$select set_sale_contact(%L, 'Otro hotel', null)$$, :'sale_id')) like '%not_found%'
  and pg_temp.q(:'pedro', 'select count(*) from inventory_sale_contacts') = '0', 'HC3. otro proveedor ni lo cambia ni lo ve');
select pg_temp.ok(pg_temp.q(:'adm', 'select count(*) from inventory_sale_contacts') = '0'
  and pg_temp.err(:'adm', format($$select set_sale_contact(%L, 'X hotel', null)$$, :'sale_id')) like '%forbidden%', 'HC4. el administrador tampoco lo ve ni lo cambia');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select set_sale_contact(%L, 'H', null)$$, :'sale_id')) like '%invalid_lodging%'
  and pg_temp.err(:'oscar', format($$select set_sale_contact(%L, null, '12')$$, :'sale_id')) like '%invalid_contact%', 'HC5. hotel de 2 letras o más y contacto de 3 o más');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select set_sale_contact(%L, ' ', '')$$, :'sale_id')) is null
  and pg_temp.q(:'oscar', 'select count(*) from inventory_sale_contacts') = '0', 'HC6. vacíos los dos, se quitan');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select set_sale_contact(%L, 'Hotel Tower', null)$$, (select id from inventory_movements where kind = 'adjustment' limit 1))) like '%not_found%',
  'HC7. solo en ventas, no en ajustes');

-- Lista de hoteles: los de las reservas de la empresa (más usados primero) + los del propio proveedor; solo nombres.
select pg_temp.q(:'oscar', format($$select set_sale_contact(%L, 'Hotel Solo De Oscar', null)$$, :'sale_id')) is not null as _ \gset
update bookings set lodging = 'Hotel Tower' where id = (select id from bookings order by created_at limit 1);
select pg_temp.ok(pg_temp.q(:'oscar', $$select availability_hotel_names()::text$$)::jsonb ? 'Hotel Tower'
  and pg_temp.q(:'oscar', $$select availability_hotel_names()::text$$)::jsonb ? 'Hotel Solo De Oscar', 'HC8. el proveedor ve la lista de hoteles: los de las reservas y los suyos');
select pg_temp.ok(not (pg_temp.q(:'pedro', $$select availability_hotel_names()::text$$)::jsonb ? 'Hotel Solo De Oscar'), 'HC9. los hoteles que anotó un proveedor no le salen a otro');
select pg_temp.ok(pg_temp.err(:'ase', $$select availability_hotel_names()$$) like '%forbidden%', 'HC10. es solo para el panel de disponibilidad');
-- El buscador incluye el CATÁLOGO completo de alojamientos (20261221000000) y no repite un hotel escrito distinto.
-- El catálogo de Cartagena empieza vacío: el equipo agrega un hotel.
select pg_temp.q(:'adm', $$select add_lodging('Hotel Almirante Cartagena', 'hotel', 'Bocagrande')::text$$) is not null as _ \gset
select pg_temp.ok(jsonb_array_length(pg_temp.q(:'oscar', $$select availability_hotel_names()::text$$)::jsonb) >= (select count(*) from lodgings where active),
  'HC11. el buscador trae todo el catálogo de alojamientos (no solo los de las reservas)');
select pg_temp.ok(pg_temp.q(:'oscar', $$select availability_hotel_names()::text$$)::jsonb ? 'Hotel Almirante Cartagena', 'HC11b. por ejemplo, el Hotel Almirante Cartagena (aunque ninguna reserva lo use)');
update bookings set lodging = 'hotel almirante  cartagéna' where id = (select id from bookings order by created_at offset 1 limit 1);
select pg_temp.ok((select count(*) from jsonb_array_elements_text(pg_temp.q(:'oscar', $$select availability_hotel_names()::text$$)::jsonb) e where lodging_key(e) = 'almirante cartagena') = 1
  and pg_temp.q(:'oscar', $$select availability_hotel_names()->>0$$) is not null
  and not (pg_temp.q(:'oscar', $$select availability_hotel_names()::text$$)::jsonb ? 'hotel almirante cartagéna'),
  'HC12. un hotel escrito distinto en una reserva sale una sola vez, con el nombre del catálogo');
select pg_temp.ok(not (pg_temp.q(:'pedro', $$select availability_hotel_names()::text$$)::jsonb ? 'Hotel Solo De Oscar'), 'HC12b. sigue sin mostrarle a otro proveedor los hoteles que anotó uno');

-- ---------- Pagos de saldo que registra el proveedor: quedan por verificar hasta que el administrador los apruebe ----------
\set pb 'dc000009-0000-0000-0000-000000000009'
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values (:'pb', 'parasail', current_date + 12, 'afternoon_1730', 'h2', 2, 0, 300000, 60000, 'Saldo Pendiente', 'sp@x.co', '+573009', 'Hotel', 'pending_payment');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-SALDO', provider_id = :'provid' where id = :'pb';
select public.net_paid(:'pb') as paid0 \gset
select pg_temp.q(:'oscar', format($$select availability_report_payment(%L, 100000, 'efectivo', 'provider', null, 'Pagó en el muelle')::text$$, :'pb')) as pay1 \gset
select pg_temp.ok((select status || '|' || amount_cop || '|' || received_by || '|' || (reported_by = :'oscar') from payments where id = :'pay1') = 'pending_verification|100000|provider|true',
  'PP1. el proveedor registra el pago del saldo y a quién se le pagó: queda por verificar, a su nombre');
select pg_temp.ok(public.net_paid(:'pb') = :paid0, 'PP2. no cuenta como recaudo hasta que el administrador lo apruebe');
select pg_temp.ok((pg_temp.q(:'oscar', format($$select availability_pending_payments(array[%L]::uuid[])::text$$, :'pb'))::jsonb -> 0 ->> 'amount') = '100000'
  and (pg_temp.q(:'oscar', format($$select availability_pending_payments(array[%L]::uuid[])::text$$, :'pb'))::jsonb -> 0 ->> 'mine') = 'true', 'PP3. el panel ve el pago por verificar (para no registrarlo dos veces)');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select availability_report_payment(%L, 150000, 'efectivo', 'provider')$$, :'pb')) like '%amount_exceeds_balance%',
  'PP4. no pasa del saldo, contando lo que ya está por verificar');
select pg_temp.ok(pg_temp.err(:'sinp', format($$select availability_report_payment(%L, 1000, 'efectivo', 'us')$$, :'pb')) like '%not_found%'
  and pg_temp.q(:'sinp', format($$select availability_pending_payments(array[%L]::uuid[])::text$$, :'pb')) = '[]', 'PP5. un usuario sin ese producto ni lo registra ni lo ve');
select pg_temp.ok(pg_temp.err(:'oscar', format($$select availability_report_payment(%L, 1000, 'bitcoin', 'us')$$, :'pb')) like '%invalid_method%'
  and pg_temp.err(:'oscar', format($$select availability_report_payment(%L, 1000, 'efectivo', 'vecino')$$, :'pb')) like '%invalid_received_by%', 'PP6. medio y quién lo recibió, de la lista');
select pg_temp.ok(pg_temp.err(:'ase', format($$select availability_report_payment(%L, 1000, 'efectivo', 'us')$$, :'pb')) like '%forbidden%', 'PP7. es solo del panel de disponibilidad (el asesor usa el suyo)');
select pg_temp.q(:'adm', format($$select verify_payment(%L, true, 'Revisado')::text$$, :'pay1'));
select pg_temp.ok(public.net_paid(:'pb') = :paid0 + 100000 and pg_temp.q(:'oscar', format($$select availability_pending_payments(array[%L]::uuid[])::text$$, :'pb')) = '[]',
  'PP8. el administrador lo aprueba: ya cuenta como pagado y deja de estar pendiente');

-- ---------- Idempotencia: aplicar otra vez la migración no borra ni duplica nada ----------
select (select count(*) from inventory_movements) as mv_n, (select count(*) from inventory_turns) as turns_n, (select count(*) from staff_products) as sp_n \gset
\i migrations/20261208000000_availability_control.sql
select pg_temp.ok((select count(*) from inventory_movements) = :mv_n and (select count(*) from inventory_turns) = :turns_n and (select count(*) from staff_products) = :sp_n
  and (select capacity from inventory_turns where experience_id = 'parasail' and turn = '17:30') = 20, 'I1. volver a aplicar la migración conserva capacidades, productos y movimientos');

\echo '=== PRUEBAS DE CONTROL DE DISPONIBILIDAD: TODAS PASARON ==='
