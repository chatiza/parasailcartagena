-- «Anuncios» · Bitácora de cambios (ads_changelog, ads_changelog_list, ads_add_note) contra Postgres real: solo agrega, sin duplicar, notas del
-- equipo, privacidad y permisos. Ejecutar con supabase/tests/run.sh.
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
$$ begin if cond is not true then raise exception 'FALLÓ: %', msg; end if; raise notice 'ok  %', msg; end $$;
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
-- Que una sentencia falle con ese texto (también para el dueño de la base).
create or replace function pg_temp.fails(sql text, expect text) returns boolean language plpgsql as
$$ begin execute sql; return false; exception when others then return sqlerrm like '%' || expect || '%'; end $$;

\set adm 'ad1a0000-0000-0000-0000-000000000001'
\set asesor 'ad1a0000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'ch-admin@x.co'), (:'asesor', 'ch-asesor@x.co');
insert into staff (user_id, role, full_name, provider_id) values (:'adm', 'admin', 'Admin CH', null), (:'asesor', 'advisor', 'Asesora CH', null);
select public.bogota_date(now()) as hoy \gset
select pg_temp.q(:'adm', format($$select ads_changelog_list(%L, %L)::text$$, :'hoy'::date - 30, :'hoy')) as base \gset

insert into ads_changelog (happened_at, source, kind, description, affected, object_id, object_type, detail, meta_key) values
  (now() - interval '3 days', 'meta', 'presupuesto', 'Presupuesto: 15000 → 20000', 'MC | Velero | 15k', '120210000001', 'adset', '{"viejo": 15000, "nuevo": 20000}', 'meta:2026-11-06T10:00|120210000001|update_adset_budget'),
  (now() - interval '2 days', 'meta', 'estado', 'Estado del anuncio: Activo → Pausado', 'PC-AD132 | Velero | Amanecer', '120210000002', 'ad', null, 'meta:2026-11-07T10:00|120210000002|update_ad_run_status'),
  (now() - interval '40 days', 'meta', 'creacion', 'Anuncio creado', 'PC-AD111', '120210000003', 'ad', null, 'meta:2026-10-01T10:00|120210000003|create_ad');
select pg_temp.q(:'adm', $$select ads_add_note('  Subimos el presupuesto del velero porque AD131 vende  ', now() - interval '1 hour')::text$$) as nota_id \gset

select pg_temp.q(:'adm', format($$select ads_changelog_list(%L, %L)::text$$, :'hoy'::date - 30, :'hoy')) as r \gset

-- ---------- La lista ----------
select pg_temp.ok((:'r'::jsonb->>'total')::int - (:'base'::jsonb->>'total')::int = 3, 'B1. 3 cambios nuevos en los últimos 30 días (el de hace 40 días no entra)');
select pg_temp.ok(jsonb_array_length(:'r'::jsonb->'rows') = least((:'r'::jsonb->>'total')::int, 500), 'B2. la lista trae esos cambios');
select pg_temp.ok((select (x->>'at')::timestamptz from jsonb_array_elements(:'r'::jsonb->'rows') x limit 1) = (select max(happened_at) from ads_changelog where public.bogota_date(happened_at) between :'hoy'::date - 30 and :'hoy'::date), 'B3. del más reciente al más viejo');
select pg_temp.ok((select count(*) from (select distinct jsonb_object_keys(x) k from jsonb_array_elements(:'r'::jsonb->'rows') x) t) = 8
  and not exists (select 1 from jsonb_array_elements(:'r'::jsonb->'rows') x, jsonb_object_keys(x) k where k not in ('id', 'at', 'source', 'kind', 'description', 'affected', 'object_id', 'object_type')), 'B4. cada fila trae solo 8 campos: sin quién la escribió ni la llave interna');
select pg_temp.ok((select x->>'description' from jsonb_array_elements(:'r'::jsonb->'rows') x where x->>'source' = 'note' and (x->>'id')::bigint = :'nota_id'::bigint) = 'Subimos el presupuesto del velero porque AD131 vende', 'B5. la nota queda sin los espacios de los lados');

-- ---------- Solo agrega ----------
select pg_temp.ok(pg_temp.fails($$update ads_changelog set description = 'cambiada' where meta_key like 'meta:2026-11-06%'$$, 'append_only'), 'A1. no se edita un cambio (ni el dueño de la base)');
select pg_temp.ok(pg_temp.fails($$delete from ads_changelog where meta_key like 'meta:2026-11-06%'$$, 'append_only'), 'A2. no se borra');
select pg_temp.ok(pg_temp.fails($$truncate ads_changelog$$, 'append_only'), 'A3. ni se vacía la bitácora');
select pg_temp.ok(not has_table_privilege('authenticated', 'public.ads_changelog', 'insert') and not has_table_privilege('authenticated', 'public.ads_changelog', 'update') and not has_table_privilege('authenticated', 'public.ads_changelog', 'delete')
  and not has_table_privilege('anon', 'public.ads_changelog', 'select'), 'A4. desde el panel nadie escribe directo y el rol anónimo no lee');
select pg_temp.ok(not exists (select 1 from pg_roles where rolname = 'service_role')
  or (has_table_privilege('service_role', 'public.ads_changelog', 'insert') and not has_table_privilege('service_role', 'public.ads_changelog', 'update') and not has_table_privilege('service_role', 'public.ads_changelog', 'delete') and not has_table_privilege('service_role', 'public.ads_changelog', 'truncate')), 'A5. el servidor solo puede agregar y leer: ni editar, ni borrar, ni vaciar');

-- Volver a leer un cambio de Meta no lo duplica.
select count(*) as antes from ads_changelog \gset
insert into ads_changelog (happened_at, source, kind, description, meta_key) values (now(), 'meta', 'otro', 'repetido', 'meta:2026-11-06T10:00|120210000001|update_adset_budget') on conflict (meta_key) do nothing;
select pg_temp.ok((select count(*) from ads_changelog) = :'antes'::bigint, 'D1. la misma llave de Meta no se guarda dos veces');
select pg_temp.ok(pg_temp.fails($$insert into ads_changelog (happened_at, source, kind, description, meta_key) values (now(), 'meta', 'otro', 'repetido', 'meta:2026-11-06T10:00|120210000001|update_adset_budget')$$, 'duplicate key'), 'D2. y sin «on conflict» la base lo rechaza');

-- ---------- Reglas de la tabla ----------
select pg_temp.ok(pg_temp.fails($$insert into ads_changelog (happened_at, source, kind, description) values (now(), 'meta', 'otro', 'sin llave')$$, 'ads_changelog_source_chk'), 'R1. un cambio de Meta sin llave se rechaza');
select pg_temp.ok(pg_temp.fails($$insert into ads_changelog (happened_at, source, kind, description, meta_key) values (now(), 'note', 'nota', 'nota con llave', 'meta:x')$$, 'ads_changelog_source_chk'), 'R2. una nota no lleva llave de Meta');
select pg_temp.ok(pg_temp.fails($$insert into ads_changelog (happened_at, source, kind, description, meta_key) values (now(), 'meta', 'inventado', 'x', 'meta:k1')$$, 'check constraint'), 'R3. el tipo debe ser uno de los conocidos');
select pg_temp.ok(pg_temp.fails($$insert into ads_changelog (happened_at, source, kind, description, meta_key, object_id) values (now(), 'meta', 'otro', 'x', 'meta:k2', '12; drop')$$, 'check constraint'), 'R4. el id del objeto son solo dígitos');
select pg_temp.ok(pg_temp.fails($$insert into ads_changelog (happened_at, source, kind, description, meta_key) values (now(), 'meta', 'otro', repeat('x', 401), 'meta:k3')$$, 'check constraint'), 'R5. la descripción tiene un tope de 400 caracteres');
select pg_temp.ok(pg_temp.fails($$insert into ads_changelog (happened_at, source, kind, description, meta_key, object_type) values (now(), 'meta', 'otro', 'x', 'meta:k4', 'persona')$$, 'check constraint'), 'R6. y el objeto es cuenta, campaña, conjunto o anuncio');
select pg_temp.ok(not exists (select 1 from information_schema.columns where table_name = 'ads_changelog' and (column_name like '%actor%' or column_name like '%user_name%' or column_name like '%email%')), 'R7. la tabla no guarda quién hizo el cambio en Meta');

-- ---------- Notas ----------
select pg_temp.ok((select source = 'note' and kind = 'nota' and created_by = :'adm'::uuid and meta_key is null from ads_changelog where id = :'nota_id'::bigint), 'N1. la nota queda como nota del equipo, con quién la escribió');
select pg_temp.ok(pg_temp.err(:'adm', $$select ads_add_note('ab')$$) like '%invalid_data%' and pg_temp.err(:'adm', $$select ads_add_note('   ')$$) like '%invalid_data%' and pg_temp.err(:'adm', $$select ads_add_note(null)$$) like '%invalid_data%', 'N2. una nota de menos de 3 letras, vacía o nula se rechaza');
select pg_temp.ok(pg_temp.err(:'adm', $$select ads_add_note(repeat('x', 401))$$) like '%invalid_data%', 'N3. y una de más de 400');
select pg_temp.ok(pg_temp.err(:'adm', $$select ads_add_note('Cambio programado', now() + interval '1 day')$$) like '%invalid_date%' and pg_temp.err(:'adm', $$select ads_add_note('Cambio muy viejo', now() - interval '25 months')$$) like '%invalid_date%', 'N4. no hay notas del futuro ni de hace más de 24 meses');
select pg_temp.ok(pg_temp.q(:'adm', $$select ads_add_note('Nota sin fecha: va con la de ahora')::text$$)::bigint > :'nota_id'::bigint, 'N5. sin fecha, la nota es de ahora');

-- ---------- Periodo y permisos ----------
select pg_temp.ok(pg_temp.err(:'adm', format($$select ads_changelog_list(%L, %L)$$, :'hoy'::date + 1, :'hoy'::date + 1)) like '%invalid_date%' and pg_temp.err(:'adm', format($$select ads_changelog_list(%L, %L)$$, :'hoy'::date - 401, :'hoy')) like '%invalid_date%', 'P1. el periodo se valida (no al futuro, no más de 400 días)');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select ads_changelog_list(%L, %L)$$, :'hoy', :'hoy')) like '%forbidden%' and pg_temp.err(:'asesor', $$select ads_add_note('Nota de un asesor')$$) like '%forbidden%' and pg_temp.err(null, $$select ads_add_note('Nota sin sesión')$$) like '%forbidden%', 'P2. un asesor, y quien no tiene sesión, no leen ni escriben');
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*)::text from ads_changelog$$)::int = 0 and pg_temp.q(:'adm', $$select count(*)::text from ads_changelog$$)::int >= 4, 'P3. la tabla es invisible para el asesor (RLS) y el administrador sí la lee');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into ads_changelog (happened_at, source, kind, description, meta_key) values (now(), 'meta', 'otro', 'directo', 'meta:k9')$$) like '%permission denied%', 'P4. ni el administrador escribe directo: solo por las funciones');
select pg_temp.ok(not has_function_privilege('anon', 'public.ads_changelog_list(date,date)', 'execute') and not has_function_privilege('anon', 'public.ads_add_note(text,timestamptz)', 'execute'), 'P5. el rol anónimo no puede ejecutarlas');

-- ---------- Muchos cambios ----------
insert into ads_changelog (happened_at, source, kind, description, meta_key)
select now() - (g || ' minutes')::interval, 'meta', 'otro', 'Cambio ' || g, 'meta:masivo:' || g from generate_series(1, 505) g;
select pg_temp.q(:'adm', format($$select ads_changelog_list(%L, %L)::text$$, :'hoy'::date - 30, :'hoy')) as rm \gset
select pg_temp.ok(jsonb_array_length(:'rm'::jsonb->'rows') = 500 and (:'rm'::jsonb->>'total')::int >= 505, 'M1. con más de 500 cambios la lista trae los 500 más recientes y el total dice cuántos hay');

\echo '=== ANUNCIOS · BITÁCORA: TODAS LAS PRUEBAS PASARON ==='
