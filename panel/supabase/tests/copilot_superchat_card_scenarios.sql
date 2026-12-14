-- Pruebas del COPILOTO DEL ASESOR (su tope propio, separado de «Sugerir respuesta») y de la FICHA DEL CLIENTE EN SUPERCHAT (el resumen,
-- cuáles escribir, cómo queda anotado, el freno de seguridad, los ajustes y los permisos). Contra Postgres real (supabase/tests/run.sh).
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

create or replace function pg_temp.sale(name text, phone text, d date) returns uuid language sql as
$$ insert into bookings (experience_id, date, slot_id, duration_id, adults, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging,
                         status, booking_status, plan_name, source)
   values ('otro', d, 'manual', 'manual', 2, 200000, 0, name, '', phone, '', 'paid', 'confirmed', 'Cabalgata', 'manual') returning id $$;

\set adm 'ac000000-0000-0000-0000-000000000001'
\set laura 'ac000000-0000-0000-0000-000000000002'
\set pedro 'ac000000-0000-0000-0000-000000000003'
\set ref 'ac000000-0000-0000-0000-0000000000f1'
insert into auth.users (id, email) values (:'adm', 'cp-admin@x.co'), (:'laura', 'cp-laura@x.co'), (:'pedro', 'cp-pedro@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin CP'), (:'laura', 'advisor', 'Laura Asesora'), (:'pedro', 'advisor', 'Pedro Asesor');

-- ============================================== COPILOTO ==============================================

select pg_temp.ok(pg_temp.q(:'laura', 'select copilot_status()::text')::jsonb = '{"enabled": false, "daily_limit": 40, "used_today": 0}'::jsonb,
  'C1. con el asistente de IA apagado no se muestra (40 preguntas al día por persona)');
select pg_temp.ok(pg_temp.err(:'laura', 'select copilot_claim()') = 'copilot_off', 'C2. apagado: no se pregunta');
select pg_temp.q(:'adm', $$select save_ai_settings(true, 5, 'Tuteamos.')::text$$) as _ \gset
select pg_temp.ok((pg_temp.q(:'laura', 'select copilot_status()::text')::jsonb ->> 'enabled')::boolean, 'C3. se enciende con el asistente de IA');

select pg_temp.ok(pg_temp.err(:'laura', 'select save_copilot_settings(true, 5)') = 'forbidden', 'C4. sus ajustes son del administrador');
select pg_temp.ok(pg_temp.err(:'adm', 'select save_copilot_settings(true, 0)') = 'invalid_limit', 'C5. el tope va de 1 a 500');
select pg_temp.ok(pg_temp.err(:'adm', 'select save_copilot_settings(null, 5)') = 'invalid_data', 'C6. encendido o apagado, nunca vacío');
select pg_temp.q(:'adm', 'select save_copilot_settings(true, 2)::text') as _ \gset

select pg_temp.q(:'laura', 'select copilot_claim()::text') as c1 \gset
select pg_temp.ok(:'c1'::jsonb @> '{"used_today": 1, "daily_limit": 2, "guide": "Tuteamos."}'::jsonb and (:'c1'::jsonb ->> 'id') is not null,
  'C7. pregunta: trae la guía y cuántas lleva');
select pg_temp.ok((select kind = 'copilot' and ref_id is null and status = 'pending' from ai_usage where id = (:'c1'::jsonb ->> 'id')::bigint), 'C8. queda anotada como pregunta al copiloto');
select pg_temp.q(:'laura', 'select copilot_claim()::text') as c2 \gset
select pg_temp.ok(pg_temp.err(:'laura', 'select copilot_claim()') = 'copilot_limit', 'C9. llegó a su tope del día');
select pg_temp.ok(pg_temp.q(:'pedro', 'select copilot_claim()->>''used_today''') = '1', 'C10. el tope es por persona');

-- Las preguntas al copiloto no gastan el tope de «Sugerir respuesta» (ni al revés).
select pg_temp.ok(pg_temp.q(:'laura', 'select ai_status()->>''used_today''') = '0', 'C11. no cuentan para «Sugerir respuesta»');
select pg_temp.ok(pg_temp.q(:'laura', format('select ai_claim(%L, %L)->>%L', 'prospect', :'ref', 'used_today')) = '1', 'C12. (y la sugerencia sigue con su propio tope)');
select pg_temp.ok(pg_temp.q(:'laura', 'select copilot_status()->>''used_today''') = '2', 'C13. ni la sugerencia cuenta para el copiloto');

select ai_finish((:'c2'::jsonb ->> 'id')::bigint, '', 0, 0, 0, 0, 0, false, 'ai_unavailable');
select pg_temp.ok(pg_temp.q(:'laura', 'select copilot_claim()->>''used_today''') = '2', 'C14. una respuesta que falló no cuenta: puede preguntar otra');
select pg_temp.ok(pg_temp.err(:'laura', format('select copilot_finish(%s, %L, 1, 1, 0, 0, 0, true)', :'c1'::jsonb ->> 'id', 'x')) like 'permission denied%',
  'C15a. anotar la respuesta es solo del servidor');
select copilot_finish((:'c1'::jsonb ->> 'id')::bigint, 'claude-opus-5-5', 9000, 400, 6000, 2000, 0.0482, true, null,
                      array['get_reservations', 'check_availability', 'Mal Nombre;', 'get_reservations']);
select pg_temp.ok((select status = 'ok' and cost_usd = 0.0482 and tools = array['get_reservations', 'check_availability', 'get_reservations']
                     from ai_usage where id = (:'c1'::jsonb ->> 'id')::bigint), 'C15b. queda con su costo y las herramientas que usó (solo nombres válidos)');

select pg_temp.q(:'adm', 'select save_copilot_settings(false, 2)::text') as _ \gset
select pg_temp.ok(not (pg_temp.q(:'laura', 'select copilot_status()::text')::jsonb ->> 'enabled')::boolean
  and pg_temp.err(:'pedro', 'select copilot_claim()') = 'copilot_off', 'C15. el administrador apaga solo el copiloto');
select pg_temp.ok(pg_temp.q(:'pedro', format('select ai_claim(%L, %L)->>%L', 'quote', :'ref', 'used_today')) = '1', 'C16. (y «Sugerir respuesta» sigue funcionando)');

select pg_temp.q(:'adm', 'select ai_usage_summary()::text') as sm \gset
select pg_temp.ok((:'sm'::jsonb -> 'settings') @> '{"copilot_enabled": false, "copilot_limit": 2}'::jsonb
  and (:'sm'::jsonb -> 'totals') @> '{"copilot": 1}'::jsonb and (:'sm'::jsonb -> 'totals' ->> 'copilot_cost_usd')::numeric = 0.0482,
  'C17. el gasto del mes separa las preguntas al copiloto');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'sm'::jsonb -> 'by_user') u where u ->> 'name' = 'Laura Asesora' and (u ->> 'copilot')::int = 1),
  'C18. (también por persona)');
select pg_temp.ok(:'sm'::jsonb -> 'copilot_tools' = '{"get_reservations": 2, "check_availability": 1}'::jsonb, 'C18b. y qué consulta más el equipo');
select pg_temp.ok(pg_temp.err(:'laura', 'select ai_usage_summary()') = 'forbidden', 'C19. el gasto es solo del administrador');
select pg_temp.ok(not has_function_privilege('anon', 'copilot_claim()', 'execute') and not has_function_privilege('anon', 'copilot_status()', 'execute'),
  'C20. sin sesión no se pregunta nada');
select pg_temp.ok(pg_temp.err(:'laura', 'select copilot_used_today(auth.uid())') like 'permission denied%', 'C21. la cuenta interna no se llama desde afuera');
do $$ begin
  insert into ai_usage (user_id, kind) values ('ac000000-0000-0000-0000-000000000002', 'otro');
  raise exception 'FALLÓ: C22 aceptó un tipo desconocido';
exception when check_violation then raise notice 'ok  C22. solo sugerencias y preguntas al copiloto';
end $$;

-- ========================================= FICHA EN SUPERCHAT =========================================

-- Ana: viajó (una compra pasada), viene otra vez en 3 días con un abono de $50.000, está en Cartagena y tiene código de referido.
select pg_temp.sale('Ana Ruiz', '+573005000001', current_date - 20) as ana_old \gset
select pg_temp.sale('Ana Ruiz', '+573005000001', current_date + 3) as ana_next \gset
insert into payments (booking_id, kind, status, amount_cop) values (:'ana_next', 'manual', 'approved', 50000);
update customers set stay_from = current_date + 2, stay_until = current_date + 6 where phone_key = '3005000001';
insert into referral_codes (code, phone_key, phone, name, source) values ('ANA234', '3005000001', '+573005000001', 'Ana Ruiz', 'staff');
-- Luis: potencial de Superchat (a cargo de Laura) con una cotización sin abrir.
select (upsert_superchat_prospect('ct_luis1', 'Luis Paz', '+573005000002', '', 'Velero', current_date + 12, 2, null, null, null, null)->>'id') as luis_p \gset
select pg_temp.q(:'adm', format('select assign_prospect(%L, %L)::text', :'luis_p', :'laura')) as _ \gset
select pg_temp.q(:'laura', format('select save_quote(null, %L::jsonb)::text', jsonb_build_object('first_name', 'Luis', 'last_name', 'Paz', 'phone', '3005000002',
  'valid_until', (current_date + 5)::text, 'items', jsonb_build_array(jsonb_build_object('name', 'Velero', 'per_person', false, 'unit_price_cop', 300000, 'discount_cop', 0,
  'date', (current_date + 13)::text))))) as luis_q \gset

select pg_temp.ok(sc_card_money(1250000) = '$1.250.000' and sc_card_money(0) = '$0' and sc_card_day('2026-12-20') = 'dom 20 dic', 'K1. plata y fechas como en el panel');
select pg_temp.ok(exists (select 1 from customers where phone_key = '3005000001') and exists (select 1 from customers where phone_key = '3005000002'),
  'K2. (los dos están en el directorio de clientes)');
select pg_temp.ok((sc_card_text('3005000001') ->> 'text') = format(E'• Cliente: 2 compras ($400.000)\n• Próximo: Cabalgata, %s, 2 personas, saldo $150.000\n• En Cartagena: %s al %s\n• Código de referido: ANA234',
                    sc_card_day(current_date + 3), sc_card_day(current_date + 2), sc_card_day(current_date + 6)),
  'K3. cliente: una línea por dato (compras, próximo viaje con su saldo, estadía y código)');
select pg_temp.ok((sc_card_text('3005000002') ->> 'text') = format(E'• Sin compras todavía\n• Llega: %s\n• Potencial abierto: Velero, llega %s (Laura Asesora)\n• Cotización COT-%s: %s, el cliente no la ha abierto',
                    sc_card_day(current_date + 12), sc_card_day(current_date + 12),
                    (select lpad(number::text, 4, '0') from quotes where id = :'luis_q'::uuid), (select sc_card_money(total_cop) from quotes where id = :'luis_q'::uuid)),
  'K4. potencial: su plan, su asesor y la cotización sin abrir');
select md5(sc_card_text('3005000002') ->> 'text') as h_closed \gset
update quotes set views = 1 where id = :'luis_q'::uuid;
select md5(sc_card_text('3005000002') ->> 'text') as h_open1 \gset
update quotes set views = 7 where id = :'luis_q'::uuid;
select pg_temp.ok(:'h_closed' <> :'h_open1' and md5(sc_card_text('3005000002') ->> 'text') = :'h_open1',
  'K4b. que la abra la primera vez cambia la nota; volverla a abrir, no (menos notas repetidas)');
select pg_temp.ok((sc_card_text('3005000001') ->> 'customer_id') = (select id::text from customers where phone_key = '3005000001')
  and (sc_card_text('3005000001') ->> 'phone') = '+573005000001', 'K5. con el cliente del panel (para el enlace) y su celular');
select pg_temp.ok(sc_card_text('3999999999') is null, 'K6. quien no está en el directorio no tiene ficha');
select pg_temp.ok(pg_temp.err(:'laura', $$select sc_card_text('3005000001')$$) like 'permission denied%', 'K7. el resumen se arma solo adentro');

-- ---------- Cuáles escribir ----------
select pg_temp.ok(pg_temp.err(:'adm', 'select * from sc_cards_due(10)') like 'permission denied%', 'D1. la lista de pendientes es solo del servidor');
create temp table due1 as select * from sc_cards_due(10);
select pg_temp.ok((select count(*) from due1) = 2 and (select contact_id from due1 where phone_key = '3005000002') = 'ct_luis1'
  and (select contact_id from due1 where phone_key = '3005000001') is null and (select card_hash from due1 where phone_key = '3005000001') = md5(sc_card_text('3005000001') ->> 'text')
  and (select conversation_id is null and note_id is null from due1 where phone_key = '3005000001'),
  'D2. los dos están pendientes; del potencial ya se sabe su contacto de Superchat');
select sc_card_done('3005000001', 'ct_ana9', (select card_hash from due1 where phone_key = '3005000001'), 'ok', null, 'cv_ana9', 'no_nota1');
select sc_card_done('3005000002', null, (select card_hash from due1 where phone_key = '3005000002'), 'no_contact');
select pg_temp.ok(not exists (select 1 from sc_cards_due(10)), 'D3. escritos (o sin conversación): ya no están pendientes');
select pg_temp.ok((select status = 'ok' and contact_id = 'ct_ana9' and conversation_id = 'cv_ana9' and note_id = 'no_nota1' and synced_at is not null from sc_cards where phone_key = '3005000001'),
  'D4. queda anotado con su contacto, su conversación y su nota');

insert into payments (booking_id, kind, status, amount_cop) values (:'ana_next', 'manual', 'approved', 150000);
select pg_temp.ok((sc_card_text('3005000001') ->> 'text') like '%2 personas, pagado%', 'D5. pagó todo: la ficha dice «pagado»');
select pg_temp.ok((select contact_id = 'ct_ana9' and conversation_id = 'cv_ana9' and note_id = 'no_nota1' from sc_cards_due(10) where phone_key = '3005000001'),
  'D6. cambió su resumen: se vuelve a escribir (con su conversación y la nota anterior, para reemplazarla)');
select sc_card_done('3005000001', null, md5(sc_card_text('3005000001') ->> 'text'), 'error', 'http_500');
select pg_temp.ok((select contact_id = 'ct_ana9' and conversation_id = 'cv_ana9' and note_id = 'no_nota1' and status = 'error' and error = 'http_500' and synced_at is not null
                     from sc_cards where phone_key = '3005000001'), 'D7. un error no borra el contacto, la conversación ni la nota que ya estaba');
select pg_temp.ok(not exists (select 1 from sc_cards_due(10)), 'D8. un error espera 30 minutos');
update sc_cards set tried_at = now() - interval '31 minutes' where phone_key = '3005000001';
select pg_temp.ok(exists (select 1 from sc_cards_due(10) where phone_key = '3005000001'), 'D9. (y después se reintenta)');
select sc_card_done('3005000001', null, md5(sc_card_text('3005000001') ->> 'text'), 'ok', null, null, 'no_nota2');
select pg_temp.ok((select note_id = 'no_nota2' and conversation_id = 'cv_ana9' and status = 'ok' and error is null from sc_cards where phone_key = '3005000001'),
  'D9b. la nota nueva reemplaza a la anterior');
update sc_cards set tried_at = now() - interval '25 hours' where phone_key = '3005000002';
select pg_temp.ok(exists (select 1 from sc_cards_due(10) where phone_key = '3005000002'), 'D10. sin conversación en Superchat: se vuelve a buscar al otro día');
select pg_temp.ok((select count(*) from sc_cards_due(1)) = 1, 'D11. de a pocos por vuelta');
select pg_temp.ok(pg_temp.err(null, $$select sc_card_done('3005000001', null, null, 'ok')$$) like 'permission denied%', 'D12. anotar es solo del servidor');
do $$ begin
  perform sc_card_done('3005000001', null, null, 'raro');
  raise exception 'FALLÓ: D13 aceptó un estado desconocido';
exception when raise_exception then
  if sqlerrm <> 'invalid_data' then raise; end if;
  raise notice 'ok  D13. solo estados conocidos';
end $$;

-- ---------- Ajustes y permisos ----------
select pg_temp.ok((select not enabled from sc_card_settings), 'S1. nace apagada');
select pg_temp.ok(pg_temp.q(:'laura', 'select count(*)::text from sc_card_settings') = '0', 'S2. el asesor no ve sus ajustes');
select pg_temp.ok(pg_temp.err(:'laura', 'select save_sc_card_settings(true)') = 'forbidden', 'S3. encenderla es del administrador');
select pg_temp.q(:'adm', 'select save_sc_card_settings(true)::text') as _ \gset
select pg_temp.ok((select enabled from sc_card_settings), 'S4. se enciende sin «conectar» nada antes');
update sc_card_settings set summary_attr = 'cat_viejo1', link_attr = 'cat_viejo2', paused_reason = 'x', paused_at = now();
select pg_temp.q(:'adm', 'select sc_card_summary()::text') as ss \gset
select pg_temp.ok(:'ss'::jsonb @> '{"enabled": true, "old_fields": true, "counts": {"ok": 1, "error": 0, "no_contact": 1}}'::jsonb,
  'S5. el resumen trae el estado, si quedan los campos viejos y las cuentas');
select pg_temp.ok(pg_temp.err(:'laura', 'select sc_card_clear_attrs()') = 'forbidden', 'S6. olvidar los campos viejos es del administrador');
select pg_temp.q(:'adm', 'select sc_card_clear_attrs()::text') as _ \gset
select pg_temp.ok((select summary_attr is null and link_attr is null from sc_card_settings)
  and (pg_temp.q(:'adm', 'select sc_card_summary()::text')::jsonb ->> 'old_fields')::boolean is false, 'S7. ya no quedan campos viejos');
select pg_temp.q(:'adm', 'select save_sc_card_settings(false)::text') as _ \gset
select pg_temp.q(:'adm', 'select save_sc_card_settings(true)::text') as _ \gset
select pg_temp.ok((select enabled and paused_reason is null and paused_at is null from sc_card_settings), 'S8. al encenderla se borra cualquier aviso viejo');
select pg_temp.ok(exists (select 1 from audit_log where table_name = 'sc_card_settings'), 'S9. queda en Auditoría');
select pg_temp.ok(pg_temp.err(:'laura', 'select sc_card_summary()') = 'forbidden', 'S10. el resumen es del administrador');
select pg_temp.ok(to_regprocedure('sc_card_set_attrs(text, text)') is null and to_regprocedure('sc_card_pause(text)') is null,
  'S11. las funciones de los campos viejos ya no existen');

select pg_temp.q(:'adm', $$select sc_card_preview('+57 300 500 0001')::text$$) as pv \gset
select pg_temp.ok((:'pv'::jsonb ->> 'text') = (sc_card_text('3005000001') ->> 'text')
  and :'pv'::jsonb @> '{"contact_id": "ct_ana9", "conversation_id": "cv_ana9", "note_id": "no_nota2", "status": "ok", "phone_key": "3005000001"}'::jsonb,
  'S13. «Probar» muestra cómo queda la ficha de un celular y su nota actual');
select pg_temp.ok(pg_temp.err(:'adm', $$select sc_card_preview('12')$$) = 'invalid_phone' and pg_temp.err(:'adm', $$select sc_card_preview('3001231234')$$) = 'not_found',
  'S14. un celular que no sirve o que no es cliente');
select pg_temp.ok(pg_temp.err(:'laura', $$select sc_card_preview('3005000002')$$) = 'forbidden', 'S15. «Probar» es del administrador');
select pg_temp.ok(not has_function_privilege('anon', 'sc_card_preview(text)', 'execute') and not has_function_privilege('authenticated', 'sc_cards_due(int)', 'execute')
  and pg_temp.err(:'laura', 'select count(*) from sc_cards') like 'permission denied%', 'S16. nada de esto se ve sin sesión, y el asesor no lee las fichas');
