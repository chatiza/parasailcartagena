-- Pruebas del CATÁLOGO DE ALOJAMIENTOS de Cartagena contra Postgres real. Ejecutar con supabase/tests/run.sh.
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


\set adm  'ee000000-0000-0000-0000-000000000001'
\set ase  'ee000000-0000-0000-0000-000000000002'
\set drv  'ee000000-0000-0000-0000-000000000003'
\set guia 'ee000000-0000-0000-0000-000000000004'
\set nada 'ee000000-0000-0000-0000-000000000005'
insert into auth.users (id, email) values (:'adm', 'l-adm@x.co'), (:'ase', 'l-ase@x.co'), (:'drv', 'l-drv@x.co'), (:'guia', 'l-guia@x.co'), (:'nada', 'l-nada@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin'), (:'ase', 'advisor', 'Asesor'), (:'drv', 'driver', 'Conductor'), (:'guia', 'availability', 'Guía');

-- Sin carga inicial: la de San Andrés (OpenStreetMap) se quitó y la lista de Cartagena está pendiente (no se inventa).
select pg_temp.ok((select count(*) from lodgings) = 0, 'H0. el catálogo de Cartagena arranca vacío (sin la carga inicial de San Andrés)');
select pg_temp.ok(json_array_length(pg_temp.q(:'ase', $$select search_lodgings('decameron')::text$$)::json) = 0, 'H0b. ningún alojamiento de San Andrés en la búsqueda');
-- El resto de las pruebas, sobre un catálogo vacío.
delete from lodgings;

select pg_temp.ok(pg_temp.err(:'nada', $$select search_lodgings('sol')$$) like '%forbidden%', 'H1. sin rol no busca');
select pg_temp.ok(pg_temp.err(:'nada', $$select add_lodging('Hotel X')$$) like '%forbidden%', 'H1b. sin rol no agrega');
select pg_temp.ok(pg_temp.err(:'ase', 'select count(*) from lodgings') is not null, 'H2. la tabla no se lee directo (solo con las funciones)');

select pg_temp.q(:'ase', $$select add_lodging('Hotel Sol Caribe Plaza', 'hotel', 'Bocagrande', 'Av. San Martín', 10.4, -75.55)::text$$);
select pg_temp.ok(pg_temp.q(:'drv', $$select add_lodging('Posada Nativa Casa Lola', 'posada', null, null, null, null)->>'existing'$$) = 'false', 'H3. el conductor agrega una posada');
select pg_temp.ok(pg_temp.q(:'guia', $$select add_lodging('hotel sol  caribe PLAZA')->>'existing'$$) = 'true', 'H4. sin duplicados: mismo nombre con otras mayúsculas o espacios devuelve el existente');
select pg_temp.ok(pg_temp.q(:'guia', $$select add_lodging('Sol Caribe Plaza')->>'existing'$$) = 'true', 'H4b. «Hotel» al inicio no cuenta');
select pg_temp.q(:'ase', $$select add_lodging('Casa Lola', 'posada', null, null, 10.42, -75.55)::text$$);
select pg_temp.ok(pg_temp.q(:'adm', $$select (search_lodgings('lola')->0->>'lat')$$) = '10.42', 'H5. si ya estaba sin ubicación, la completa');

select pg_temp.ok(json_array_length(pg_temp.q(:'drv', $$select search_lodgings('caribe')::text$$)::json) = 1, 'H6. busca por parte del nombre');
select pg_temp.ok(json_array_length(pg_temp.q(:'drv', $$select search_lodgings('CÁRIBE')::text$$)::json) = 1, 'H6b. sin importar tildes ni mayúsculas');
select pg_temp.ok(json_array_length(pg_temp.q(:'drv', $$select search_lodgings('bocagrande')::text$$)::json) = 1, 'H6c. también por sector');
select pg_temp.ok(json_array_length(pg_temp.q(:'drv', $$select search_lodgings('posada')::text$$)::json) = 1, 'H6d. buscar «posada» encuentra las posadas (el nombre completo cuenta)');
select pg_temp.ok(json_array_length(pg_temp.q(:'drv', $$select search_lodgings('posada nativa casa')::text$$)::json) = 1, 'H6e. y el nombre completo también');
select pg_temp.ok(pg_temp.err(:'ase', $$select add_lodging('X')$$) like '%invalid_lodging_name%', 'H7. nombre muy corto');
select pg_temp.ok(pg_temp.err(:'ase', $$select add_lodging('Hotel Lejos', 'hotel', null, null, 4.6, -74.0)$$) like '%invalid_location%', 'H7b. la ubicación debe estar en Cartagena');
select pg_temp.ok(pg_temp.err(:'ase', $$select add_lodging('Hotel Isla', 'hotel', null, null, 12.53, -81.71)$$) like '%invalid_location%', 'H7b2. una ubicación de San Andrés ya no sirve');
select pg_temp.ok(pg_temp.err(:'ase', $$select add_lodging('Hotel Raro', 'castillo')$$) like '%invalid_data%', 'H7c. tipo válido');

-- Solo el administrador corrige o desactiva.
select id as solid from lodgings where name_key = 'sol caribe plaza' \gset
select pg_temp.ok(pg_temp.err(:'ase', format($$select admin_update_lodging(%L, 'Otro', 'hotel', null, null, null, null, null, true)$$, :'solid')) like '%forbidden%', 'H8. el asesor no corrige');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_lodging(%L, 'Casa Lola', 'hotel', null, null, null, null, null, true)$$, :'solid')) like '%lodging_exists%', 'H8b. no se puede renombrar a uno que ya existe');
select pg_temp.q(:'adm', format($$select admin_update_lodging(%L, 'Hotel Sol Caribe Plaza', 'hotel', 'Bocagrande', null, 10.4, -75.55, null, false)::text$$, :'solid'));
select pg_temp.ok(json_array_length(pg_temp.q(:'ase', $$select search_lodgings('caribe')::text$$)::json) = 0, 'H9. desactivado ya no aparece en la búsqueda');
select pg_temp.ok(json_array_length(pg_temp.q(:'adm', $$select search_lodgings('caribe', 20, true)::text$$)::json) = 1, 'H9b. el administrador lo ve con «ver todos»');
select pg_temp.ok((select count(*) from audit_log where table_name = 'lodgings') >= 3, 'H10. los cambios quedan en la auditoría');

-- Ruta del conductor: ubicación por el nombre que quedó en la reserva.
select pg_temp.ok((pg_temp.q(:'drv', $$select lodgings_by_names(array['posada nativa casa lola', 'No existe'])::text$$)::json -> 0 ->> 'lat') = '10.42', 'H11. ubica el hotel de la reserva aunque esté escrito distinto');
select pg_temp.ok(json_array_length(pg_temp.q(:'drv', $$select lodgings_by_names(array['Hotel Sol Caribe Plaza'])::text$$)::json) = 0, 'H11b. los desactivados no se usan');
\echo '=== PRUEBAS DEL CATÁLOGO DE ALOJAMIENTOS: TODAS PASARON ==='
