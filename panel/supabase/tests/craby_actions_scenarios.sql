-- Pruebas de Copiloto · Etapa 2 (ACCIONES CON CONFIRMACIÓN): preparar, no duplicar, confirmar una sola vez, vencer, cancelar, el resultado
-- solo del servidor, quién ve qué y el resumen del administrador. Contra Postgres real (supabase/tests/run.sh). Autónomo.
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

\set adm 'ad000000-0000-0000-0000-000000000001'
\set laura 'ad000000-0000-0000-0000-000000000002'
\set pedro 'ad000000-0000-0000-0000-000000000003'
\set pid 'ad000000-0000-0000-0000-0000000000a1'
\set qid 'ad000000-0000-0000-0000-0000000000b1'
insert into auth.users (id, email) values (:'adm', 'ca-admin@x.co'), (:'laura', 'ca-laura@x.co'), (:'pedro', 'ca-pedro@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin CA'), (:'laura', 'advisor', 'Laura Asesora'), (:'pedro', 'advisor', 'Pedro Asesor');

create or replace function pg_temp.propose(uid uuid, kind text, target text, params jsonb, summary text default 'Registrar seguimiento de Ana Ruiz') returns text
language sql as $$ select pg_temp.q(uid, format('select craby_action_propose(%L, %L, %L::jsonb, %L)::text', kind, target, params, summary)) $$;

-- ---------- Apagado y validaciones ----------
select pg_temp.ok(pg_temp.err(:'laura', format($$select craby_action_propose('prospect_take', %L, '{}'::jsonb, 'Tomar a Ana')$$, :'pid')) = 'copilot_off',
  'P1. con Copiloto apagado no se prepara nada');
select pg_temp.q(:'adm', $$select save_ai_settings(true, 40, '')::text$$) as _ \gset
select pg_temp.ok(pg_temp.err(:'laura', format($$select craby_action_propose('borrar_todo', %L, '{}'::jsonb, 'x')$$, :'pid')) = 'invalid_data', 'P2. solo acciones conocidas');
select pg_temp.ok(pg_temp.err(:'laura', format($$select craby_action_propose('prospect_take', %L, '[]'::jsonb, 'x')$$, :'pid')) = 'invalid_data', 'P3. los datos son un objeto');
select pg_temp.ok(pg_temp.err(:'laura', format($$select craby_action_propose('prospect_take', %L, '{}'::jsonb, '  ')$$, :'pid')) = 'invalid_data', 'P4. con su resumen');
select pg_temp.ok(pg_temp.err(:'laura', format($$select craby_action_propose('prospect_assign', %L, '{"owner":"x"}'::jsonb, 'Asignar a Pedro')$$, :'pid')) = 'forbidden',
  'P5. reasignar un potencial es del administrador (como en el panel)');
select pg_temp.ok(pg_temp.err(null, format($$select craby_action_propose('prospect_take', %L, '{}'::jsonb, 'x')$$, :'pid')) = 'forbidden', 'P6. sin rol, nada');

-- ---------- Preparar sin duplicar ----------
select pg_temp.propose(:'laura', 'prospect_followup', :'pid', '{"next":"2026-12-01","note":"Le envié precios"}') as a1 \gset
select pg_temp.ok((:'a1'::jsonb ->> 'reused')::boolean is false and (:'a1'::jsonb ->> 'expires_at')::timestamptz between now() + interval '14 minutes' and now() + interval '16 minutes',
  'D1. preparada: vence en 15 minutos');
select pg_temp.ok((select status = 'pending' and user_id = :'laura' and summary = 'Registrar seguimiento de Ana Ruiz' from craby_actions where id = (:'a1'::jsonb ->> 'id')::uuid),
  'D2. queda pendiente, a nombre de quien la preparó');
select pg_temp.propose(:'laura', 'prospect_followup', :'pid', '{"note":"Le envié precios","next":"2026-12-01"}') as a2 \gset
select pg_temp.ok((:'a2'::jsonb ->> 'id') = (:'a1'::jsonb ->> 'id') and (:'a2'::jsonb ->> 'reused')::boolean, 'D3. la misma acción pendiente no se duplica');
select pg_temp.propose(:'laura', 'prospect_followup', :'pid', '{"next":"2026-12-02","note":"Le envié precios"}') as a3 \gset
select pg_temp.ok((:'a3'::jsonb ->> 'id') <> (:'a1'::jsonb ->> 'id'), 'D4. con otros datos es otra acción');
select pg_temp.propose(:'pedro', 'prospect_followup', :'pid', '{"next":"2026-12-01","note":"Le envié precios"}') as a4 \gset
select pg_temp.ok((:'a4'::jsonb ->> 'id') <> (:'a1'::jsonb ->> 'id'), 'D5. (y de otra persona también)');

-- ---------- Confirmar una sola vez ----------
select pg_temp.ok(pg_temp.err(:'pedro', format('select craby_action_claim(%L)', :'a1'::jsonb ->> 'id')) = 'not_found', 'C1. solo quien la preparó la confirma');
select pg_temp.q(:'laura', format('select craby_action_claim(%L)::text', :'a1'::jsonb ->> 'id')) as c1 \gset
select pg_temp.ok(:'c1'::jsonb @> format('{"kind": "prospect_followup", "target_id": "%s", "params": {"next": "2026-12-01", "note": "Le envié precios"}}', :'pid')::jsonb,
  'C2. al confirmar trae qué hacer');
select pg_temp.ok((select status = 'executing' and decided_at is not null from craby_actions where id = (:'a1'::jsonb ->> 'id')::uuid), 'C3. queda «en curso»');
select pg_temp.ok(pg_temp.err(:'laura', format('select craby_action_claim(%L)', :'a1'::jsonb ->> 'id')) = 'action_used', 'C4. un segundo clic no la ejecuta otra vez');
select pg_temp.propose(:'laura', 'prospect_followup', :'pid', '{"next":"2026-12-01","note":"Le envié precios"}') as a5 \gset
select pg_temp.ok((:'a5'::jsonb ->> 'id') <> (:'a1'::jsonb ->> 'id'), 'C5. ya confirmada: se puede preparar otra igual');

-- ---------- El resultado: solo el servidor ----------
select pg_temp.ok(pg_temp.err(:'laura', format($$select craby_action_finish(%L, true)$$, :'a1'::jsonb ->> 'id')) like 'permission denied%', 'R1. el resultado lo anota solo el servidor');
select craby_action_finish((:'a1'::jsonb ->> 'id')::uuid, true, '{"message":"Seguimiento registrado"}'::jsonb);
select pg_temp.ok((select status = 'done' and finished_at is not null and result ->> 'message' = 'Seguimiento registrado' and error is null from craby_actions where id = (:'a1'::jsonb ->> 'id')::uuid),
  'R2. hecha, con su resultado');
select craby_action_finish((:'a1'::jsonb ->> 'id')::uuid, false, null, 'otro');
select pg_temp.ok((select status from craby_actions where id = (:'a1'::jsonb ->> 'id')::uuid) = 'done', 'R3. una terminada no se reescribe');
select pg_temp.q(:'laura', format('select craby_action_claim(%L)::text', :'a3'::jsonb ->> 'id')) as _ \gset
select craby_action_finish((:'a3'::jsonb ->> 'id')::uuid, false, null, 'invalid_date');
select pg_temp.ok((select status = 'failed' and error = 'invalid_date' from craby_actions where id = (:'a3'::jsonb ->> 'id')::uuid), 'R4. si falló, queda el porqué');

-- ---------- Vencer y cancelar ----------
update craby_actions set expires_at = now() - interval '1 second' where id = (:'a5'::jsonb ->> 'id')::uuid;
select pg_temp.ok(pg_temp.err(:'laura', format('select craby_action_claim(%L)', :'a5'::jsonb ->> 'id')) = 'action_expired', 'V1. vencida (15 min): ya no se confirma');
select pg_temp.ok(pg_temp.err(:'laura', format('select craby_action_cancel(%L)', :'a4'::jsonb ->> 'id')) = 'not_found', 'V2. solo quien la preparó la cancela');
select pg_temp.q(:'pedro', format('select craby_action_cancel(%L)::text', :'a4'::jsonb ->> 'id')) as _ \gset
select pg_temp.ok((select status from craby_actions where id = (:'a4'::jsonb ->> 'id')::uuid) = 'cancelled', 'V3. cancelada');
select pg_temp.ok(pg_temp.err(:'pedro', format('select craby_action_claim(%L)', :'a4'::jsonb ->> 'id')) = 'action_used'
  and pg_temp.err(:'pedro', format('select craby_action_cancel(%L)', :'a4'::jsonb ->> 'id')) = 'action_used', 'V4. una cancelada no se confirma ni se vuelve a cancelar');

-- ---------- Quién ve qué ----------
select pg_temp.ok(pg_temp.q(:'pedro', 'select count(*)::text from craby_actions') = '1', 'W1. el asesor ve solo las suyas');
select pg_temp.ok(pg_temp.q(:'adm', 'select count(*)::text from craby_actions') = '4', 'W2. el administrador ve todas');
select pg_temp.ok(pg_temp.err(:'laura', format($$update craby_actions set status = 'done' where id = %L$$, :'a5'::jsonb ->> 'id')) like 'permission denied%'
  and pg_temp.err(:'laura', $$insert into craby_actions (user_id, kind, target_id, summary) values (auth.uid(), 'prospect_take', gen_random_uuid(), 'x')$$) like 'permission denied%',
  'W3. nadie las cambia directo: solo por las funciones');
select pg_temp.ok(not has_function_privilege('anon', 'craby_action_propose(text, uuid, jsonb, text, text)', 'execute')
  and not has_function_privilege('anon', 'craby_action_claim(uuid)', 'execute'), 'W4. sin sesión, nada');

-- ---------- Resumen del administrador ----------
select pg_temp.q(:'adm', 'select craby_actions_recent(10)::text') as rc \gset
select pg_temp.ok(:'rc'::jsonb -> 'counts' = '{"done": 1, "failed": 1, "cancelled": 1, "expired": 1, "pending": 0}'::jsonb, 'A1. las cuentas del mes (la vencida cuenta como vencida)');
select pg_temp.ok(jsonb_array_length(:'rc'::jsonb -> 'rows') = 4 and exists (select 1 from jsonb_array_elements(:'rc'::jsonb -> 'rows') r
                     where r ->> 'user' = 'Laura Asesora' and r ->> 'status' = 'failed' and r ->> 'error' = 'invalid_date'), 'A2. las últimas, con quién y cómo salieron');
select pg_temp.q(:'laura', format('select craby_action_claim(%L)::text', (pg_temp.propose(:'laura', 'prospect_take', :'pid', '{}'))::jsonb ->> 'id')) as stuck \gset
update craby_actions set decided_at = now() - interval '4 minutes' where id = (:'stuck'::jsonb ->> 'id')::uuid;
select pg_temp.ok(exists (select 1 from jsonb_array_elements(pg_temp.q(:'adm', 'select craby_actions_recent(10)::text')::jsonb -> 'rows') r
                     where r ->> 'id' = :'stuck'::jsonb ->> 'id' and r ->> 'status' = 'unknown'), 'A3. una «en curso» que no terminó se ve como «sin resultado»');
select pg_temp.ok(pg_temp.err(:'laura', 'select craby_actions_recent(10)') = 'forbidden', 'A4. el resumen es del administrador');

-- ---------- Tope por hora ----------
insert into craby_actions (user_id, kind, target_id, summary) select :'pedro', 'prospect_take', gen_random_uuid(), 'x' from generate_series(1, 59);
select pg_temp.ok(pg_temp.err(:'pedro', format($$select craby_action_propose('prospect_take', %L, '{}'::jsonb, 'Tomar a Ana')$$, :'qid')) = 'too_many_actions',
  'T1. máximo 60 acciones por persona por hora');
