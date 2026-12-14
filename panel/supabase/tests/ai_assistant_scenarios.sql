-- Pruebas del PASO 10 del CRM (ASISTENTE DE VENTAS CON IA): apagado por defecto, ajustes, el tope de sugerencias por persona al día,
-- el registro de cada sugerencia (tokens y costo), el gasto del mes y los permisos. Contra Postgres real (supabase/tests/run.sh). Autónomo.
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

\set adm 'aa000000-0000-0000-0000-000000000001'
\set laura 'aa000000-0000-0000-0000-000000000002'
\set pedro 'aa000000-0000-0000-0000-000000000003'
\set ref 'aa000000-0000-0000-0000-0000000000f1'
insert into auth.users (id, email) values (:'adm', 'ai-admin@x.co'), (:'laura', 'ai-laura@x.co'), (:'pedro', 'ai-pedro@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin IA'), (:'laura', 'advisor', 'Laura Asesora'), (:'pedro', 'advisor', 'Pedro Asesor');

-- ---------- Apagado ----------
select pg_temp.ok(pg_temp.q(:'laura', 'select ai_status()::text')::jsonb = '{"enabled": false, "daily_limit": 40, "used_today": 0}'::jsonb, 'A1. nace apagado (40 al día por persona)');
select pg_temp.ok(pg_temp.err(:'laura', format('select ai_claim(%L, %L)', 'prospect', :'ref')) = 'ai_off', 'A2. apagado: no se pide nada');

-- ---------- Ajustes ----------
select pg_temp.ok(pg_temp.err(:'laura', $$select save_ai_settings(true, 5, 'x')$$) = 'forbidden', 'S1. los ajustes son del administrador');
select pg_temp.ok(pg_temp.err(:'adm', $$select save_ai_settings(true, 0, 'x')$$) = 'invalid_limit', 'S2. el tope va de 1 a 500');
select pg_temp.ok(pg_temp.err(:'adm', $$select save_ai_settings(true, 5, repeat('x', 6001))$$) = 'guide_too_long', 'S3. la guía tiene un máximo');
select pg_temp.q(:'adm', $$select save_ai_settings(true, 2, '  Tuteamos. La cabalgata incluye hidratación.  ')::text$$) as _ \gset
select pg_temp.ok((select enabled and daily_limit = 2 and guide = 'Tuteamos. La cabalgata incluye hidratación.' from ai_settings), 'S4. el administrador lo enciende con su guía');
select pg_temp.ok(exists (select 1 from audit_log where table_name = 'ai_settings'), 'S5. queda en Auditoría');
select pg_temp.ok(pg_temp.q(:'laura', 'select count(*)::text from ai_settings') = '0', 'S6. el asesor no lee los ajustes directo');

-- ---------- El tope del día ----------
select pg_temp.ok(pg_temp.err(:'laura', format('select ai_claim(%L, %L)', 'otro', :'ref')) = 'invalid_data', 'T1. solo de un potencial o una cotización');
select pg_temp.q(:'laura', format('select ai_claim(%L, %L)::text', 'prospect', :'ref')) as c1 \gset
select pg_temp.ok(:'c1'::jsonb @> '{"used_today": 1, "daily_limit": 2, "guide": "Tuteamos. La cabalgata incluye hidratación."}'::jsonb and (:'c1'::jsonb ->> 'id') is not null,
  'T2. pide una: trae la guía y cuántas lleva');
select pg_temp.q(:'laura', format('select ai_claim(%L, %L)::text', 'quote', :'ref')) as c2 \gset
select pg_temp.ok(pg_temp.err(:'laura', format('select ai_claim(%L, %L)', 'prospect', :'ref')) = 'ai_limit', 'T3. llegó al tope del día');
select pg_temp.ok(pg_temp.q(:'pedro', format('select (ai_claim(%L, %L)->>%L)', 'prospect', :'ref', 'used_today')) = '1', 'T4. el tope es por persona');

-- ---------- Cómo salió ----------
select pg_temp.ok(pg_temp.err(:'laura', format('select ai_finish(%s, %L, 1, 1, 0, 0, 0, true)', :'c1'::jsonb ->> 'id', 'x')) like 'permission denied%',
  'F1. anotar el resultado es solo del servidor');
select ai_finish((:'c1'::jsonb ->> 'id')::bigint, 'claude-opus-5-5', 8000, 900, 5000, 1200, 0.0521, true);
select pg_temp.ok((select status = 'ok' and model = 'claude-opus-5-5' and input_tokens = 8000 and output_tokens = 900 and cost_usd = 0.0521 and finished_at is not null
                     from ai_usage where id = (:'c1'::jsonb ->> 'id')::bigint), 'F2. el servidor anota tokens y costo');
select ai_finish((:'c2'::jsonb ->> 'id')::bigint, 'claude-opus-5-5', 0, 0, 0, 0, 0, false, 'ai_unavailable');
select pg_temp.ok(pg_temp.q(:'laura', 'select (ai_status()->>''used_today'')') = '1', 'F3. una que falló no cuenta para el tope');
select pg_temp.ok(pg_temp.q(:'laura', format('select (ai_claim(%L, %L)->>%L)', 'prospect', :'ref', 'used_today')) = '2', 'F4. (y puede pedir otra)');
select ai_finish((:'c1'::jsonb ->> 'id')::bigint, 'otro', 1, 1, 0, 0, 9, true);
select pg_temp.ok((select model from ai_usage where id = (:'c1'::jsonb ->> 'id')::bigint) = 'claude-opus-5-5', 'F5. una ya anotada no se reescribe');

-- ---------- Gasto del mes y permisos ----------
select pg_temp.q(:'adm', 'select ai_usage_summary()::text') as sm \gset
select pg_temp.ok((:'sm'::jsonb -> 'totals') @> '{"requests": 1, "errors": 1, "today": 1}'::jsonb and (:'sm'::jsonb -> 'totals' ->> 'cost_usd')::numeric = 0.0521
  and exists (select 1 from jsonb_array_elements(:'sm'::jsonb -> 'by_user') u where u @> '{"name": "Laura Asesora", "requests": 1, "today": 1}'::jsonb),
  'U1. el gasto del mes: sugerencias, fallidas, costo y por persona');
select pg_temp.ok((:'sm'::jsonb -> 'settings') @> '{"enabled": true, "daily_limit": 2}'::jsonb, 'U2. con los ajustes');
select pg_temp.ok(pg_temp.err(:'laura', 'select ai_usage_summary()') = 'forbidden', 'U3. el gasto es del administrador');
select pg_temp.ok(pg_temp.q(:'laura', 'select count(*)::text from ai_usage') = '3' and pg_temp.q(:'pedro', 'select count(*)::text from ai_usage') = '1',
  'U4. cada asesor ve solo sus sugerencias');
select pg_temp.ok(pg_temp.err(:'laura', $$insert into ai_usage (user_id, kind) values ('aa000000-0000-0000-0000-000000000002', 'quote')$$) like 'permission denied%',
  'U5. nadie escribe directo');
create or replace function pg_temp.anon(sql text) returns text language plpgsql as
$$ declare m text; begin set local role anon; begin execute sql; exception when others then m := sqlerrm; end; reset role; return m; end $$;
select pg_temp.ok(pg_temp.anon('select ai_status()') like 'permission denied%' and pg_temp.anon('select * from ai_usage') like 'permission denied%', 'U6. la web pública no ve nada');
