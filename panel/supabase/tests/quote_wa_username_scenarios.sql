-- Pruebas de COTIZACIONES CON USUARIO DE WHATSAPP (sin celular): guardar con celular o usuario, el chat de Superchat (ch_…) por donde se
-- envían, convertirlas en venta, y lo que devuelven el recordatorio, el aviso al asesor y «Hoy». Contra Postgres real (supabase/tests/run.sh).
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

-- Una cotización con un producto libre: solo cambia el contacto.
create or replace function pg_temp.data(contact jsonb) returns jsonb language sql as
$$ select jsonb_build_object('first_name', 'Ana', 'valid_until', (current_date + 1)::text,
     'items', jsonb_build_array(jsonb_build_object('name', 'Traslado', 'per_person', false, 'unit_price_cop', 80000, 'date', (current_date + 3)::text))) || contact $$;

\set laura 'b3000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'laura', 'wu-laura@x.co');
insert into staff (user_id, role, full_name, whatsapp) values (:'laura', 'advisor', 'Laura Asesora', '+573001112233');

-- Un potencial de Superchat que escribe sin mostrar su número: solo su usuario y el chat (ch_…).
select (upsert_superchat_prospect('ct_wu1', 'Ana Sai', '', 'ana.sai', 'Velero', current_date + 9, 2, null, null, null, 'ch_AnaSai01')->>'id') as p1 \gset
update prospects set owner_id = :'laura' where id = :'p1';  -- (Superchat se lo asignó a Laura: el asesor solo atiende los suyos)

-- ---------- Guardar ----------
select pg_temp.ok(pg_temp.err(:'laura', format('select save_quote(null, %L::jsonb)', pg_temp.data('{}'))) = 'contact_required', 'G1. sin celular ni usuario no se guarda');
select pg_temp.ok(pg_temp.err(:'laura', format('select save_quote(null, %L::jsonb)', pg_temp.data('{"wa_username": "ana sai"}'))) = 'invalid_wa_username', 'G2. el usuario no lleva espacios');
select pg_temp.ok(pg_temp.err(:'laura', format('select save_quote(null, %L::jsonb)', pg_temp.data('{"wa_username": "ana.sai", "wa_handle_id": "xx"}'))) = 'invalid_data', 'G3. el chat de Superchat tiene su formato');
select pg_temp.ok(pg_temp.err(:'laura', format('select save_quote(null, %L::jsonb)', pg_temp.data('{"phone": "12"}'))) = 'invalid_phone', 'G4. un celular que no sirve sigue sin servir');

select pg_temp.q(:'laura', format('select save_quote(null, %L::jsonb)::text', pg_temp.data('{"wa_username": "@Ana.Sai"}'))) as q1 \gset
select pg_temp.ok((select phone = '' and wa_username = 'Ana.Sai' and wa_handle_id = 'ch_AnaSai01' from quotes where id = :'q1'),
                  'G5. solo con el usuario (sin la @): busca el chat del potencial con ese usuario, sin importar mayúsculas');
select pg_temp.q(:'laura', format('select save_quote(null, %L::jsonb)::text', pg_temp.data('{"wa_username": "otra.persona", "wa_handle_id": "ch_Otra02"}'))) as q2 \gset
select pg_temp.ok((select wa_handle_id = 'ch_Otra02' from quotes where id = :'q2'), 'G6. el chat que viene del potencial se guarda tal cual');
select pg_temp.q(:'laura', format('select save_quote(null, %L::jsonb)::text', pg_temp.data('{"wa_username": "nadie.conocido"}'))) as q3 \gset
select pg_temp.ok((select wa_username = 'nadie.conocido' and wa_handle_id is null from quotes where id = :'q3'), 'G7. un usuario sin chat conocido se guarda igual (se envía a mano)');
select pg_temp.q(:'laura', format('select save_quote(null, %L::jsonb)::text', pg_temp.data('{"phone": "3001234567", "wa_handle_id": "ch_Sobra03"}'))) as q4 \gset
select pg_temp.ok((select phone = '3001234567' and wa_username is null and wa_handle_id is null from quotes where id = :'q4'), 'G8. con celular y sin usuario, como siempre (no guarda un chat suelto)');
select pg_temp.q(:'laura', format('select save_quote(%L, %L::jsonb)::text', :'q3', pg_temp.data('{"phone": "3007654321"}')));
select pg_temp.ok((select phone = '3007654321' and wa_username is null from quotes where id = :'q3'), 'G9. al editarla se le puede poner el celular');
select pg_temp.ok((select count(*) from customers where phone_key is null) = 0, 'G10. sin celular no entra al directorio (y no falla)');

-- La base no deja una cotización sin celular ni usuario.
do $$ begin
  update quotes set wa_username = null where wa_username = 'Ana.Sai';
  raise exception 'no debió dejar';
exception when check_violation then raise notice 'ok  G11. la base exige celular o usuario';
end $$;

-- ---------- Enlazar al potencial y lo que devuelven los avisos ----------
select pg_temp.q(:'laura', format('select link_prospect(%L, %L)::text', :'p1', :'q3'));
update quotes set wa_handle_id = null where id = :'q1';
update quotes set prospect_id = :'p1' where id = :'q1';
select pg_temp.q(:'laura', format('select set_quote_expiry_reminder(%L, true)::text', :'q1'));
select claim_quote_expiry_reminders()::text as rem \gset
select pg_temp.ok((select x ->> 'wa_username' = 'Ana.Sai' and x ->> 'wa_handle_id' = 'ch_AnaSai01' and x ->> 'phone' = '' from jsonb_array_elements(:'rem'::jsonb) x where x ->> 'id' = :'q1'),
                  'R1. recordatorio: sin celular trae el usuario y el chat (del potencial enlazado si la cotización no lo tiene)');
update quotes set views = 1, first_viewed_at = now(), last_viewed_at = now() where id = :'q1';
select claim_hot_quotes()::text as hot \gset
select pg_temp.ok((select x ->> 'wa_username' = 'Ana.Sai' and x ->> 'advisor_whatsapp' = '+573001112233' from jsonb_array_elements(:'hot'::jsonb) x where x ->> 'id' = :'q1'), 'R2. aviso al asesor: con el usuario del cliente');
select pg_temp.q(:'laura', 'select crm_today()::text') as t \gset
select pg_temp.ok((select x ->> 'wa_username' = 'Ana.Sai' from jsonb_array_elements(:'t'::jsonb -> 'hot') x where x ->> 'id' = :'q1'), 'R3. «Hoy» la muestra con su usuario');

-- ---------- Venderla ----------
select pg_temp.q(:'laura', format('select convert_quote(%L, 0, null)::text', :'q1'));
select pg_temp.ok((select q.status = 'sold' and b.holder_phone = '' and b.booking_status = 'confirmed'
                     from quotes q join quote_items i on i.quote_id = q.id join bookings b on b.id = i.booking_id where q.id = :'q1'), 'V1. se convierte en venta aunque no tenga celular');

\echo '=== quote_wa_username_scenarios: OK ==='
