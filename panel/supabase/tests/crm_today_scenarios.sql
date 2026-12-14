-- Pruebas del PASO 5 del CRM («Hoy»): dueño del potencial (el primero que lo atiende), tomar y reasignar, WhatsApp del asesor, aviso de
-- cotización abierta, recordatorio de vencimiento, la lista crm_today y lo nuevo del Embudo. Contra Postgres real (supabase/tests/run.sh).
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

\set adm 'b2000000-0000-0000-0000-000000000001'
\set laura 'b2000000-0000-0000-0000-000000000002'
\set pedro 'b2000000-0000-0000-0000-000000000003'
insert into auth.users (id, email) values (:'adm', 'ct-admin@x.co'), (:'laura', 'ct-laura@x.co'), (:'pedro', 'ct-pedro@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin CT'), (:'laura', 'advisor', 'Laura Asesora'), (:'pedro', 'advisor', 'Pedro Asesor');
-- El producto Parasail lo siembra la base inactivo y sin precio (la tarifa real la pone el administrador): para la prueba se activa con un precio.
select id as cab from sale_products where experience_id = 'parasail' limit 1 \gset
update sale_products set active = true, price_cop = 130000, times = '{17:00}' where id = :'cab';

select (upsert_superchat_prospect('ct_ct1', 'Ana Ruiz', '+573002000001', null, 'Parasail', current_date + 10, 2, null, null)->>'id') as p1 \gset
select (upsert_superchat_prospect('ct_ct2', 'Luis Paz', '+573002000002', null, 'Parasail', current_date + 12, 2, null, null)->>'id') as p2 \gset
select (upsert_superchat_prospect('ct_ct3', 'Sol Mar', '+573002000003', null, 'Parasail', current_date + 15, 2, null, null)->>'id') as p3 \gset
select (upsert_superchat_prospect('ct_ct4', 'Mia Toro', '+573002000004', null, 'Parasail', current_date + 5, 1, null, null)->>'id') as p4 \gset
select (upsert_superchat_prospect('ct_ct5', 'Leo Gil', '+573002000005', null, 'Parasail', current_date + 6, 1, null, null)->>'id') as p5 \gset
select (upsert_superchat_prospect('ct_ct6', 'Eva Sur', '+573002000006', null, 'Parasail', current_date + 9, 2, null, null)->>'id') as p6 \gset

-- ---------- Dueño: lo asigna Superchat o el administrador; el asesor (vendedor) solo atiende los suyos ----------
select pg_temp.ok((select count(*) from prospects where owner_id is not null) = 0, 'D1. lo que llega de Superchat no tiene dueño');
select pg_temp.ok(pg_temp.err(:'pedro', format($$select update_prospect(%L, '{"holder_name": "Ana María Ruiz"}'::jsonb)$$, :'p1')) = 'prospect_not_yours', 'D2. el asesor no toca un potencial sin dueño');
select pg_temp.ok(pg_temp.err(:'laura', format($$select prospect_followup(%L, current_date, 'le mandé fotos')$$, :'p1')) = 'prospect_not_yours', 'D2b. ni le registra seguimientos');
-- El administrador los reparte: Ana a Laura; Luis y Sol a Pedro.
select pg_temp.q(:'adm', format('select assign_prospect(%L, %L)::text', :'p1', :'laura'));
select pg_temp.q(:'adm', format('select assign_prospect(%L, %L)::text', :'p2', :'pedro'));
select pg_temp.q(:'adm', format('select assign_prospect(%L, %L)::text', :'p3', :'pedro'));
select pg_temp.q(:'laura', format($$select update_prospect(%L, '{"holder_name": "Ana María Ruiz", "notes": "viaja con su mamá"}'::jsonb)::text$$, :'p1'));
select pg_temp.q(:'laura', format($$select prospect_followup(%L, current_date, 'le mandé fotos')::text$$, :'p1'));
select pg_temp.ok((select owner_id = :'laura' and holder_name = 'Ana María Ruiz' and followups = 1 from prospects where id = :'p1'), 'D3. Laura atiende el suyo');
select pg_temp.ok(pg_temp.err(:'pedro', format($$select prospect_followup(%L, current_date + 1, 'también le escribí')$$, :'p1')) = 'prospect_not_yours', 'D4. otro asesor no atiende el de Laura');
select pg_temp.q(:'laura', format($$select prospect_followup(%L, current_date, null)::text$$, :'p1'));
select pg_temp.q(:'pedro', format($$select set_prospect_reminder(%L, current_date, true)::text$$, :'p2'));
select pg_temp.ok((select owner_id = :'pedro' and auto_remind from prospects where id = :'p2'), 'D5. Pedro programa el recordatorio del suyo');
select pg_temp.q(:'pedro', format($q$select save_quote(null, %L::jsonb)::text$q$, jsonb_build_object('first_name', 'Sol', 'phone', '3002000003', 'valid_until', (current_date + 7)::text,
  'items', jsonb_build_array(jsonb_build_object('product_id', :'cab', 'date', (current_date + 15)::text, 'start_time', '17:00', 'adults', 2, 'unit_price_cop', 130000))))) as qs \gset
select pg_temp.q(:'pedro', format('select link_prospect(%L, %L)::text', :'p3', :'qs'));
select pg_temp.ok((select owner_id = :'pedro' from prospects where id = :'p3') and (select prospect_id = :'p3' from quotes where id = :'qs'), 'D6. le cotiza desde su potencial');
select pg_temp.q(:'pedro', format($$select create_manual_sale('whatsapp', 'Mia', 'Toro', '3002000004', %L, null, current_date + 5, '17:00', null, null, 1, 130000, 0, 0, null, null, 'us', 1, 0)::text$$, :'cab'));
select pg_temp.ok((select status = 'won' and owner_id = :'pedro' from prospects where id = :'p4'), 'D7. si su venta es de un celular con potencial, el sistema lo cierra igual (y queda de quien vendió)');
select upsert_superchat_prospect('ct_ct5', 'Leo Gil', '+573002000005', null, 'Parasail', current_date + 6, 1, current_date + 3, null) is not null as x \gset
select pg_temp.ok((select owner_id is null from prospects where id = :'p5'), 'D8. un cambio que llega de Superchat (sin sesión) no asigna dueño');

-- ---------- Tomar y reasignar ----------
select pg_temp.ok(pg_temp.err(:'laura', format('select take_prospect(%L)', :'p5')) = 'prospect_not_yours', 'T1. el asesor no toma uno sin dueño (lo asigna el administrador)');
select pg_temp.q(:'adm', format('select assign_prospect(%L, %L)::text', :'p5', :'laura'));
select pg_temp.ok((select owner_id = :'laura' from prospects where id = :'p5'), 'T1b. el administrador se lo asigna a Laura');
select pg_temp.ok(pg_temp.err(:'pedro', format('select take_prospect(%L)', :'p5')) = 'already_owned', 'T2. no se toma uno que ya es de otro');
select pg_temp.ok(pg_temp.err(:'laura', format('select take_prospect(%L)', :'p5')) is null, 'T3. tomar uno propio no hace nada');
select pg_temp.ok(pg_temp.err(:'laura', format('select assign_prospect(%L, %L)', :'p5', :'pedro')) = 'forbidden', 'T4. solo el administrador reasigna');
select pg_temp.q(:'adm', format('select assign_prospect(%L, %L)::text', :'p5', :'pedro'));
select pg_temp.ok((select owner_id = :'pedro' from prospects where id = :'p5'), 'T5. el administrador se lo pasa a Pedro');
select pg_temp.ok((select count(*) from audit_log where table_name = 'prospects' and record_id = :'p5' and new_values ->> 'owner_id' = :'pedro') = 1, 'T6. el cambio de dueño queda en Auditoría');
select pg_temp.ok(pg_temp.err(:'adm', format('select assign_prospect(%L, %L)', :'p5', gen_random_uuid())) = 'invalid_owner', 'T7. solo a alguien del equipo comercial');
select pg_temp.q(:'adm', format('select assign_prospect(%L, null)::text', :'p5'));
select pg_temp.ok((select owner_id is null and owner_at is null from prospects where id = :'p5'), 'T8. o lo deja «por tomar»');
select pg_temp.ok(pg_temp.err(:'laura', format('select take_prospect(%L)', :'p4')) = 'prospect_closed', 'T9. un potencial cerrado no se toma');
select pg_temp.ok(jsonb_array_length(pg_temp.q(:'laura', 'select crm_team()::text')::jsonb) = 3
                  and pg_temp.q(:'laura', 'select crm_team()::text')::jsonb @> '[{"name": "Pedro Asesor", "role": "advisor"}]', 'T10. el asesor ve los nombres del equipo comercial');
select pg_temp.ok(pg_temp.err(gen_random_uuid(), 'select crm_team()') = 'forbidden', 'T11. fuera del equipo, no');

-- ---------- WhatsApp del asesor ----------
select pg_temp.ok(pg_temp.q(:'laura', format($$select set_staff_whatsapp(%L, '300 111 2233')$$, :'laura')) = '+573001112233', 'W1. el asesor guarda su WhatsApp (celular colombiano → +57)');
select pg_temp.ok(pg_temp.err(:'laura', format($$select set_staff_whatsapp(%L, '3001112244')$$, :'pedro')) = 'forbidden', 'W2. no el de otro');
select pg_temp.ok(pg_temp.err(:'laura', format($$select set_staff_whatsapp(%L, '12')$$, :'laura')) = 'invalid_phone', 'W3. un número que no sirve');
select pg_temp.ok(pg_temp.q(:'adm', format($$select set_staff_whatsapp(%L, '+1 305 555 0101')$$, :'pedro')) = '+13055550101', 'W4. el administrador cambia el de cualquiera');
select pg_temp.q(:'adm', format($$select coalesce(set_staff_whatsapp(%L, ''), 'vacío')$$, :'pedro')) as w5 \gset
select pg_temp.ok(:'w5' = 'vacío' and (select whatsapp is null from staff where user_id = :'pedro'), 'W5. vacío lo borra');
select pg_temp.ok((select x ->> 'whatsapp' = '+573001112233' from json_array_elements(pg_temp.q(:'adm', 'select admin_list_staff()::text')::json) x where x ->> 'full_name' = 'Laura Asesora'), 'W6. Usuarios muestra el WhatsApp');

-- ---------- Cotizaciones de Laura y de Pedro ----------
select pg_temp.q(:'laura', format($q$select save_quote(null, %L::jsonb)::text$q$, jsonb_build_object('first_name', 'Rita', 'last_name', 'Paz', 'phone', '3112000001', 'valid_until', (current_date + 6)::text,
  'items', jsonb_build_array(jsonb_build_object('product_id', :'cab', 'date', (current_date + 8)::text, 'start_time', '17:00', 'adults', 2, 'unit_price_cop', 130000))))) as qhot \gset
select pg_temp.q(:'laura', format($q$select save_quote(null, %L::jsonb)::text$q$, jsonb_build_object('first_name', 'Tom', 'phone', '3112000002', 'valid_until', (current_date + 1)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Traslado', 'per_person', false, 'unit_price_cop', 80000))))) as qexp \gset
select pg_temp.q(:'laura', format($q$select save_quote(null, %L::jsonb)::text$q$, jsonb_build_object('first_name', 'Ivo', 'phone', '3112000003', 'valid_until', (current_date + 1)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Traslado', 'per_person', false, 'unit_price_cop', 60000))))) as qopt \gset
select pg_temp.q(:'pedro', format($q$select save_quote(null, %L::jsonb)::text$q$, jsonb_build_object('first_name', 'Ada', 'phone', '3112000004', 'valid_until', (current_date + 4)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Traslado', 'per_person', false, 'unit_price_cop', 90000))))) as qped \gset
insert into campaign_optouts (phone, source) values ('+573112000003', 'manual');

-- Recordatorio de vencimiento
select pg_temp.ok(pg_temp.err(:'pedro', format('select set_quote_expiry_reminder(%L, true)', :'qexp')) = 'forbidden', 'R1. el asesor solo en sus cotizaciones');
select pg_temp.q(:'laura', format('select set_quote_expiry_reminder(%L, true)::text', :'qexp'));
select pg_temp.q(:'laura', format('select set_quote_expiry_reminder(%L, true)::text', :'qopt'));
select pg_temp.q(:'laura', format('select set_quote_expiry_reminder(%L, true)::text', :'qhot'));
select pg_temp.ok((select remind_expiry from quotes where id = :'qexp'), 'R2. Laura lo activa en la suya');
select pg_temp.ok(pg_temp.err(:'laura', 'select claim_quote_expiry_reminders()') like 'permission denied%', 'R3. el reclamo es solo del servidor');
select claim_quote_expiry_reminders()::text as rem \gset
select pg_temp.ok(jsonb_array_length(:'rem'::jsonb) = 1 and (:'rem'::jsonb -> 0 ->> 'id') = :'qexp' and (:'rem'::jsonb -> 0 -> 'items' -> 0 ->> 'name') = 'Traslado',
                  'R4. sale el de la que vence mañana; no la que vence en 6 días ni la de quien pidió no recibir mensajes');
select pg_temp.ok(jsonb_array_length(claim_quote_expiry_reminders()) = 0, 'R5. una sola vez');
update quotes set valid_until = current_date + 2 where id = :'qexp';
select pg_temp.ok((select expiry_reminded_at is null from quotes where id = :'qexp'), 'R6. cambiar el vencimiento lo vuelve a programar');
update quotes set valid_until = current_date + 1 where id = :'qexp';
select pg_temp.q(:'laura', format('select set_quote_expiry_reminder(%L, false)::text', :'qexp'));
select pg_temp.ok(jsonb_array_length(claim_quote_expiry_reminders()) = 0, 'R7. apagado, no sale');
select pg_temp.q(:'laura', format('select set_quote_expiry_reminder(%L, true)::text', :'qexp'));

-- Aviso «abrió tu cotización»
update quotes set views = 1, first_viewed_at = now() - interval '3 minutes', last_viewed_at = now() - interval '3 minutes' where id = :'qhot';
update quotes set views = 1, first_viewed_at = now() - interval '2 hours', last_viewed_at = now() - interval '2 hours' where id = :'qped';
select pg_temp.ok(pg_temp.err(:'laura', 'select claim_hot_quotes()') like 'permission denied%', 'H1. el reclamo es solo del servidor');
select claim_hot_quotes()::text as hot \gset
select pg_temp.ok(jsonb_array_length(:'hot'::jsonb) = 1 and (:'hot'::jsonb -> 0 ->> 'id') = :'qhot' and (:'hot'::jsonb -> 0 ->> 'advisor_whatsapp') = '+573001112233'
                  and (:'hot'::jsonb -> 0 ->> 'advisor_name') = 'Laura Asesora' and (:'hot'::jsonb -> 0 -> 'items' -> 0 ->> 'experience_id') = 'parasail',
                  'H2. la que el cliente acaba de abrir, con el WhatsApp de quien la hizo (la abierta hace 2 horas ya no se avisa)');
select pg_temp.ok(jsonb_array_length(claim_hot_quotes()) = 0, 'H3. un aviso por visita');
update quotes set last_viewed_at = now(), views = 2 where id = :'qhot';
select pg_temp.ok(jsonb_array_length(claim_hot_quotes()) = 0, 'H4. si la vuelve a abrir enseguida, no se repite');
update quotes set hot_alerted_at = now() - interval '21 hours' where id = :'qhot';
select pg_temp.ok(jsonb_array_length(claim_hot_quotes()) = 1, 'H5. si vuelve a abrirla al día siguiente, otro aviso');
update quotes set last_viewed_at = now(), hot_alerted_at = null, online_paid_cop = 130000 where id = :'qped';
select pg_temp.ok(jsonb_array_length(claim_hot_quotes()) = 0, 'H6. si ya pagó en línea, no');
update quotes set online_paid_cop = null, hot_alerted_at = now() - interval '1 minute' where id = :'qped';

-- ---------- «Hoy» ----------
insert into booking_leads (id, created_at, items, holder_name, holder_email, holder_phone, summary, total_cop)
values (gen_random_uuid(), now() - interval '20 minutes', '[{"x":1}]', 'Web Nueva', 'w@x.co', '3209990011', 'Parasail', 130000),
       (gen_random_uuid(), now() - interval '5 days', '[{"x":1}]', 'Web Vieja', 'v@x.co', '3209990012', 'Parasail', 150000);
-- Un seguimiento atrasado de Laura (Ana ya es suya y es para hoy). Eva se la asigna el administrador.
select pg_temp.q(:'adm', format('select assign_prospect(%L, %L)::text', :'p6', :'laura'));
update prospects set followup_date = current_date - 2 where id = :'p6';

select pg_temp.q(:'laura', 'select crm_today()::text') as lt \gset
select pg_temp.ok((select array_agg(x ->> 'first_name' order by x ->> 'first_name') = '{Rita}' from jsonb_array_elements(:'lt'::jsonb -> 'hot') x), 'Y1. Laura: la cotización que el cliente abrió (no la de Pedro)');
select pg_temp.ok((select array_agg(x ->> 'first_name' order by x ->> 'first_name') = '{Ivo,Tom}' from jsonb_array_elements(:'lt'::jsonb -> 'expiring') x), 'Y2. las suyas que vencen mañana');
select pg_temp.ok((select array_agg(x ->> 'holder_name' order by x ->> 'followup_date') = '{"Eva Sur","Ana María Ruiz"}' from jsonb_array_elements(:'lt'::jsonb -> 'due') x),
                  'Y3. sus seguimientos: el atrasado primero, luego el de hoy');
select pg_temp.ok((select (x ->> 'owner_name') = 'Laura Asesora' and jsonb_typeof(x -> 'quotes') = 'array' and not (x ? 'sc_snapshot') from jsonb_array_elements(:'lt'::jsonb -> 'due') x where x ->> 'holder_name' = 'Eva Sur'),
                  'Y4. cada potencial con su dueño y sus cotizaciones');
select pg_temp.ok(jsonb_array_length(:'lt'::jsonb -> 'fresh') = 0, 'Y5. el asesor no ve los potenciales sin dueño (los asigna el administrador)');
select pg_temp.ok(jsonb_array_length(:'lt'::jsonb -> 'leads') = 0, 'Y6. ni «Sin pagar» de la web (es del administrador)');
select pg_temp.ok(:'lt'::jsonb -> 'counts' = '{"hot": 1, "expiring": 2, "due": 2, "late": 1, "fresh": 0, "leads": 0, "total": 5}'::jsonb, 'Y7. contadores: ' || (:'lt'::jsonb ->> 'counts'));
select pg_temp.ok(:'lt'::jsonb ->> 'whatsapp' = '+573001112233', 'Y8. trae su WhatsApp (para pedirlo si falta)');
select pg_temp.ok(pg_temp.q(:'laura', format('select crm_today(%L)::text', :'pedro'))::jsonb ->> 'user' = :'laura', 'Y9. el asesor siempre ve lo suyo');
select pg_temp.q(:'pedro', 'select crm_today()::text') as pt \gset
select pg_temp.ok(jsonb_array_length(:'pt'::jsonb -> 'hot') = 1 and jsonb_array_length(:'pt'::jsonb -> 'due') = 1 and jsonb_array_length(:'pt'::jsonb -> 'expiring') = 0,
                  'Y10. Pedro: su cotización abierta y su recordatorio de hoy');
select pg_temp.q(:'adm', 'select crm_today()::text') as at \gset
select pg_temp.ok((:'at'::jsonb -> 'counts' ->> 'hot')::int = 2 and (:'at'::jsonb -> 'counts' ->> 'due')::int = 3 and :'at'::jsonb -> 'user' = 'null'::jsonb, 'Y11. el administrador ve todo el equipo');
select pg_temp.ok((select array_agg(x ->> 'holder_name') = '{"Leo Gil"}' from jsonb_array_elements(:'at'::jsonb -> 'fresh') x)
  and (select array_agg(x ->> 'holder_name') = '{"Web Nueva"}' from jsonb_array_elements(:'at'::jsonb -> 'leads') x), 'Y11b. y los sin dueño y «Sin pagar» de la web recientes');
select pg_temp.ok((pg_temp.q(:'adm', format('select crm_today(%L)::text', :'pedro'))::jsonb -> 'counts' ->> 'hot')::int = 1, 'Y12. o lo de una persona');
select pg_temp.ok(pg_temp.err(gen_random_uuid(), 'select crm_today()') = 'forbidden', 'Y13. fuera del equipo, no');

-- ---------- Embudo ----------
select pg_temp.q(:'adm', format('select crm_funnel(%L, %L)::text', current_date - 1, current_date)) as f \gset
select pg_temp.ok(:'f'::jsonb -> 'pending' = '{"unowned": 1, "overdue": 1}'::jsonb, 'E1. abiertos por tomar y atrasados: ' || (:'f'::jsonb ->> 'pending'));
select pg_temp.ok((select (x ->> 'open_owned')::int = 2 and (x ->> 'overdue')::int = 1 from jsonb_array_elements(:'f'::jsonb -> 'by_advisor') x where x ->> 'name' = 'Laura Asesora'),
                  'E2. Laura: 2 potenciales abiertos a su cargo, 1 atrasado');
select pg_temp.ok((select (x ->> 'open_owned')::int = 2 and (x ->> 'overdue')::int = 0 from jsonb_array_elements(:'f'::jsonb -> 'by_advisor') x where x ->> 'name' = 'Pedro Asesor'),
                  'E3. Pedro: 2 abiertos, ninguno atrasado');

\echo '=== crm_today_scenarios: OK ==='
