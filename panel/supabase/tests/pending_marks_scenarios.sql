-- Pruebas de «YA LO ATENDÍ» guardado en la base (Inicio → Pendientes y la bandeja del encabezado) contra Postgres real.
-- Ejecutar con supabase/tests/run.sh (después de las migraciones). Autónomo: crea sus propias cuentas, cotizaciones y reservas.
-- Falla (ON_ERROR_STOP) en la primera aserción rota.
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

\set adm 'fa000000-0000-0000-0000-000000000001'
\set ana 'fa000000-0000-0000-0000-000000000002'
\set leo 'fa000000-0000-0000-0000-000000000003'
\set rec 'fa000000-0000-0000-0000-000000000004'
\set q1 'fa000000-0000-0000-0000-0000000000a1'
insert into auth.users (id, email) values (:'adm', 'pm-admin@x.co'), (:'ana', 'pm-ana@x.co'), (:'leo', 'pm-leo@x.co'), (:'rec', 'pm-rec@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin PM'), (:'ana', 'advisor', 'Ana PM'), (:'leo', 'advisor', 'Leo PM'), (:'rec', 'availability', 'Disponibilidad PM');

-- Marcar: queda la fila de quien marcó, con su firma.
select pg_temp.ok(pg_temp.err(:'ana', format('select public.pending_mark(%L, %L, %L)', 'hot', :'q1', '2026-11-20T10:00:00Z')) is null, 'el asesor marca una cotización');
select pg_temp.ok((select sig from pending_marks where user_id = :'ana' and kind = 'hot' and item_id = :'q1') = '2026-11-20T10:00:00Z', 'queda guardada con su firma');
-- Volver a marcar actualiza la firma (no duplica).
select pg_temp.ok(pg_temp.err(:'ana', format('select public.pending_mark(%L, %L, %L)', 'hot', :'q1', '2026-11-20T15:00:00Z')) is null, 'volver a marcar no falla');
select pg_temp.ok((select count(*) from pending_marks where user_id = :'ana') = 1, 'una sola fila por pendiente');
select pg_temp.ok((select sig from pending_marks where user_id = :'ana' and item_id = :'q1') = '2026-11-20T15:00:00Z', 'la firma se actualiza');

-- Cada persona ve solo las suyas.
select pg_temp.ok(pg_temp.err(:'adm', format('select public.pending_mark(%L, %L, %L)', 'hot', :'q1', 'x')) is null, 'el administrador marca la misma cotización');
select pg_temp.ok(pg_temp.q(:'ana', 'select count(*) from pending_marks')::int = 1, 'Ana solo lee sus marcas');
select pg_temp.ok(pg_temp.q(:'leo', 'select count(*) from pending_marks')::int = 0, 'Leo no ve las de otros');
select pg_temp.ok(pg_temp.q(:'adm', 'select count(*) from pending_marks')::int = 1, 'el administrador tampoco ve las de otros');

-- Nadie escribe la tabla directo: solo con las funciones.
select pg_temp.ok(pg_temp.err(:'leo', format('insert into pending_marks (user_id, kind, item_id) values (%L, %L, %L)', :'ana', 'hot', :'q1')) is not null, 'no se puede escribir la tabla directo');
select pg_temp.ok(pg_temp.err(:'leo', format('delete from pending_marks where user_id = %L', :'ana')) is not null or (select count(*) from pending_marks where user_id = :'ana') = 1, 'no se pueden borrar marcas ajenas');

-- Desmarcar: solo las propias.
select pg_temp.ok(pg_temp.err(:'leo', format('select public.pending_unmark(%L, %L)', 'hot', :'q1')) is null, 'desmarcar lo que no se marcó no falla');
select pg_temp.ok((select count(*) from pending_marks where item_id = :'q1') = 2, 'Leo no desmarca las de Ana ni las del administrador');
select pg_temp.ok(pg_temp.err(:'ana', format('select public.pending_unmark(%L, %L)', 'hot', :'q1')) is null, 'Ana desmarca la suya');
select pg_temp.ok((select count(*) from pending_marks where user_id = :'ana') = 0, 'la marca de Ana se borra');
select pg_temp.ok((select count(*) from pending_marks where user_id = :'adm') = 1, 'la del administrador sigue');

-- Datos inválidos y roles sin Pendientes.
select pg_temp.ok(pg_temp.err(:'ana', format('select public.pending_mark(%L, %L, %L)', 'otra', :'q1', '')) like '%invalid_data%', 'un tipo desconocido se rechaza');
select pg_temp.ok(pg_temp.err(:'ana', format('select public.pending_mark(%L, %L, %L)', 'leads', :'q1', repeat('x', 61))) like '%invalid_data%', 'una firma demasiado larga se rechaza');
select pg_temp.ok(pg_temp.err(:'rec', format('select public.pending_mark(%L, %L, %L)', 'leads', :'q1', '')) is not null, 'Control de disponibilidad no puede marcar');
select pg_temp.ok(pg_temp.err(null, format('select public.pending_mark(%L, %L, %L)', 'leads', :'q1', '')) is not null, 'sin sesión no se puede marcar');

-- Las marcas viejas (más de 45 días) se borran solas al marcar otra.
update pending_marks set marked_at = now() - interval '50 days' where user_id = :'adm';
select pg_temp.ok(pg_temp.err(:'adm', format('select public.pending_mark(%L, %L, %L)', 'leads', gen_random_uuid(), '')) is null, 'el administrador marca otra');
select pg_temp.ok((select count(*) from pending_marks where user_id = :'adm' and item_id = :'q1') = 0, 'la marca de hace 50 días se limpió');
select pg_temp.ok((select count(*) from pending_marks where user_id = :'adm') = 1, 'la nueva quedó');

-- Si la persona sale del equipo, sus marcas se van con ella.
delete from staff where user_id = :'adm';
select pg_temp.ok((select count(*) from pending_marks where user_id = :'adm') = 0, 'al quitar a la persona del equipo se borran sus marcas');

select 'PENDING MARKS: TODO OK';
