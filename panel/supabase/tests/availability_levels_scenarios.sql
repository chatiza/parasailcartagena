-- Pruebas de los 3 NIVELES de disponibilidad (vendedor, guía, admin del operador) y del administrador que ve todo. Ejecutar con supabase/tests/run.sh.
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


\set adm 'ab000000-0000-0000-0000-000000000001'
\set ase 'ab000000-0000-0000-0000-000000000002'
\set op  'ab000000-0000-0000-0000-000000000003'
\set gu  'ab000000-0000-0000-0000-000000000004'
\set v1  'ab000000-0000-0000-0000-000000000005'
\set v2  'ab000000-0000-0000-0000-000000000006'
\set sinp 'ab000000-0000-0000-0000-000000000007'
insert into auth.users (id, email) values (:'adm', 'lv-adm@x.co'), (:'ase', 'lv-ase@x.co'), (:'op', 'sara@x.co'), (:'gu', 'guia@x.co'), (:'v1', 'v1@x.co'), (:'v2', 'v2@x.co'), (:'sinp', 'sinp@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin'), (:'ase', 'advisor', 'Asesor');
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'availability', 'Sara Marine', null)::text$$, :'op'));
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'availability', 'Guía Parasail', null)::text$$, :'gu'));
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'availability', 'Vendedor Uno', null)::text$$, :'v1'));
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'availability', 'Vendedor Dos', null)::text$$, :'v2'));
-- Un solo producto (parasail): todos lo tienen. Para probar que cada quien actúa solo sobre SUS productos hay un admin de operador
-- sin productos asignados (el administrador aún no le ha dado ninguno).
select pg_temp.q(:'adm', format($$select admin_create_staff(%L, 'availability', 'Operador Sin Productos', null)::text$$, :'sinp'));
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'op'));
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'gu'));
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'v1'));
select pg_temp.q(:'adm', format($$select admin_set_staff_products(%L, array['parasail'])::text$$, :'v2'));

-- ---------- Niveles ----------
select pg_temp.ok(pg_temp.q(:'gu', $$select availability_profile()->>'level'$$) = 'guide', 'L1. sin nivel guardado es guía (lo de siempre: los usuarios existentes no cambian)');
select pg_temp.ok(pg_temp.err(:'ase', format($$select admin_set_staff_level(%L, 'operator')$$, :'op')) like '%forbidden%', 'L2. solo el administrador cambia el nivel');
select pg_temp.ok(pg_temp.err(:'op', format($$select admin_set_staff_level(%L, 'operator')$$, :'op')) like '%forbidden%', 'L2b. ni el propio usuario');
select pg_temp.q(:'adm', format($$select admin_set_staff_level(%L, 'operator')::text$$, :'op'));
select pg_temp.q(:'adm', format($$select admin_set_staff_level(%L, 'seller')::text$$, :'v1'));
select pg_temp.q(:'adm', format($$select admin_set_staff_level(%L, 'seller')::text$$, :'v2'));
select pg_temp.q(:'adm', format($$select admin_set_staff_level(%L, 'operator')::text$$, :'sinp'));
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_set_staff_level(%L, 'jefe')$$, :'v1')) like '%invalid_data%', 'L3. solo niveles válidos');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_set_staff_level(%L, 'seller')$$, :'ase')) like '%not_found%', 'L3b. solo a usuarios de disponibilidad');
select pg_temp.ok((pg_temp.q(:'adm', 'select admin_availability_users()::text')::json -> 0 ->> 'level') is not null, 'L4. la lista del administrador trae el nivel');

-- ---------- Datos: reservas de Parasail Cartagena y ventas de los vendedores ----------
-- Dos salidas de parasail: 5:30 p. m. (20 cupos) y 5:30 a. m. (sin control de cupo por ahora).
select pg_temp.q(:'adm', $$select admin_save_inventory_turn('parasail', '17:30', 20, true)::text$$);
select pg_temp.q(:'adm', $$select admin_save_inventory_turn('parasail', '05:30', null, true)::text$$);
select pg_temp.q(:'ase', $$select create_manual_sale('whatsapp', 'Ana', 'Cliente', '3005550001', null, 'Parasail', current_date, '17:30', null, 'Hotel Sol', 2, 260000, 0, 50000, 'transferencia')$$) as bk \gset
select pg_temp.q(:'ase', $$select create_manual_sale('whatsapp', 'Vela', 'Cliente', '3005550002', null, 'Parasail', current_date + 1, '05:30', null, 'Hotel Mar', 2, 320000, 0, 0, null)$$) as bkv \gset
select pg_temp.q(:'v1', $$select record_inventory_units('parasail', current_date + 1, '17:30', 2, null, 'Cliente De Uno')->>'id'$$) as s1 \gset
select pg_temp.q(:'v1', format($$select set_sale_contact(%L, 'Posada Uno', '+57 3001112233')::text$$, :'s1'));
select pg_temp.q(:'v2', $$select record_inventory_units('parasail', current_date + 1, '17:30', 3, null, 'Cliente De Dos')->>'id'$$) as s2 \gset
select pg_temp.q(:'op', $$select record_inventory_units('parasail', current_date + 1, '05:30', 2, null, 'Cliente Marine')->>'id'$$) as s3 \gset

-- ---------- VENDEDOR: solo su información ----------
select pg_temp.ok(pg_temp.q(:'v1', 'select count(*)::text from my_inventory_movements') = '1', 'L5. el vendedor ve su venta en su historial');
select pg_temp.ok(pg_temp.q(:'v1', 'select count(*)::text from availability_bookings') = '0', 'L6. el vendedor NO ve las reservas de Parasail Cartagena');
select pg_temp.ok(pg_temp.q(:'v1', 'select count(*)::text from availability_partner_sales') = '0', 'L6b. ni las ventas de otros vendedores');
select pg_temp.ok(pg_temp.err(:'v1', format($$select availability_set_attendance(%L, 'attended')$$, :'bk')) like '%forbidden%', 'L6c. no marca asistencia');
select pg_temp.ok(pg_temp.err(:'v1', format($$select availability_report_payment(%L, 10000, 'efectivo', 'us')$$, :'bk')) like '%forbidden%', 'L6d. ni registra pagos');
select pg_temp.ok(pg_temp.err(:'v1', $$select admin_save_inventory_turn('parasail', '17:30', 5, true)$$) like '%forbidden%', 'L6e. ni cambia los cupos');
select pg_temp.ok(pg_temp.q(:'v1', $$select s->>'available' from json_array_elements(availability_board(current_date + 1, current_date + 1, 'parasail')->'slots') s where s->>'turn' = '17:30'$$) = '15', 'L6f. sí ve los cupos libres de mañana (20 − 2 suyos − 3 de otro vendedor = 15)');
select pg_temp.ok(pg_temp.visible_relations(:'v1') <@ array['my_inventory_movements', 'inventory_movements', 'inventory_sale_contacts', 'staff', 'staff_products'],
  'L6g. el vendedor no ve ninguna otra tabla o vista: ' || array_to_string(pg_temp.visible_relations(:'v1'), ', '));

-- ---------- GUÍA: todas las reservas de su producto, con dinero, y las ventas de todos ----------
select pg_temp.ok(pg_temp.q(:'gu', format($$select holder_name || '|' || balance_cop from availability_bookings where id = %L$$, :'bk')) = 'Ana Cliente|260000', 'L7. el guía ve la reserva de Parasail Cartagena con su saldo (para cobrar)');
select pg_temp.ok(pg_temp.q(:'gu', 'select string_agg(customer_name || ' || quote_literal(':') || ' || seller || ' || quote_literal(':') || ' || units, ' || quote_literal(', ') || ' order by customer_name) from availability_partner_sales') = 'Cliente De Dos:Vendedor Dos:3, Cliente De Uno:Vendedor Uno:2, Cliente Marine:Sara Marine:2',
  'L8. el guía ve las ventas de TODOS los vendedores de parasail (también las del operador), con el cliente y quién vendió');
select pg_temp.ok(pg_temp.q(:'gu', format('select lodging || %L || contact from availability_partner_sales where id = %L', '|', :'s1')) = 'Posada Uno|+57 3001112233', 'L8b. con el hotel y el contacto');
select pg_temp.ok(pg_temp.q(:'sinp', 'select count(*)::text from availability_partner_sales') = '0' and pg_temp.q(:'sinp', 'select count(*)::text from availability_bookings') = '0',
  'L8c. quien no tiene el producto no ve sus ventas ni sus reservas');
select pg_temp.ok(pg_temp.err(:'gu', format($$select availability_set_attendance(%L, 'attended')$$, :'bk')) is null, 'L9. el guía marca asistencia');
select pg_temp.ok(pg_temp.err(:'gu', format($$select availability_report_payment(%L, 10000, 'efectivo', 'us')$$, :'bk')) is null, 'L9b. y registra el pago del saldo');
select pg_temp.ok(pg_temp.err(:'gu', $$select admin_save_inventory_turn('parasail', '17:30', 5, true)$$) like '%forbidden%', 'L9c. el guía NO cambia los cupos');

-- ---------- ADMIN DEL OPERADOR: todo lo del guía + capacidad y bloqueos de SUS productos ----------
select pg_temp.ok(pg_temp.q(:'op', format('select count(*)::text from availability_bookings where id = %L', :'bkv')) = '1', 'L10. el operador ve las reservas de Parasail Cartagena de parasail (web y manuales)');
select pg_temp.ok(pg_temp.q(:'op', 'select count(*)::text from availability_partner_sales') = '3', 'L10b. y todas las ventas de parasail');
select pg_temp.q(:'op', $$select admin_save_inventory_turn('parasail', '05:30', 12, true)::text$$);
select pg_temp.ok((select capacity from inventory_turns where experience_id = 'parasail' and turn = '05:30') = 12, 'L11. el operador cambia la capacidad de su producto');
select pg_temp.ok(pg_temp.q(:'op', $$select admin_set_inventory_override('parasail', current_date + 3, current_date + 4, null, 0, 'mal tiempo')::text$$)::int >= 2, 'L11b. y bloquea días (capacidad 0)');
select pg_temp.ok((select count(*) from audit_log where table_name in ('inventory_turns', 'inventory_overrides') and actor_id = :'op') >= 2, 'L11c. los cambios del operador quedan en la auditoría a su nombre');
select pg_temp.ok(pg_temp.err(:'sinp', $$select admin_save_inventory_turn('parasail', '17:30', 5, true)$$) like '%forbidden%', 'L12. un admin de operador no cambia la capacidad de un producto que no es suyo');
select pg_temp.ok(pg_temp.err(:'sinp', $$select admin_set_inventory_override('parasail', current_date, current_date, null, 0, 'x')$$) like '%forbidden%', 'L12b. ni bloquea sus días');
select pg_temp.ok(pg_temp.q(:'op', $$select string_agg(distinct t->>'experience_id', ',') from json_array_elements(admin_inventory_config()->'turns') t$$) = 'parasail'
  and pg_temp.q(:'sinp', $$select json_array_length(admin_inventory_config()->'turns')::text$$) = '0', 'L12c. su configuración muestra solo sus productos');
select pg_temp.ok(pg_temp.err(:'gu', 'select admin_inventory_config()') like '%forbidden%', 'L12d. el guía no ve la configuración');

-- ---------- ADMINISTRADOR: ve TODO ----------
select pg_temp.ok(pg_temp.q(:'adm', 'select count(*)::text from availability_partner_sales') = '3', 'L13. el administrador ve todas las ventas de los aliados (de todos los productos)');
select pg_temp.ok(pg_temp.q(:'adm', format('select customer_name || %L || seller from availability_partner_sales where id = %L', '|', :'s1')) = 'Cliente De Uno|Vendedor Uno', 'L13b. con el cliente y quién vendió');
select pg_temp.ok(pg_temp.q(:'ase', 'select count(*)::text from availability_partner_sales') = '0', 'L13c. un asesor no');
select pg_temp.ok(pg_temp.err(:'adm', 'select count(*) from inventory_movements') is null and pg_temp.q(:'adm', 'select count(*)::text from inventory_movements') = '0', 'L13d. (la tabla sigue sin leerse directo: solo por la vista)');
-- ---------- ¿SALIÓ O NO SE PRESENTÓ? en las ventas de los aliados ----------
-- Ventas de HOY (sin pasar por el registro normal: a esta hora la salida puede estar cerrada y no dejaría venderla).
set session_replication_role = replica;
insert into inventory_movements (id, created_by, experience_id, activity_date, turn, units, kind, customer_name) values
  ('5a000000-0000-0000-0000-000000000001', :'v1', 'parasail', current_date, '17:30', 2, 'sale', 'Hoy De Uno'),
  ('5a000000-0000-0000-0000-000000000002', :'v2', 'parasail', current_date, '17:30', 3, 'sale', 'Hoy De Dos'),
  ('5a000000-0000-0000-0000-000000000003', :'op', 'parasail', current_date, '05:30', 4, 'sale', 'Hoy Marine'),
  ('5a000000-0000-0000-0000-000000000004', :'v1', 'parasail', current_date, '17:30', 2, 'sale', 'Eliminada');
insert into inventory_movements (id, created_by, experience_id, activity_date, turn, units, kind, corrects_id, note) values
  ('5a000000-0000-0000-0000-000000000005', :'v1', 'parasail', current_date, '17:30', -2, 'adjustment', '5a000000-0000-0000-0000-000000000004', 'se registró dos veces');
set session_replication_role = origin;
\set h1 '5a000000-0000-0000-0000-000000000001'
\set h2 '5a000000-0000-0000-0000-000000000002'
\set h3 '5a000000-0000-0000-0000-000000000003'
\set h4 '5a000000-0000-0000-0000-000000000004'

select pg_temp.ok(pg_temp.q(:'v1', format($$select availability_set_sale_attendance(%L, 'no_show')->>'status'$$, :'h1')) = 'no_show', 'A1. el vendedor marca SU venta como «no se presentó»');
select pg_temp.ok(pg_temp.q(:'v1', format('select status from inventory_sale_attendance where movement_id = %L', :'h1')) = 'no_show', 'A1b. y la ve marcada');
select pg_temp.ok(pg_temp.err(:'v1', format($$select availability_set_sale_attendance(%L, 'no_show')$$, :'h2')) like '%not_found%', 'A2. no puede marcar la venta de otro vendedor');
select pg_temp.ok(pg_temp.q(:'v1', 'select count(*)::text from inventory_sale_attendance') = '1', 'A2b. ni ve las marcas de los demás');
select pg_temp.ok(pg_temp.q(:'gu', format($$select availability_set_sale_attendance(%L, 'attended')->>'status'$$, :'h2')) = 'attended', 'A3. el guía marca las ventas de cualquier vendedor de SU producto');
select pg_temp.ok(pg_temp.q(:'gu', 'select count(*)::text from inventory_sale_attendance') = '2', 'A3b. y ve las marcas de su producto');
select pg_temp.ok(pg_temp.err(:'sinp', format($$select availability_set_sale_attendance(%L, 'no_show')$$, :'h3')) like '%not_found%', 'A4. quien no tiene el producto no marca sus ventas');
select pg_temp.ok(pg_temp.err(:'ase', format($$select availability_set_sale_attendance(%L, 'no_show')$$, :'h1')) like '%forbidden%', 'A5. un asesor no marca ventas de aliados');
select pg_temp.ok(pg_temp.q(:'ase', 'select count(*)::text from inventory_sale_attendance') = '0', 'A5b. ni ve las marcas');
select pg_temp.ok(pg_temp.q(:'adm', format($$select availability_set_sale_attendance(%L, 'no_show')->>'status'$$, :'h3')) = 'no_show', 'A6. el administrador marca cualquiera');
select pg_temp.ok(pg_temp.q(:'adm', 'select count(*)::text from inventory_sale_attendance') = '3', 'A6b. y las ve todas');
select pg_temp.ok(pg_temp.err(:'v1', format($$select availability_set_sale_attendance(%L, 'tal vez')$$, :'h1')) like '%invalid_status%', 'A7. solo estados válidos');
select pg_temp.ok(pg_temp.err(:'v1', format($$select availability_set_sale_attendance(%L, 'no_show')$$, :'s1')) like '%activity_not_started%', 'A8. una venta de mañana aún no se puede marcar');
select pg_temp.ok(pg_temp.err(:'v1', format($$select availability_set_sale_attendance(%L, 'no_show')$$, :'h4')) like '%not_found%', 'A9. una venta eliminada (corregida a 0) no se marca');
select pg_temp.ok(pg_temp.err(:'v1', format($$select availability_set_sale_attendance(%L, 'no_show')$$, gen_random_uuid())) like '%not_found%', 'A9b. ni una que no existe');
select pg_temp.ok(pg_temp.err(:'v1', $$insert into inventory_sale_attendance (movement_id, created_by, experience_id, activity_date, turn, status, marked_by) values (gen_random_uuid(), auth.uid(), 'parasail', current_date, '17:30', 'no_show', auth.uid())$$) like '%permission denied%', 'A10. la tabla no se escribe directo: solo por la función');

-- La casilla de la salida: cupos que NO se presentaron (reservas de Parasail Cartagena + ventas de aliados), y siguen contando como vendidos.
select pg_temp.ok(pg_temp.q(:'gu', $$select (x->>'units') from json_array_elements(availability_no_shows(current_date, current_date)) x where x->>'experience_id' = 'parasail' and x->>'turn' = '17:30'$$) = '2', 'A11. parasail de hoy a las 5:30 p. m.: 2 cupos no se presentaron (la venta del vendedor uno)');
select pg_temp.q(:'gu', format($$select availability_set_attendance(%L, 'no_show')::text$$, :'bk'));
select pg_temp.ok(pg_temp.q(:'gu', $$select (x->>'units') from json_array_elements(availability_no_shows(current_date, current_date)) x where x->>'experience_id' = 'parasail' and x->>'turn' = '17:30'$$) = '4', 'A11b. más la reserva de Parasail Cartagena que no asistió: 4');
select pg_temp.ok(pg_temp.q(:'gu', $$select json_array_length(availability_no_shows(current_date, current_date))::text$$) = '2'
  and pg_temp.q(:'sinp', $$select json_array_length(availability_no_shows(current_date, current_date))::text$$) = '0', 'A11c. el guía ve las dos salidas de su producto; quien no tiene el producto, ninguna');
select pg_temp.ok(pg_temp.q(:'adm', $$select string_agg(x->>'experience_id' || ' ' || (x->>'turn') || ':' || (x->>'units'), ',' order by x->>'turn') from json_array_elements(availability_no_shows(current_date, current_date)) x$$) = 'parasail 05:30:4,parasail 17:30:4', 'A11d. el administrador ve todos');
select pg_temp.ok(pg_temp.q(:'v1', $$select (x->>'units') from json_array_elements(availability_no_shows(current_date, current_date)) x where x->>'turn' = '17:30'$$) = '4', 'A11e. el vendedor ve el total de la salida (solo el número, como en el tablero)');
select pg_temp.ok(pg_temp.q(:'gu', $$select (s->>'mine')::int + (s->>'others')::int + (s->>'company')::int from json_array_elements(availability_board(current_date, current_date, 'parasail')->'slots') s where s->>'turn' = '17:30'$$)::int = 7, 'A12. lo que no se presentó SIGUE contando como vendido en el tablero (2 + 3 + 2 de Parasail Cartagena)');
select pg_temp.ok(pg_temp.q(:'v1', format($$select availability_set_sale_attendance(%L, 'pending')->>'status'$$, :'h1')) = 'pending' and pg_temp.q(:'adm', format('select count(*)::text from inventory_sale_attendance where movement_id = %L', :'h1')) = '0', 'A13. se puede quitar la marca');
select pg_temp.ok(pg_temp.q(:'gu', $$select (x->>'units') from json_array_elements(availability_no_shows(current_date, current_date)) x where x->>'turn' = '17:30'$$) = '2', 'A13b. y la casilla lo refleja (queda solo la reserva de Parasail Cartagena)');
select pg_temp.ok(pg_temp.err(:'gu', $$select availability_no_shows(current_date, current_date + 90)$$) like '%invalid_range%', 'A14. el rango tiene tope');
\i migrations/20261228000000_availability_sale_attendance.sql
select pg_temp.ok((select count(*) from inventory_sale_attendance) = 2, 'A15. volver a aplicar la migración no borra las marcas');
\echo '=== PRUEBAS DE NIVELES DE DISPONIBILIDAD: TODAS PASARON ==='
