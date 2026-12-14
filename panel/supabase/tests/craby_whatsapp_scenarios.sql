-- Pruebas de Copiloto EN WHATSAPP: vinculación con códigos de un solo uso, quién escribe, mensajes duplicados, memoria aislada por persona,
-- resúmenes programados con la ventana de 24 horas, ajustes y plantillas, revocar y el canal de las acciones.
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

-- Un error del servidor (llamada directa, sin sesión: así llama el servidor con su llave).
create or replace function pg_temp.claim(code text, wa text, name text) returns text language sql as $$ select craby_wa_link_claim(code, wa, name) ->> 'status' $$;
create or replace function pg_temp.serr(sql text) returns text language plpgsql as
$$ declare m text; begin begin execute sql; exception when others then m := sqlerrm; end; return m; end $$;


\set adm 'af000000-0000-0000-0000-000000000001'
\set laura 'af000000-0000-0000-0000-000000000002'
\set pedro 'af000000-0000-0000-0000-000000000003'
\set ines 'af000000-0000-0000-0000-000000000004'
insert into auth.users (id, email) values (:'adm', 'wa-jefe@x.co'), (:'laura', 'wa-laura@x.co'), (:'pedro', 'wa-pedro@x.co'), (:'ines', 'wa-ines@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Jaider Jefe'), (:'laura', 'advisor', 'Laura Asesora'), (:'pedro', 'advisor', 'Pedro Asesor');
insert into staff (user_id, role, full_name, active) values (:'ines', 'advisor', 'Inés (ya no está)', false);

-- ---------- Apagado y ajustes ----------
select pg_temp.ok((select not enabled and morning_at = '07:30' and evening_at = '19:00' and template_lang = 'es' and template_morning is null from craby_wa_settings),
  'A1. nace apagado, sin plantillas');
select pg_temp.ok(pg_temp.err(:'laura', 'select craby_wa_link_code()') = 'craby_wa_off', 'A2. apagado: no se pueden pedir códigos');
select pg_temp.ok(pg_temp.err(:'laura', $$select save_craby_wa_settings(true, true, '07:30', true, '19:00', null, null, 'es')$$) = 'forbidden', 'A3. los ajustes son del administrador');
select pg_temp.ok(pg_temp.err(:'adm', $$select save_craby_wa_settings(true, true, '7:30', true, '19:00', null, null, 'es')$$) = 'invalid_time', 'A4. horas como 07:30');
select pg_temp.ok(pg_temp.err(:'adm', $$select save_craby_wa_settings(true, true, '07:30', true, '19:00', 'Resumen Mañana', null, 'es')$$) = 'invalid_template_name', 'A5. nombre de plantilla como en Meta');
select pg_temp.ok(pg_temp.err(:'adm', $$select save_craby_wa_settings(true, true, '07:30', true, '19:00', null, null, 'español')$$) = 'invalid_template_name', 'A6. idioma como es o es_CO');
select pg_temp.q(:'adm', $$select save_craby_wa_settings(true, true, '07:30', true, '19:00', ' craby_resumen ', '', 'es_CO')::text$$) as _ \gset
select pg_temp.ok((select enabled and template_morning = 'craby_resumen' and template_evening is null and template_lang = 'es_CO' from craby_wa_settings),
  'A7. el administrador lo enciende; una plantilla vacía queda sin plantilla');
select pg_temp.ok(pg_temp.serr($$select craby_wa_set_number('+57 300', '0573', 'x')$$) = 'invalid_data', 'A8. el número tiene que ser válido');
select craby_wa_set_number('+57 300 111 2233', '573001112233', 'Copiloto Parasail Cartagena');
select pg_temp.ok(pg_temp.err(:'adm', $$select craby_wa_set_number('+1', '15550001111', 'x')$$) like 'permission denied%', 'A9. el número lo guarda solo el servidor');

-- ---------- Código para vincular ----------
select pg_temp.q(:'laura', 'select craby_wa_link_code()::text') as c1 \gset
select pg_temp.ok((:'c1'::jsonb ->> 'code') ~ '^[A-HJ-NP-Z2-9]{8}$' and (:'c1'::jsonb ->> 'phone_digits') = '573001112233'
  and (:'c1'::jsonb ->> 'expires_at')::timestamptz between now() + interval '9 minutes' and now() + interval '11 minutes', 'V1. código de 8 caracteres con el número de Copiloto, vence en 10 minutos');
select pg_temp.ok(not exists (select 1 from craby_wa_link_codes where code_hash = :'c1'::jsonb ->> 'code'), 'V2. solo se guarda su huella');
select pg_temp.q(:'laura', 'select craby_wa_link_code()::text') as c2 \gset
select pg_temp.ok(pg_temp.claim(:'c1'::jsonb ->> 'code', '573001000002', 'Laura') = 'invalid_code', 'V3. pedir otro reemplaza al anterior');
select pg_temp.ok(pg_temp.err(:'laura', format($$select craby_wa_link_claim(%L, '573001000002', 'Laura')$$, :'c2'::jsonb ->> 'code')) like 'permission denied%', 'V4. vincular lo hace solo el servidor');
select craby_wa_link_claim(lower(:'c2'::jsonb ->> 'code'), '573001000002', 'Lau') as l1 \gset
select pg_temp.ok(:'l1'::jsonb @> format('{"status": "ok", "user_id": "%s", "name": "Laura Asesora", "role": "advisor"}', :'laura')::jsonb
  and (select wa_id = '573001000002' and wa_name = 'Lau' and active and last_seen_at is not null from craby_wa_links where user_id = :'laura'), 'V5. el código correcto vincula su WhatsApp');
select pg_temp.ok(pg_temp.claim(:'c2'::jsonb ->> 'code', '573001000002', 'Laura') = 'invalid_code', 'V6. un código se usa una sola vez');
select pg_temp.q(:'pedro', 'select craby_wa_link_code()::text') as c3 \gset
update craby_wa_link_codes set expires_at = now() - interval '1 second' where user_id = :'pedro';
select pg_temp.ok(pg_temp.claim(:'c3'::jsonb ->> 'code', '573001000003', 'Pedro') = 'invalid_code', 'V7. un código vencido no sirve');
select pg_temp.q(:'pedro', 'select craby_wa_link_code()::text') as c4 \gset
select pg_temp.ok(pg_temp.claim(:'c4'::jsonb ->> 'code', '573001000002', 'Laura') = 'wa_in_use', 'V8. un WhatsApp es de una sola persona (no se suplanta)');
select craby_wa_link_claim(:'c4'::jsonb ->> 'code', '573001000003', 'Pedro') as _ \gset
select pg_temp.claim('AAAAAAAA', '573009999999', 'X') from generate_series(1, 5);
select pg_temp.q(:'adm', 'select craby_wa_link_code()::text') as c5 \gset
select pg_temp.ok(pg_temp.claim(:'c5'::jsonb ->> 'code', '573009999999', 'X') = 'too_many_attempts', 'V9. tras 5 códigos fallidos, ese WhatsApp queda frenado');
select craby_wa_link_claim(:'c5'::jsonb ->> 'code', '573001000001', 'Jefe') as _ \gset
select pg_temp.ok(pg_temp.serr($$select craby_wa_link_claim('X', '+57 300', 'X')$$) = 'invalid_data', 'V10. un WhatsApp inválido');
insert into craby_wa_link_codes (code_hash, user_id, expires_at) values (encode(sha256(convert_to('INES2345', 'UTF8')), 'hex'), :'ines', now() + interval '5 minutes');
select pg_temp.ok(pg_temp.claim('INES2345', '573001000004', 'Inés') = 'not_allowed', 'V11. alguien inactivo no se vincula');

-- ---------- Quién escribe ----------
select pg_temp.ok(craby_wa_identity('573000000000') = '{"status": "unlinked"}'::jsonb, 'I1. un WhatsApp sin vincular');
update craby_wa_links set last_seen_at = now() - interval '2 days' where user_id = :'laura';
select pg_temp.ok(craby_wa_identity('573001000002') @> format('{"status": "ok", "user_id": "%s", "email": "wa-laura@x.co", "role": "advisor", "wa_id": "573001000002"}', :'laura')::jsonb,
  'I2. la persona vinculada (con su correo, para consultar con sus permisos)');
select pg_temp.ok((select last_seen_at > now() - interval '1 minute' from craby_wa_links where user_id = :'laura'), 'I3. queda cuándo escribió (abre la ventana de 24 horas)');
update staff set active = false where user_id = :'pedro';
select pg_temp.ok(craby_wa_identity('573001000003') = '{"status": "not_allowed"}'::jsonb, 'I4. si sale del equipo, ya no puede');
update staff set active = true where user_id = :'pedro';
update craby_wa_settings set enabled = false;
select pg_temp.ok(craby_wa_identity('573001000002') = '{"status": "off"}'::jsonb, 'I5. apagado, nadie');
update craby_wa_settings set enabled = true;
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_wa_identity('573001000002')$$) like 'permission denied%', 'I6. saber quién es quién es solo del servidor');

-- ---------- Mensajes duplicados y memoria ----------
select pg_temp.ok(craby_wa_seen('wamid.A') and not craby_wa_seen('wamid.A') and craby_wa_seen('wamid.B'), 'D1. cada mensaje de WhatsApp se procesa una sola vez');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_wa_seen('wamid.C')$$) like 'permission denied%', 'D2. (solo el servidor)');
select craby_wa_remember(:'laura', 'user', '¿Cuántas reservas tenemos mañana?');
select craby_wa_remember(:'laura', 'assistant', 'Tenemos 12 reservas.');
select craby_wa_remember(:'pedro', 'user', 'Mensaje de Pedro');
select pg_temp.ok(craby_wa_history(:'laura', 12) = '[{"role": "user", "text": "¿Cuántas reservas tenemos mañana?"}, {"role": "assistant", "text": "Tenemos 12 reservas."}]'::jsonb
  and craby_wa_history(:'pedro', 12) = '[{"role": "user", "text": "Mensaje de Pedro"}]'::jsonb, 'M1. la memoria de cada quien, en orden y sin mezclarse');
select craby_wa_remember(:'laura', 'user', format('m%s', g)) from generate_series(1, 40) g;
select pg_temp.ok((select count(*) from craby_wa_messages where user_id = :'laura') = 30, 'M2. se guardan las últimas 30 líneas');
select craby_wa_forget(:'laura');
select pg_temp.ok(craby_wa_history(:'laura', 12) = '[]'::jsonb, 'M3. «nuevo» empieza de cero');
select pg_temp.ok(pg_temp.err(:'laura', format('select craby_wa_history(%L, 5)', :'pedro')) like 'permission denied%', 'M4. nadie lee la memoria de otro');

-- ---------- Resúmenes programados y la ventana de 24 horas ----------
-- El de la tarde, a una hora de ahora: un resumen «toca» desde su hora y por 3 horas, así que con la hora fija (19:00) N3 fallaba si
-- las pruebas corrían de 7 a 10 p. m. en Colombia. (+1 hora da la vuelta a medianoche sin problema: ahora − esa hora es −1 h o +23 h.)
update craby_wa_settings set morning_at = ((now() at time zone 'America/Bogota') - interval '1 second')::time,
                             evening_at = ((now() at time zone 'America/Bogota') + interval '1 hour')::time;
update craby_wa_links set last_seen_at = now() - interval '25 hours' where user_id = :'pedro';
select pg_temp.ok((select count(*) from craby_wa_notifications_due('morning')) = 3, 'N1. a la hora, a cada persona vinculada y activa');
select pg_temp.ok(exists (select 1 from craby_wa_notifications_due('morning') where user_id = :'laura' and window_open and template = 'craby_resumen' and template_lang = 'es_CO')
  and exists (select 1 from craby_wa_notifications_due('morning') where user_id = :'pedro' and not window_open),
  'N2. dice si la ventana de 24 horas sigue abierta y qué plantilla usar si no');
select pg_temp.ok(exists (select 1 from craby_wa_notifications_due('evening')) = false, 'N3. el cierre, a su hora (falta una hora: todavía no)');
update craby_wa_settings set evening_at = ((now() at time zone 'America/Bogota') - interval '1 second')::time;
select pg_temp.ok((select count(*) from craby_wa_notifications_due('evening')) = 3, 'N3b. (y a su hora sí)');
update craby_wa_settings set evening_at = ((now() at time zone 'America/Bogota') + interval '1 hour')::time;
select pg_temp.ok(craby_wa_notification_claim(:'laura', 'morning') and not craby_wa_notification_claim(:'laura', 'morning'), 'N4. se aparta una sola vez por persona y día');
select craby_wa_notification_done(:'laura', 'morning', 'sent', 'text') as n1 \gset
select craby_wa_notification_done(:'laura', 'morning', 'failed', null, 'x') as n2 \gset
select pg_temp.ok(:'n1'::boolean and not :'n2'::boolean and (select status = 'sent' and via = 'text' from craby_wa_notifications where user_id = :'laura' and kind = 'morning'),
  'N5. se anota cómo salió (texto o plantilla), una vez');
select pg_temp.ok(pg_temp.serr($$select craby_wa_notification_done('af000000-0000-0000-0000-000000000003', 'morning', 'sent', 'sms')$$) = 'invalid_data', 'N6. solo texto o plantilla');
select pg_temp.ok(not exists (select 1 from craby_wa_notifications_due('morning') where user_id = :'laura'), 'N7. ya enviado: no se repite');
select pg_temp.q(:'pedro', 'select craby_wa_set_my_notifications(false, true)::text') as _ \gset
select pg_temp.ok(not exists (select 1 from craby_wa_notifications_due('morning') where user_id = :'pedro'), 'N8. quien no lo quiere, no lo recibe');
select pg_temp.ok(pg_temp.err(:'laura', $$select * from craby_wa_notifications_due('morning')$$) like 'permission denied%', 'N9. (solo el servidor)');

-- ---------- La persona y el administrador ----------
select pg_temp.ok(pg_temp.q(:'pedro', 'select craby_wa_my_status()::text')::jsonb @> '{"enabled": true, "linked": true, "wa_id": "573001000003", "notify_morning": false, "phone_digits": "573001112233"}'::jsonb,
  'P1. cada quien ve su vínculo');
select pg_temp.ok(pg_temp.err(:'pedro', format('select craby_wa_unlink(%L)', :'laura')) = 'forbidden', 'P2. un asesor no desvincula a otro');
select pg_temp.q(:'adm', format('select craby_wa_unlink(%L)::text', :'laura')) as _ \gset
select pg_temp.ok(craby_wa_identity('573001000002') = '{"status": "revoked"}'::jsonb
  and exists (select 1 from audit_log where table_name = 'craby_wa_links' and record_id = :'laura'), 'P3. el administrador revoca (al instante y queda en Auditoría)');
select pg_temp.q(:'laura', 'select craby_wa_link_code()::text') as c6 \gset
select craby_wa_link_claim(:'c6'::jsonb ->> 'code', '573001000002', 'Lau') as _ \gset
select pg_temp.ok(craby_wa_identity('573001000002') ->> 'status' = 'ok', 'P4. con un código nuevo se vuelve a vincular');
select pg_temp.q(:'pedro', 'select craby_wa_unlink()::text') as _ \gset
select pg_temp.ok(pg_temp.err(:'pedro', 'select craby_wa_unlink()') = 'not_linked', 'P5. cada quien se desvincula; sin vínculo no hay nada que cambiar');
select pg_temp.q(:'adm', 'select craby_wa_admin_summary()::text') as sm \gset
select pg_temp.ok(:'sm'::jsonb -> 'settings' @> '{"enabled": true, "phone_digits": "573001112233", "template_morning": "craby_resumen"}'::jsonb
  and jsonb_array_length(:'sm'::jsonb -> 'links') = 3
  and (:'sm'::jsonb -> 'notifications_7d') @> '{"sent": 1, "failed": 0, "template": 0}'::jsonb, 'P6. el administrador ve ajustes, vinculados y actividad');
select pg_temp.ok(pg_temp.err(:'laura', 'select craby_wa_admin_summary()') = 'forbidden', 'P7. el resumen es del administrador');
select pg_temp.ok(pg_temp.q(:'laura', 'select count(*)::text from craby_wa_settings') = '0'
  and pg_temp.err(:'laura', 'select count(*) from craby_wa_links') like 'permission denied%'
  and pg_temp.err(:'laura', 'select count(*) from craby_wa_messages') like 'permission denied%', 'P8. nada se lee directo');
select pg_temp.ok(not has_function_privilege('anon', 'craby_wa_link_code()', 'execute') and not has_function_privilege('authenticated', 'craby_wa_link_claim(text, text, text)', 'execute'),
  'P9. sin sesión, nada');

-- ---------- Acciones: el canal WhatsApp ----------
select pg_temp.q(:'adm', $$select save_ai_settings(true, 40, '')::text$$) as _ \gset
select pg_temp.q(:'laura', $$select craby_action_propose('prospect_take', 'af000000-0000-0000-0000-0000000000a1', '{}'::jsonb, 'Tomar a Ana', 'whatsapp')::text$$) as a1 \gset
select pg_temp.q(:'laura', $$select craby_action_propose('prospect_take', 'af000000-0000-0000-0000-0000000000a2', '{}'::jsonb, 'Tomar a Luis', 'telegram')::text$$) as a2 \gset
select pg_temp.ok((select channel from craby_actions where id = (:'a1'::jsonb ->> 'id')::uuid) = 'whatsapp' and (select channel from craby_actions where id = (:'a2'::jsonb ->> 'id')::uuid) = 'telegram',
  'C1. la acción sabe si se preparó por WhatsApp (y Telegram sigue funcionando)');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_action_propose('prospect_take', 'af000000-0000-0000-0000-0000000000a3', '{}'::jsonb, 'x', 'sms')$$) = 'invalid_data', 'C2. solo canales conocidos');
select pg_temp.ok((pg_temp.q(:'adm', 'select craby_wa_admin_summary()::text')::jsonb ->> 'actions_7d')::int = 1, 'C3. el administrador ve cuántas acciones vinieron de WhatsApp');
