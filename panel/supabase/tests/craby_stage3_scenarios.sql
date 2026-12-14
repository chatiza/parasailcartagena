-- Pruebas de Copiloto · Etapa 3: el tipo de acción «platform_op» (un cambio del panel, con o sin registro de destino) y las TAREAS
-- (crear, asignar, ligar a una reserva o a un potencial que se pueda ver, hecha / otra vez pendiente, borrar, la lista y quién ve qué).
-- Contra Postgres real (supabase/tests/run.sh). Autónomo.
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

\set adm 'c3000000-0000-0000-0000-000000000001'
\set laura 'c3000000-0000-0000-0000-000000000002'
\set pedro 'c3000000-0000-0000-0000-000000000003'
\set oper 'c3000000-0000-0000-0000-000000000004'
\set ines 'c3000000-0000-0000-0000-000000000005'
\set provx 'c3100000-0000-0000-0000-000000000001'
insert into auth.users (id, email) values (:'adm', 'e3-admin@x.co'), (:'laura', 'e3-laura@x.co'), (:'pedro', 'e3-pedro@x.co'), (:'oper', 'e3-oper@x.co'), (:'ines', 'e3-ines@x.co');
insert into providers (id, name) values (:'provx', 'Operador X');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Jefe E3'), (:'laura', 'advisor', 'Laura Vende'), (:'pedro', 'advisor', 'Pedro Vende');
insert into staff (user_id, role, full_name, provider_id) values (:'oper', 'provider', 'Operación E3', :'provx');
insert into staff (user_id, role, full_name, active) values (:'ines', 'advisor', 'Inés (ya no está)', false);

-- Una venta de Laura y una de Pedro; un potencial de Laura y uno sin dueño.
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Lia', 'Cliente', '3001000002', null, 'Tour Laura', current_date + 1, '08:00', null, 'Hotel L', 2, 300000, 0, 50000, 'efectivo')::text$$) as s_lau \gset
select pg_temp.q(:'pedro', $$select create_manual_sale('call', 'Pía', 'Cliente', '3001000003', null, 'Tour Pedro', current_date + 2, null, null, null, 1, 200000, 0, 0, null)::text$$) as s_ped \gset
select (upsert_superchat_prospect('ct_e3a', 'Pot Laura', '+573002000002', null, 'Velero', current_date + 10, 2, null, null)->>'id') as p_lau \gset
select (upsert_superchat_prospect('ct_e3b', 'Pot Libre', '+573002000003', null, 'Velero', current_date + 10, 2, null, null)->>'id') as p_free \gset
update prospects set owner_id = :'laura' where id = :'p_lau';

-- ---------- Acciones: «platform_op» ----------
select pg_temp.q(:'adm', $$select save_ai_settings(true, 40, '')::text$$) as _ \gset
select pg_temp.q(:'laura', $$select craby_action_propose('platform_op', null, '{"op":"report_payment","args":{"p_amount":50000}}'::jsonb, 'Registrar un abono', 'panel')::text$$) as a1 \gset
select pg_temp.ok((select kind = 'platform_op' and target_id is null and status = 'pending' and user_id = :'laura' from craby_actions where id = (:'a1'::jsonb ->> 'id')::uuid),
  'A1. un cambio del panel sin registro de destino (p. ej. una venta nueva) queda pendiente');
select pg_temp.q(:'laura', $$select craby_action_propose('platform_op', null, '{"args":{"p_amount":50000},"op":"report_payment"}'::jsonb, 'Registrar un abono', 'panel')::text$$) as a2 \gset
select pg_temp.ok((:'a2'::jsonb ->> 'id') = (:'a1'::jsonb ->> 'id') and (:'a2'::jsonb ->> 'reused')::boolean, 'A2. sin destino también se reutiliza la misma pendiente (no se duplica)');
select pg_temp.q(:'laura', format($$select craby_action_propose('platform_op', %L, '{"op":"set_attendance","args":{"p_status":"attended"}}'::jsonb, 'Llegó', 'telegram')::text$$, :'s_lau')) as a3 \gset
select pg_temp.ok((select target_id = :'s_lau'::uuid and channel = 'telegram' from craby_actions where id = (:'a3'::jsonb ->> 'id')::uuid), 'A3. con su registro de destino y su canal');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_action_propose('platform_op', null, '{"args":{}}'::jsonb, 'x')$$) = 'invalid_data', 'A4. un cambio del panel dice qué operación es');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_action_propose('platform_op', null, '{"op":"DROP TABLE","args":{}}'::jsonb, 'x')$$) = 'invalid_data', 'A5. el nombre de la operación es solo letras y _');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_action_propose('platform_op', null, '{"op":"set_attendance","args":[]}'::jsonb, 'x')$$) = 'invalid_data', 'A6. sus datos son un objeto');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_action_propose('prospect_take', null, '{}'::jsonb, 'Tomar')$$) = 'invalid_data', 'A7. las acciones de antes siguen exigiendo su registro de destino');
select pg_temp.ok(pg_temp.err(:'oper', $$select craby_action_propose('platform_op', null, '{"op":"set_attendance","args":{}}'::jsonb, 'x')$$) = 'forbidden', 'A8. el proveedor no usa Copiloto');
select pg_temp.ok(pg_temp.err(null, $$insert into craby_actions (user_id, kind, params, summary) values ('c3000000-0000-0000-0000-000000000002', 'prospect_take', '{}', 'x')$$) like 'permission denied%',
  'A9. nadie escribe en la tabla directamente');
select pg_temp.q(:'laura', format('select craby_action_claim(%L)::text', :'a1'::jsonb ->> 'id')) as c1 \gset
select pg_temp.ok((:'c1'::jsonb ->> 'target_id') is null and (:'c1'::jsonb -> 'params' ->> 'op') = 'report_payment', 'A10. al confirmar, el servidor recibe la operación y sus datos');
select pg_temp.ok(pg_temp.err(:'laura', format('select craby_action_claim(%L)', :'a1'::jsonb ->> 'id')) = 'action_used', 'A11. y una sola vez');

-- ---------- Tareas: crear ----------
select pg_temp.q(:'laura', format($$select craby_task_add('Llamar a Lia para cobrar el saldo', current_date + 1, null, %L, null)::text$$, :'s_lau')) as t1 \gset
select pg_temp.ok((select user_id = :'laura' and created_by = :'laura' and booking_id = :'s_lau'::uuid and done_at is null from craby_tasks where id = :'t1'), 'T1. el asesor crea su tarea, ligada a su venta');
select pg_temp.ok(pg_temp.err(:'laura', format($$select craby_task_add('Cobrar a Pía', current_date, null, %L, null)$$, :'s_ped')) = 'forbidden', 'T2. no puede ligar una venta que no es suya');
select pg_temp.ok(pg_temp.err(:'laura', format($$select craby_task_add('Escribirle', current_date, null, null, %L)$$, :'p_free')) = 'not_found', 'T3. ni un potencial que no tiene a cargo');
select pg_temp.q(:'laura', format($$select craby_task_add('  Escribirle   a Pot  ', current_date, null, null, %L)::text$$, :'p_lau')) as t2 \gset
select pg_temp.ok((select text = 'Escribirle a Pot' and prospect_id = :'p_lau'::uuid from craby_tasks where id = :'t2'), 'T4. su potencial sí (y el texto queda limpio)');
select pg_temp.ok(pg_temp.err(:'laura', format($$select craby_task_add('Ayudar', current_date, %L, null, null)$$, :'pedro')) = 'forbidden', 'T5. el asesor no le asigna tareas a otros');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_task_add('ok', current_date, null, null, null)$$) = 'invalid_text', 'T6. el texto tiene al menos 3 letras');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_task_add('Algo pasado', current_date - 1, null, null, null)$$) = 'invalid_date', 'T7. no en el pasado');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_task_add('Algo lejano', current_date + 400, null, null, null)$$) = 'invalid_date', 'T8. hasta un año adelante');
select pg_temp.ok(pg_temp.err(:'oper', $$select craby_task_add('Revisar', current_date, null, null, null)$$) = 'forbidden', 'T9. el proveedor no tiene tareas');
select pg_temp.q(:'adm', format($$select craby_task_add('Confirmar transporte de Pía', current_date, %L, %L, null)::text$$, :'pedro', :'s_ped')) as t3 \gset
select pg_temp.ok((select user_id = :'pedro' and created_by = :'adm' from craby_tasks where id = :'t3'), 'T10. el administrador le asigna una tarea a Pedro');
select pg_temp.ok(pg_temp.err(:'adm', format($$select craby_task_add('Algo', current_date, %L, null, null)$$, :'ines')) = 'user_not_found', 'T11. no a alguien inactivo');
select pg_temp.ok(pg_temp.err(:'adm', format($$select craby_task_add('Algo', current_date, %L, null, null)$$, :'oper')) = 'user_not_found', 'T12. ni a alguien fuera del equipo comercial');
select pg_temp.q(:'adm', format($$select craby_task_add('Llamar a Pía (vista de Laura)', current_date, %L, %L, null)::text$$, :'laura', :'s_ped')) as t4 \gset

-- ---------- Tareas: quién ve qué ----------
select pg_temp.ok(pg_temp.q(:'laura', 'select count(*)::text from craby_tasks') = '3', 'V1. Laura ve las suyas (y la que le asignaron)');
select pg_temp.ok(pg_temp.q(:'pedro', 'select count(*)::text from craby_tasks') = '1', 'V2. Pedro solo la suya');
select pg_temp.ok(pg_temp.q(:'adm', 'select count(*)::text from craby_tasks') = '4', 'V3. el administrador todas');
select pg_temp.ok(pg_temp.q(:'oper', 'select count(*)::text from craby_tasks') = '0', 'V4. el proveedor ninguna');
select pg_temp.q(:'laura', $$select craby_tasks_list('mine', false)::text$$) as l1 \gset
select pg_temp.ok((:'l1'::jsonb ->> 'open')::int = 3 and (:'l1'::jsonb ->> 'due')::int = 2 and (:'l1'::jsonb ->> 'late')::int = 0, 'L1. la lista de Laura: 3 abiertas, 2 para hoy');
select pg_temp.ok((:'l1'::jsonb -> 'rows' -> 0 ->> 'due_date') = current_date::text and (:'l1'::jsonb -> 'rows' -> 2 ->> 'due_date') = (current_date + 1)::text, 'L2. ordenadas por fecha');
select pg_temp.ok((select x ->> 'booking_label' like 'Lia Cliente · %' from jsonb_array_elements(:'l1'::jsonb -> 'rows') x where x ->> 'id' = :'t1'), 'L3. con el nombre de su reserva');
select pg_temp.ok((select x ->> 'booking_label' is null and x ->> 'created_by_name' = 'Jefe E3' from jsonb_array_elements(:'l1'::jsonb -> 'rows') x where x ->> 'id' = :'t4'),
  'L4. una reserva ajena ligada por el administrador no destapa el nombre del cliente');
select pg_temp.ok((select x ->> 'prospect_label' = 'Pot Laura' from jsonb_array_elements(:'l1'::jsonb -> 'rows') x where x ->> 'id' = :'t2'), 'L5. y su potencial con su nombre');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_tasks_list('team', false)$$) = 'forbidden', 'L6. las del equipo son del administrador');
select pg_temp.q(:'adm', $$select craby_tasks_list('team', false)::text$$) as l2 \gset
select pg_temp.ok((:'l2'::jsonb ->> 'open')::int = 4, 'L7. el administrador ve las del equipo');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_tasks_list('todas', false)$$) = 'invalid_data', 'L8. alcance válido');

-- ---------- Tareas: hecha, otra vez pendiente y borrar ----------
select pg_temp.ok(pg_temp.err(:'pedro', format('select craby_task_done(%L, true)', :'t1')) = 'not_found', 'H1. Pedro no marca las de Laura');
select pg_temp.q(:'laura', format('select craby_task_done(%L, true)::text', :'t1')) as _ \gset
select pg_temp.ok((select done_at is not null and done_by = :'laura' from craby_tasks where id = :'t1'), 'H2. Laura la marca hecha');
select pg_temp.ok(pg_temp.err(:'laura', format('select craby_task_done(%L, true)', :'t1')) = 'already_done', 'H3. no dos veces');
select pg_temp.ok((pg_temp.q(:'laura', $$select craby_tasks_list('mine', false)::text$$)::jsonb ->> 'open')::int = 2, 'H4. ya no cuenta como abierta');
select pg_temp.ok(jsonb_array_length(pg_temp.q(:'laura', $$select craby_tasks_list('mine', true)::text$$)::jsonb -> 'rows') = 3, 'H5. con las hechas recientes, sale al final');
select pg_temp.q(:'laura', format('select craby_task_done(%L, false)::text', :'t1')) as _ \gset
select pg_temp.ok((select done_at is null and done_by is null from craby_tasks where id = :'t1'), 'H6. pendiente otra vez');
select pg_temp.ok(pg_temp.err(:'laura', format('select craby_task_done(%L, false)', :'t1')) = 'not_done', 'H7. (si no estaba hecha, no)');
select pg_temp.q(:'pedro', format('select craby_task_done(%L, true)::text', :'t3')) as _ \gset
select pg_temp.ok((select done_by = :'pedro' from craby_tasks where id = :'t3'), 'H8. Pedro marca hecha la que le asignaron');
select pg_temp.ok(pg_temp.err(:'pedro', format('select craby_task_delete(%L)', :'t3')) = 'not_found', 'H9. pero no la borra (la creó el administrador)');
select pg_temp.ok(pg_temp.err(:'pedro', format('select craby_task_delete(%L)', :'t1')) = 'not_found', 'H10. ni una de Laura');
select pg_temp.q(:'laura', format('select craby_task_delete(%L)::text', :'t2')) as _ \gset
select pg_temp.ok(not exists (select 1 from craby_tasks where id = :'t2'), 'H11. Laura borra la que creó');
select pg_temp.q(:'adm', format('select craby_task_delete(%L)::text', :'t3')) as _ \gset
select pg_temp.ok(not exists (select 1 from craby_tasks where id = :'t3'), 'H12. el administrador borra cualquiera');

-- ---------- Lo ligado puede desaparecer sin borrar la tarea ----------
delete from craby_tasks where id <> :'t1';
select pg_temp.ok((select count(*) from craby_tasks) = 1, 'Z1. queda una tarea');
select pg_temp.ok(pg_temp.err(:'laura', format($$update craby_tasks set text = 'hackeada' where id = %L$$, :'t1')) like 'permission denied%', 'Z2. nadie la edita por fuera de las funciones');
