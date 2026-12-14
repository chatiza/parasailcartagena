-- Pruebas del RADAR DE CHATS de Copiloto: sin responder, me dejaron en visto, en Cartagena y llegan; los que se fueron no salen; dueño por correo,
-- permisos y descartar. Contra Postgres real (supabase/tests/run.sh). Autónomo.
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

\set adm 'ac000000-0000-0000-0000-000000000001'
\set laura 'ac000000-0000-0000-0000-000000000002'
\set pedro 'ac000000-0000-0000-0000-000000000003'
\set vend 'ac000000-0000-0000-0000-000000000004'
insert into auth.users (id, email) values (:'adm', 'jefe@parasail.co'), (:'laura', 'laura@parasail.co'), (:'pedro', 'pedro@parasail.co'), (:'vend', 'vend@parasail.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin'), (:'laura', 'advisor', 'Laura Asesora'), (:'pedro', 'advisor', 'Pedro Asesor');

-- ---------- Del servidor: sembrar desde superchat_leads ----------
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at) values
  ('ct_a', 'cv_a', 'mc_x', '3000000001', now() - interval '2 days'),
  ('ct_b', 'cv_b', 'mc_x', '3000000002', now() - interval '3 days'),
  ('ct_c', 'cv_c', 'mc_x', '3000000003', now() - interval '5 days'),
  ('ct_d', 'cv_d', 'mc_x', '3000000004', now() - interval '6 days'),
  ('ct_e', 'cv_e', 'mc_x', '3000000005', now() - interval '8 days'),
  ('ct_f', 'cv_f', 'mc_x', '3000000006', now() - interval '9 days'),
  ('ct_g', 'cv_g', 'mc_x', '3000000007', now() - interval '10 days'),
  ('ct_viejo', 'cv_viejo', 'mc_x', '3000000008', now() - interval '200 days');
select chat_radar_seed(45) as seeded \gset
select pg_temp.ok(:seeded = 7, 'S1. siembra las conversaciones de la línea de los últimos 45 días (no la vieja)');
select chat_radar_seed(45) as seeded2 \gset
select pg_temp.ok(:seeded2 = 0, 'S2. sembrar otra vez no duplica');
select pg_temp.ok((select count(*) from chat_radar_due(50)) = 7, 'S3. todas quedan por leer');

-- Lo que dejaría la lectura de Superchat + la IA.
update chat_radar set scanned_at = now(), dirty = false, name = 'Ana', assignee_email = 'LAURA@parasail.co',
  last_in_at = now() - interval '5 hours', last_out_at = now() - interval '6 hours', last_at = now() - interval '5 hours', last_dir = 'in',
  classified_for = now() - interval '5 hours', intent = 'alta', arrival = current_date + 2, departure = current_date + 6, pax = 4, summary = 'Quiere el velero'
 where conversation_id = 'cv_a';  -- sin responder + llega pronto (Laura)
update chat_radar set scanned_at = now(), dirty = false, name = 'Beto', assignee_email = 'pedro@parasail.co',
  last_in_at = now() - interval '3 days', last_out_at = now() - interval '2 days', last_at = now() - interval '2 days', last_dir = 'out',
  classified_for = now() - interval '2 days', intent = 'media', arrival = current_date - 1, departure = current_date + 3, pax = 2
 where conversation_id = 'cv_b';  -- me dejó en visto + en Cartagena (Pedro)
update chat_radar set scanned_at = now(), dirty = false, name = 'Caro',
  last_in_at = now() - interval '6 days', last_out_at = now() - interval '5 days', last_at = now() - interval '5 days', last_dir = 'out',
  classified_for = now() - interval '5 days', intent = 'alta', arrival = current_date - 10, departure = current_date - 3
 where conversation_id = 'cv_c';  -- ya se fue
update chat_radar set scanned_at = now(), dirty = false, name = 'Dani',
  last_in_at = now() - interval '1 day', last_out_at = now() - interval '2 days', last_at = now() - interval '1 day', last_dir = 'in',
  classified_for = now() - interval '1 day', intent = 'ninguna'
 where conversation_id = 'cv_d';  -- sin interés
update chat_radar set scanned_at = now(), dirty = false, name = 'Eli',
  last_in_at = now() - interval '2 days', last_out_at = now() - interval '1 day', last_at = now() - interval '1 day', last_dir = 'out',
  classified_for = now() - interval '1 day', intent = 'alta', bought = true
 where conversation_id = 'cv_e';  -- ya compró
update chat_radar set scanned_at = now(), dirty = false, name = 'Fer',
  last_in_at = now() - interval '30 minutes', last_out_at = now() - interval '2 hours', last_at = now() - interval '30 minutes', last_dir = 'in'
 where conversation_id = 'cv_f';  -- escribió hace media hora: aún no cuenta como sin responder (2 h)
update chat_radar set scanned_at = now(), dirty = false, name = 'Gina',
  last_in_at = now() - interval '4 days', last_out_at = now() - interval '3 days', last_at = now() - interval '3 days', last_dir = 'out',
  classified_for = now() - interval '3 days', intent = 'baja'
 where conversation_id = 'cv_g';  -- me dejó en visto pero con interés bajo: no

select pg_temp.ok((select owner_id from chat_radar where conversation_id = 'cv_a') = :'laura', 'D1. el dueño sale del correo del asignado en Superchat');
select pg_temp.ok((select count(*) from chat_radar_due(50) where conversation_id = 'cv_f') = 1, 'D2. leída pero sin la IA al día: vuelve a la lista');
select pg_temp.ok((select count(*) from chat_radar_due(50, false) where conversation_id = 'cv_f') = 0, 'D3. con la IA apagada no se relee en cada vuelta');

-- ---------- La lista (administrador) ----------
create or replace function pg_temp.names(uid uuid, b text, h int default 2) returns text language sql as $$
  select pg_temp.q(uid, format($q$select string_agg(x->>'name', ',' order by x->>'name') from jsonb_array_elements(chat_radar_list(%L, 7, %s, 40)->'rows') x$q$, b, h)) $$;
select pg_temp.ok(pg_temp.names(:'adm', 'todos') = 'Ana,Beto', 'L1. todos: solo los que pueden comprar (no los que se fueron, compraron, sin interés o interés bajo)');
select pg_temp.ok(pg_temp.names(:'adm', 'sin_responder') = 'Ana', 'L2. sin responder: el cliente escribió de último hace más de 2 h');
select pg_temp.ok(pg_temp.names(:'adm', 'sin_responder', 0) = 'Ana,Fer', 'L3. con 0 horas también entra el de hace media hora');
select pg_temp.ok(pg_temp.names(:'adm', 'me_dejaron') = 'Beto', 'L4. me dejaron en visto: escribimos de último y no contestó');
update chat_radar set intent = null, classified_for = null where conversation_id = 'cv_g';
select pg_temp.ok(pg_temp.names(:'adm', 'me_dejaron') = 'Beto', 'L4b. un chat que la IA aún no lee no cuenta como «te dejó en visto»');
update chat_radar set intent = 'baja', classified_for = now() - interval '3 days' where conversation_id = 'cv_g';
select pg_temp.ok(pg_temp.names(:'adm', 'en_la_isla') = 'Beto', 'L5. en Cartagena: entre la llegada y la salida');
select pg_temp.ok(pg_temp.names(:'adm', 'llegan') = 'Ana', 'L6. llegan: en los próximos 7 días');
select pg_temp.q(:'adm', $q$select chat_radar_list('todos')::text$q$)::jsonb as lst \gset
select pg_temp.ok((:'lst'::jsonb->'counts'->>'sin_responder')::int = 1 and (:'lst'::jsonb->'counts'->>'me_dejaron')::int = 1
  and (:'lst'::jsonb->'rows'->0->>'name') = 'Ana' and (:'lst'::jsonb->'rows'->0->>'owner') = 'Laura Asesora'
  and (:'lst'::jsonb->'rows'->0->>'window_open')::boolean = true and (:'lst'::jsonb->'rows'->1->>'window_open')::boolean = false,
  'L7. conteos, prioridad (el sin responder primero), dueño y ventana de 24 h');

-- ---------- Permisos por asesor ----------
select pg_temp.ok(pg_temp.names(:'laura', 'todos') = 'Ana', 'A1. Laura ve lo suyo, no lo de Pedro');
select pg_temp.ok(pg_temp.names(:'laura', 'sin_responder', 0) = 'Ana' and pg_temp.names(:'adm', 'sin_responder', 0) = 'Ana,Fer', 'A1b. lo que no tiene asesor (Fer) lo ve solo el administrador');
select pg_temp.ok(pg_temp.names(:'pedro', 'todos') = 'Beto', 'A2. Pedro ve lo suyo');
select pg_temp.ok(pg_temp.err(:'vend', $$select chat_radar_list('todos')$$) like '%forbidden%', 'A3. alguien que no es del equipo de ventas no ve nada');
select pg_temp.ok(pg_temp.err(:'adm', 'select count(*) from chat_radar') like 'permission denied%', 'A4. nadie lee la tabla directo');
select pg_temp.ok(pg_temp.err(:'adm', 'select chat_radar_seed(5)') like 'permission denied%', 'A5. sembrar es solo del servidor');
select pg_temp.ok(pg_temp.err(:'adm', $$select chat_radar_mark('cv_a', null, 'in', now())$$) like 'permission denied%', 'A6. marcar es solo del servidor');
select pg_temp.ok(pg_temp.err(:'adm', $$select chat_radar_list('otra')$$) like '%invalid_data%', 'A7. un filtro desconocido se rechaza');

-- ---------- Descartar ----------
select pg_temp.ok(pg_temp.err(:'pedro', format('select chat_radar_dismiss(%L)', (select id from chat_radar where conversation_id = 'cv_a'))) like '%not_found%', 'X1. Pedro no puede descartar lo de Laura');
select pg_temp.q(:'laura', format('select chat_radar_dismiss(%L)::text', (select id from chat_radar where conversation_id = 'cv_a')))::jsonb as dis \gset
select pg_temp.ok((:'dis'::jsonb->>'conversation_id') = 'cv_a', 'X1b. devuelve la conversación para cerrarla en Superchat');
select pg_temp.ok(pg_temp.names(:'adm', 'todos') = 'Beto', 'X2. descartado: sale del radar');
select chat_radar_mark('cv_a', null, 'in', now()) as m1 \gset
select pg_temp.ok(:m1 = 1 and pg_temp.names(:'adm', 'sin_responder', 0) like '%Ana%', 'X3. si el cliente vuelve a escribir, vuelve al radar');
select pg_temp.ok((select dirty and last_dir = 'in' from chat_radar where conversation_id = 'cv_a'), 'X4. el aviso lo deja para leer ya y con el último en hablar');
select chat_radar_mark(null, '3000000002', 'out', now()) as m2 \gset
select pg_temp.ok(:m2 = 1 and (select last_dir = 'out' and dirty from chat_radar where conversation_id = 'cv_b'), 'X5. también por celular cuando el aviso no trae la conversación');

-- ---------- Limpieza: los que se fueron pierden el resumen y el nombre ----------
update chat_radar set dirty = false;
select chat_radar_purge() as purged \gset
select pg_temp.ok(:purged = 1 and (select archived and name is null and summary is null from chat_radar where conversation_id = 'cv_c'), 'C1. el que se fue queda archivado sin datos del cliente');
select pg_temp.ok((select not archived from chat_radar where conversation_id = 'cv_a'), 'C2. los demás siguen');
select pg_temp.ok((select count(*) from chat_radar_due(50) where conversation_id = 'cv_c') = 0, 'C3. el archivado no se vuelve a leer');

-- ---------- «Ya no importa» en Superchat: la etiqueta de «No compró» y el resultado del cierre ----------
select pg_temp.ok(pg_temp.q(:'laura', $$select chat_radar_settings_get()->>'lost_label_id'$$) is null, 'N1. sin etiqueta elegida todavía (el asesor la puede leer)');
select pg_temp.ok(pg_temp.err(:'laura', $$select chat_radar_set_label('la_NoCompro1', 'No compró')$$) like '%forbidden%', 'N2. solo el administrador elige la etiqueta');
select pg_temp.ok(pg_temp.err(:'adm', $$select chat_radar_set_label('xx', 'No compró')$$) like '%invalid_label%', 'N3. un id que no es de etiqueta se rechaza');
select pg_temp.q(:'adm', $$select chat_radar_set_label('la_NoCompro1', '❌ No compró')::text$$) as _ \gset
select pg_temp.ok(pg_temp.q(:'pedro', $$select chat_radar_settings_get()->>'lost_label_name'$$) = '❌ No compró', 'N4. queda guardada y todos la ven');
select pg_temp.q(:'adm', $$select chat_radar_set_label(null, 'x')::text$$) as _ \gset
select pg_temp.ok(pg_temp.q(:'adm', $$select coalesce(chat_radar_settings_get()->>'lost_label_id', 'ninguna')$$) = 'ninguna', 'N5. y se puede quitar');
select chat_radar_closed((select id from chat_radar where conversation_id = 'cv_b'), true, 'Cerrada en Superchat · sin etiquetas');
select pg_temp.ok((select closed_at is not null and close_result = 'Cerrada en Superchat · sin etiquetas' from chat_radar where conversation_id = 'cv_b'), 'N6. el servidor anota cómo salió el cierre');
select pg_temp.ok(pg_temp.err(:'adm', format('select chat_radar_closed(%L, true, %L)', (select id from chat_radar where conversation_id = 'cv_b'), 'x')) like 'permission denied%', 'N7. anotar el cierre es solo del servidor');
select pg_temp.ok(pg_temp.err(:'adm', 'select * from chat_radar_settings') like 'permission denied%', 'N8. nadie lee la configuración directo');
