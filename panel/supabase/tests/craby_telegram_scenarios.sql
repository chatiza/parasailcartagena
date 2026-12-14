-- Pruebas de Copiloto EN TELEGRAM: vinculación con códigos de un solo uso (vencen, no se adivinan, no se suplanta), quién escribe, mensajes
-- duplicados, memoria aislada por persona, resúmenes programados sin duplicados, ajustes, revocar y el canal de las acciones.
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
create or replace function pg_temp.claim(code text, tg bigint, chat bigint, name text) returns text language sql as $$ select telegram_link_claim(code, tg, chat, name) ->> 'status' $$;
create or replace function pg_temp.serr(sql text) returns text language plpgsql as
$$ declare m text; begin begin execute sql; exception when others then m := sqlerrm; end; return m; end $$;

\set adm 'ae000000-0000-0000-0000-000000000001'
\set laura 'ae000000-0000-0000-0000-000000000002'
\set pedro 'ae000000-0000-0000-0000-000000000003'
\set ines 'ae000000-0000-0000-0000-000000000004'
insert into auth.users (id, email) values (:'adm', 'tg-jefe@x.co'), (:'laura', 'tg-laura@x.co'), (:'pedro', 'tg-pedro@x.co'), (:'ines', 'tg-ines@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Jaider Jefe'), (:'laura', 'advisor', 'Laura Asesora'), (:'pedro', 'advisor', 'Pedro Asesor');
insert into staff (user_id, role, full_name, active) values (:'ines', 'advisor', 'Inés (ya no está)', false);

-- ---------- Apagado y ajustes ----------
select pg_temp.ok((select not enabled and morning_at = '07:30' and evening_at = '19:00' from telegram_settings), 'A1. nace apagado (resúmenes 7:30 a. m. y 7:00 p. m.)');
select pg_temp.ok(pg_temp.err(:'laura', 'select telegram_link_code()') = 'telegram_off', 'A2. apagado: no se pueden pedir códigos');
select pg_temp.ok(pg_temp.err(:'laura', $$select save_telegram_settings(true, true, '07:30', true, '19:00')$$) = 'forbidden', 'A3. los ajustes son del administrador');
select pg_temp.ok(pg_temp.err(:'adm', $$select save_telegram_settings(true, true, '7:30', true, '19:00')$$) = 'invalid_time', 'A4. horas como 07:30');
select pg_temp.q(:'adm', $$select save_telegram_settings(true, true, '07:30', true, '19:00')::text$$) as _ \gset
select pg_temp.ok((select enabled from telegram_settings), 'A5. el administrador lo enciende');
select pg_temp.ok(pg_temp.serr($$select telegram_set_bot('mal bot')$$) = 'invalid_data', 'A6. el @ del bot tiene que ser válido');
select telegram_set_bot('copilotoparasail_bot');
select pg_temp.ok(pg_temp.err(:'adm', $$select telegram_set_bot('otro_bot')$$) like 'permission denied%', 'A7. el @ del bot lo guarda solo el servidor');

-- ---------- Código para vincular ----------
select pg_temp.q(:'laura', 'select telegram_link_code()::text') as c1 \gset
select pg_temp.ok((:'c1'::jsonb ->> 'code') ~ '^[A-HJ-NP-Z2-9]{8}$' and (:'c1'::jsonb ->> 'bot_username') = 'copilotoparasail_bot'
  and (:'c1'::jsonb ->> 'expires_at')::timestamptz between now() + interval '9 minutes' and now() + interval '11 minutes', 'V1. código de 8 caracteres, vence en 10 minutos');
select pg_temp.ok(not exists (select 1 from telegram_link_codes where code_hash = :'c1'::jsonb ->> 'code'), 'V2. solo se guarda su huella, no el código');
select pg_temp.q(:'laura', 'select telegram_link_code()::text') as c2 \gset
select pg_temp.ok((select count(*) from telegram_link_codes where user_id = :'laura') = 1, 'V3. pedir otro reemplaza al anterior');
select pg_temp.ok(pg_temp.claim(:'c1'::jsonb ->> 'code', 111, 111, 'Laura') = 'invalid_code', 'V4. el código anterior ya no sirve');
select pg_temp.ok(pg_temp.err(:'laura', format($$select telegram_link_claim(%L, 111, 111, 'Laura')$$, :'c2'::jsonb ->> 'code')) like 'permission denied%', 'V5. vincular lo hace solo el servidor');
select telegram_link_claim(lower(:'c2'::jsonb ->> 'code'), 111, 9111, 'Laura T') as l1 \gset
select pg_temp.ok(:'l1'::jsonb @> format('{"status": "ok", "user_id": "%s", "name": "Laura Asesora", "role": "advisor"}', :'laura')::jsonb, 'V6. el código correcto la vincula (sin importar mayúsculas)');
select pg_temp.ok((select tg_user_id = 111 and chat_id = 9111 and tg_name = 'Laura T' and active from telegram_links where user_id = :'laura'), 'V7. queda su cuenta de Telegram (por su id)');
select pg_temp.ok(pg_temp.claim(:'c2'::jsonb ->> 'code', 111, 111, 'Laura') = 'invalid_code', 'V8. un código se usa una sola vez');
select pg_temp.q(:'pedro', 'select telegram_link_code()::text') as c3 \gset
update telegram_link_codes set expires_at = now() - interval '1 second' where user_id = :'pedro';
select pg_temp.ok(pg_temp.claim(:'c3'::jsonb ->> 'code', 222, 222, 'Pedro') = 'invalid_code', 'V9. un código vencido no sirve');

-- Suplantación: la cuenta de Telegram de Laura no puede quedar también a nombre de Pedro.
select pg_temp.q(:'pedro', 'select telegram_link_code()::text') as c4 \gset
select pg_temp.ok(pg_temp.claim(:'c4'::jsonb ->> 'code', 111, 111, 'Laura') = 'tg_in_use', 'V10. una cuenta de Telegram es de una sola persona');
select telegram_link_claim(:'c4'::jsonb ->> 'code', 222, 9222, 'Pedro T') as l2 \gset
select pg_temp.ok((select tg_user_id from telegram_links where user_id = :'pedro') = 222, 'V11. Pedro con su propia cuenta');

-- Adivinar códigos: 5 fallos en una hora frenan esa cuenta de Telegram (aunque después mande uno bueno).
select pg_temp.claim('AAAAAAAA', 333, 333, 'X') from generate_series(1, 5);
select pg_temp.q(:'adm', 'select telegram_link_code()::text') as c5 \gset
select pg_temp.ok(pg_temp.claim(:'c5'::jsonb ->> 'code', 333, 333, 'X') = 'too_many_attempts', 'V12. tras 5 códigos fallidos, esa cuenta queda frenada (aunque mande uno bueno)');
select telegram_link_claim(:'c5'::jsonb ->> 'code', 444, 9444, 'Jefe T') as l3 \gset
select pg_temp.ok((select tg_user_id from telegram_links where user_id = :'adm') = 444, 'V13. (otra cuenta sí puede usar el código)');
select pg_temp.ok(pg_temp.serr($$select telegram_link_claim('X', -1, 1, 'X')$$) = 'invalid_data', 'V14. una cuenta de Telegram inválida');

-- Alguien que ya no está en el equipo no se vincula.
insert into telegram_link_codes (code_hash, user_id, expires_at) values (encode(sha256(convert_to('INES2345', 'UTF8')), 'hex'), :'ines', now() + interval '5 minutes');
select pg_temp.ok(pg_temp.claim('INES2345', 555, 555, 'Inés') = 'not_allowed', 'V15. alguien inactivo no se vincula');

-- ---------- Quién escribe ----------
select pg_temp.ok(telegram_identity(999) = '{"status": "unlinked"}'::jsonb, 'I1. una cuenta sin vincular');
select pg_temp.ok(telegram_identity(111) @> format('{"status": "ok", "user_id": "%s", "email": "tg-laura@x.co", "role": "advisor", "chat_id": 9111}', :'laura')::jsonb,
  'I2. la persona vinculada (con su correo, para consultar con sus permisos)');
select pg_temp.ok((select last_seen_at is not null from telegram_links where user_id = :'laura'), 'I3. queda cuándo escribió');
update staff set active = false where user_id = :'pedro';
select pg_temp.ok(telegram_identity(222) = '{"status": "not_allowed"}'::jsonb, 'I4. si sale del equipo, ya no puede (aunque siga vinculada)');
update staff set active = true where user_id = :'pedro';
select pg_temp.q(:'adm', $$select save_telegram_settings(false, true, '07:30', true, '19:00')::text$$) as _ \gset
select pg_temp.ok(telegram_identity(111) = '{"status": "off"}'::jsonb, 'I5. con Copiloto en Telegram apagado, nadie');
select pg_temp.q(:'adm', $$select save_telegram_settings(true, true, '07:30', true, '19:00')::text$$) as _ \gset
select pg_temp.ok(pg_temp.err(:'laura', 'select telegram_identity(111)') like 'permission denied%', 'I6. saber quién es quién es solo del servidor');

-- ---------- Mensajes duplicados ----------
select pg_temp.ok(telegram_seen(1001) and not telegram_seen(1001) and telegram_seen(1002), 'D1. cada mensaje de Telegram se procesa una sola vez');
select pg_temp.ok(pg_temp.err(:'laura', 'select telegram_seen(1)') like 'permission denied%', 'D2. (solo el servidor)');

-- ---------- Memoria por persona ----------
select telegram_remember(:'laura', 'user', '¿Cuántas reservas tenemos mañana?');
select telegram_remember(:'laura', 'assistant', 'Tenemos 12 reservas.');
select telegram_remember(:'pedro', 'user', 'Mensaje de Pedro');
select pg_temp.ok(telegram_history(:'laura', 12) = '[{"role": "user", "text": "¿Cuántas reservas tenemos mañana?"}, {"role": "assistant", "text": "Tenemos 12 reservas."}]'::jsonb,
  'M1. la memoria de Laura, en orden');
select pg_temp.ok(telegram_history(:'pedro', 12) = '[{"role": "user", "text": "Mensaje de Pedro"}]'::jsonb, 'M2. nunca se mezcla con la de otra persona');
select telegram_remember(:'laura', 'user', format('m%s', g)) from generate_series(1, 40) g;
select pg_temp.ok((select count(*) from telegram_messages where user_id = :'laura') = 30 and jsonb_array_length(telegram_history(:'laura', 50)) = 30
  and telegram_history(:'laura', 1) = '[{"role": "user", "text": "m40"}]'::jsonb, 'M3. se guardan las últimas 30 líneas');
update telegram_messages set created_at = now() - interval '4 days' where user_id = :'pedro';
select pg_temp.ok(telegram_history(:'pedro', 12) = '[]'::jsonb, 'M4. lo de más de 3 días no se usa');
select telegram_forget(:'laura');
select pg_temp.ok(telegram_history(:'laura', 12) = '[]'::jsonb, 'M5. «/nuevo» empieza de cero');
select pg_temp.ok(pg_temp.serr($$select telegram_remember('ae000000-0000-0000-0000-000000000002', 'system', 'x')$$) = 'invalid_data', 'M6. solo usuario o Copiloto');
select pg_temp.ok(pg_temp.err(:'laura', format('select telegram_history(%L, 5)', :'pedro')) like 'permission denied%', 'M7. nadie lee la memoria de otro');

-- ---------- Resúmenes programados ----------
update telegram_settings set morning_at = '23:59:59';
select pg_temp.ok(not exists (select 1 from telegram_notifications_due('morning')), 'N1. antes de la hora, nada');
update telegram_settings set morning_at = ((now() at time zone 'America/Bogota') - interval '4 hours')::time;
select pg_temp.ok(not exists (select 1 from telegram_notifications_due('morning')), 'N1b. pasadas 3 horas, ya no (no llega el de la mañana por la noche)');
update telegram_settings set morning_at = ((now() at time zone 'America/Bogota') - interval '1 second')::time;
select pg_temp.ok((select count(*) from telegram_notifications_due('morning')) = 3 and exists (select 1 from telegram_notifications_due('morning') where user_id = :'laura' and email = 'tg-laura@x.co' and chat_id = 9111),
  'N2. a la hora, a cada persona vinculada y activa');
select pg_temp.ok(telegram_notification_claim(:'laura', 'morning') and not telegram_notification_claim(:'laura', 'morning'), 'N3. se aparta una sola vez por persona y día (dos revisiones a la vez: solo una manda)');
select telegram_notification_done(:'laura', 'morning', 'sent') as n_first \gset
select telegram_notification_done(:'laura', 'morning', 'failed') as n_second \gset
select pg_temp.ok(:'n_first'::boolean and not :'n_second'::boolean
  and (select status from telegram_notifications where user_id = :'laura' and kind = 'morning') = 'sent', 'N3b. se anota cómo salió, una vez');
select pg_temp.ok(not telegram_notification_done(:'pedro', 'evening', 'sent'), 'N3c. no se anota uno que no se apartó');
select pg_temp.ok(not exists (select 1 from telegram_notifications_due('morning') where user_id = :'laura'), 'N4. ya enviado: no se repite');
select pg_temp.q(:'pedro', 'select telegram_set_my_notifications(false, true)::text') as _ \gset
select pg_temp.ok(not exists (select 1 from telegram_notifications_due('morning') where user_id = :'pedro'), 'N5. quien no lo quiere, no lo recibe');
update telegram_settings set morning_on = false;
select pg_temp.ok(not exists (select 1 from telegram_notifications_due('morning')), 'N6. el administrador lo apaga para todos');
update telegram_settings set morning_on = true;
select pg_temp.ok(pg_temp.serr($$select * from telegram_notifications_due('noche')$$) = 'invalid_data', 'N7. solo mañana o cierre');
select pg_temp.ok(pg_temp.err(:'laura', $$select * from telegram_notifications_due('morning')$$) like 'permission denied%', 'N8. (solo el servidor)');

-- ---------- La persona y el administrador ----------
select pg_temp.ok(pg_temp.q(:'pedro', 'select telegram_my_status()::text')::jsonb @> '{"enabled": true, "linked": true, "tg_name": "Pedro T", "notify_morning": false, "notify_evening": true, "bot_username": "copilotoparasail_bot"}'::jsonb,
  'P1. cada quien ve su vínculo');
select pg_temp.ok(pg_temp.err(:'pedro', format('select telegram_unlink(%L)', :'laura')) = 'forbidden', 'P2. un asesor no desvincula a otro');
select pg_temp.q(:'adm', format('select telegram_unlink(%L)::text', :'laura')) as _ \gset
select pg_temp.ok((select not active and revoked_by = :'adm' and revoked_at is not null from telegram_links where user_id = :'laura')
  and telegram_identity(111) = '{"status": "revoked"}'::jsonb, 'P3. el administrador revoca: deja de funcionar al instante');
select pg_temp.ok(exists (select 1 from audit_log where table_name = 'telegram_links' and record_id = :'laura'), 'P4. queda en Auditoría');
select pg_temp.q(:'pedro', 'select telegram_unlink()::text') as _ \gset
select pg_temp.ok(not (pg_temp.q(:'pedro', 'select telegram_my_status()::text')::jsonb ->> 'linked')::boolean, 'P5. cada quien se desvincula');
select pg_temp.ok(pg_temp.err(:'pedro', 'select telegram_unlink()') = 'not_linked' and pg_temp.err(:'pedro', 'select telegram_set_my_notifications(true, true)') = 'not_linked',
  'P6. sin vínculo no hay nada que cambiar');
select pg_temp.q(:'laura', 'select telegram_link_code()::text') as c6 \gset
select telegram_link_claim(:'c6'::jsonb ->> 'code', 111, 9111, 'Laura T') as _ \gset
select pg_temp.ok(telegram_identity(111) ->> 'status' = 'ok', 'P7. con un código nuevo se vuelve a vincular');

select pg_temp.q(:'adm', 'select telegram_admin_summary()::text') as sm \gset
select pg_temp.ok(:'sm'::jsonb -> 'settings' @> '{"enabled": true, "bot_username": "copilotoparasail_bot", "morning_on": true, "evening_at": "19:00"}'::jsonb
  and jsonb_array_length(:'sm'::jsonb -> 'links') = 3
  and exists (select 1 from jsonb_array_elements(:'sm'::jsonb -> 'links') x where x ->> 'name' = 'Pedro Asesor' and not (x ->> 'active')::boolean)
  and (:'sm'::jsonb -> 'notifications_7d') @> '{"sent": 1, "failed": 0}'::jsonb, 'P8. el administrador ve ajustes, vinculados (activos o no) y actividad');
select pg_temp.ok(pg_temp.err(:'laura', 'select telegram_admin_summary()') = 'forbidden', 'P9. el resumen es del administrador');
select pg_temp.ok(pg_temp.q(:'laura', 'select count(*)::text from telegram_settings') = '0'
  and pg_temp.err(:'laura', 'select count(*) from telegram_links') like 'permission denied%'
  and pg_temp.err(:'laura', 'select count(*) from telegram_messages') like 'permission denied%', 'P10. nada se lee directo');
select pg_temp.ok(not has_function_privilege('anon', 'telegram_link_code()', 'execute') and not has_function_privilege('authenticated', 'telegram_link_claim(text, bigint, bigint, text)', 'execute'),
  'P11. sin sesión, nada');

-- ---------- Acciones: de qué canal ----------
select pg_temp.q(:'adm', $$select save_ai_settings(true, 40, '')::text$$) as _ \gset
select pg_temp.q(:'laura', $$select craby_action_propose('prospect_take', 'ae000000-0000-0000-0000-0000000000a1', '{}'::jsonb, 'Tomar a Ana', 'telegram')::text$$) as a1 \gset
select pg_temp.q(:'laura', $$select craby_action_propose('prospect_take', 'ae000000-0000-0000-0000-0000000000a2', '{}'::jsonb, 'Tomar a Luis')::text$$) as a2 \gset
select pg_temp.ok((select channel from craby_actions where id = (:'a1'::jsonb ->> 'id')::uuid) = 'telegram' and (select channel from craby_actions where id = (:'a2'::jsonb ->> 'id')::uuid) = 'panel',
  'C1. la acción sabe si se preparó en Telegram o en el panel');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_action_propose('prospect_take', 'ae000000-0000-0000-0000-0000000000a3', '{}'::jsonb, 'x', 'sms')$$) = 'invalid_data', 'C2. solo canales conocidos');
select pg_temp.ok((pg_temp.q(:'adm', 'select telegram_admin_summary()::text')::jsonb ->> 'actions_7d')::int = 1, 'C3. el administrador ve cuántas acciones vinieron de Telegram');
select pg_temp.ok((select count(*) from jsonb_array_elements(pg_temp.q(:'adm', 'select craby_actions_recent(10)::text')::jsonb -> 'rows') r where r ->> 'channel' = 'telegram') = 1
  and (select count(*) from jsonb_array_elements(pg_temp.q(:'adm', 'select craby_actions_recent(10)::text')::jsonb -> 'rows') r where r ->> 'channel' = 'panel') = 1,
  'C4. el historial de acciones dice de qué canal vino cada una');
