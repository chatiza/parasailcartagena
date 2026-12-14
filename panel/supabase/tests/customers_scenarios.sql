-- Pruebas del DIRECTORIO DE CLIENTES (Reservas → Clientes): la ficha se crea y se actualiza sola desde reservas, cotizaciones, potenciales
-- y «Sin pagar»; un cliente por celular; qué nombre gana; cifras; permisos; y que nunca impida guardar una venta. Contra Postgres real.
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

\set adm 'e0000000-0000-0000-0000-000000000001'
\set asesor 'e0000000-0000-0000-0000-000000000002'
\set prov 'e0000000-0000-0000-0000-0000000000a1'
\set provuser 'e0000000-0000-0000-0000-000000000004'
insert into auth.users (id, email) values (:'adm', 'cu-admin@x.co'), (:'asesor', 'cu-asesor@x.co'), (:'provuser', 'cu-prov@x.co');
insert into providers (id, name) values (:'prov', 'Proveedor CU');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin CU'), (:'asesor', 'advisor', 'Laura Asesora');
insert into staff (user_id, role, full_name, provider_id) values (:'provuser', 'provider', 'Prov CU', :'prov');
-- El producto Parasail lo siembra la base inactivo y sin precio (la tarifa real la pone el administrador): para la prueba se activa con un precio.
select id as cab from sale_products where experience_id = 'parasail' limit 1 \gset
update sale_products set active = true, price_cop = 130000, times = '{05:00,17:00}' where id = :'cab';

-- ---------- Normalización ----------
select pg_temp.ok(phone_key('+57 300 111 2233') = '3001112233' and phone_key('3001112233') = '3001112233' and phone_key('12') is null, 'N1. un celular con o sin +57 es la misma llave; uno muy corto no tiene llave');
select pg_temp.ok(plain_text('Ángela PÉREZ Muñoz') = 'angela perez munoz', 'N2. sin tildes ni mayúsculas');
select pg_temp.ok(customer_name('  Ana   Pérez ') = 'Ana Pérez' and customer_name('Sin nombre') = '' and customer_name('+573001112233') = '', 'N3. «Sin nombre» o un número no son nombre');
select pg_temp.ok(prospect_real_name('anap_wa', '', 'anap_wa') = '' and prospect_real_name('+573001112233', '+573001112233', null) = '' and prospect_real_name('Ana', '+57300', 'anap') = 'Ana', 'N4. en un potencial, el usuario de WhatsApp o el celular no son nombre');

-- ---------- Se crea solo ----------
-- 1) Potencial de Superchat (nombre del perfil de WhatsApp: débil).
select upsert_superchat_prospect('ct_cu1', 'Anita WA', '+573001112233', null, 'Parasail', current_date + 20, 2, null, null) \gset
select pg_temp.ok((select name = 'Anita WA' and not name_strong and phone_key = '3001112233' from customers where phone_key = '3001112233'), 'C1. un potencial crea la ficha (con el nombre de Superchat)');
-- Un potencial sin celular no entra; uno con «Sin nombre» entra sin nombre.
select upsert_superchat_prospect('ct_cu2', 'Luis', '', '@luis', 'Parasail', null, null, null, null) \gset
select upsert_superchat_prospect('ct_cu3', 'Sin nombre', '+573115550000', null, 'Parasail', null, null, null, null) \gset
select upsert_superchat_prospect('ct_cu4', 'carlos_wa', '+573125550000', 'carlos_wa', 'Parasail', null, null, null, null) \gset
select pg_temp.ok((select count(*) from customers) = 3 and (select name from customers where phone_key = '3115550000') = '' and (select name from customers where phone_key = '3125550000') = '', 'C2. sin celular no hay ficha; «Sin nombre» o el usuario de WhatsApp no se guardan como nombre');

-- 2) Cotización con el celular escrito de otra forma: la MISMA ficha; el nombre escrito gana al de Superchat; correo y hotel.
select pg_temp.q(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object(
  'first_name', 'Ana', 'last_name', 'Pérez', 'phone', '3001112233', 'email', 'Ana@Correo.co', 'hotel', 'Hotel Sol', 'valid_until', (current_date + 7)::text,
  'items', jsonb_build_array(jsonb_build_object('product_id', :'cab', 'date', (current_date + 20)::text, 'start_time', '17:00', 'adults', 2, 'unit_price_cop', 130000))))) as q1 \gset
select pg_temp.ok((select count(*) from customers where phone_key = '3001112233') = 1, 'C3. +57 300… y 300… son el mismo cliente');
select pg_temp.ok((select name = 'Ana Pérez' and name_strong and email = 'ana@correo.co' and hotel = 'Hotel Sol' from customers where phone_key = '3001112233'), 'C4. el nombre escrito gana al de Superchat; correo y hotel');
-- Superchat vuelve a avisar con otro nombre: no pisa el escrito.
select upsert_superchat_prospect('ct_cu1', 'Anita Nueva', '+573001112233', null, 'Parasail', current_date + 20, 2, null, null) \gset
select pg_temp.ok((select name from customers where phone_key = '3001112233') = 'Ana Pérez', 'C5. un nombre de Superchat nunca pisa uno escrito');

-- 3) Venta manual (sin correo): el nombre más reciente gana; el correo y el hotel de antes se conservan.
select pg_temp.q(:'asesor', format($$select create_manual_sale('whatsapp', 'Ana María', 'Pérez', '+57 300 111 2233', %L, null, current_date + 20, '17:00', null, null, 2, 260000, 0, 0, null, null, 'us', 2, 0)$$, :'cab')) as s1 \gset
select pg_temp.ok((select name = 'Ana María Pérez' and email = 'ana@correo.co' and hotel = 'Hotel Sol' from customers where phone_key = '3001112233'), 'C6. la venta más reciente corrige el nombre; un correo vacío no borra el que había');
select pg_temp.ok((select count(*) from customers) = 3, 'C7. sigue habiendo un solo cliente por celular');

-- 4) «Sin pagar» de la web: otro cliente, con su correo y alojamiento.
insert into booking_leads (id, items, holder_name, holder_email, holder_phone, lodging, summary, total_cop)
values (gen_random_uuid(), '[{"x":1}]', 'Eva Ruiz', 'eva@x.co', '3209998877', 'Hostal Mar', 'Parasail', 130000);
select pg_temp.ok((select name = 'Eva Ruiz' and email = 'eva@x.co' and hotel = 'Hostal Mar' and name_strong from customers where phone_key = '3209998877'), 'C8. un cliente «Sin pagar» de la web también entra');

-- ---------- Cifras de la ficha (el administrador ve todo) ----------
select pg_temp.q(:'adm', format($$select create_manual_sale('call', 'Ana María', 'Pérez', '3001112233', %L, null, current_date + 25, '05:00', null, null, 1, 130000, 10000, 0, null, null, 'us', 1, 0)$$, :'cab')) as s2 \gset
select pg_temp.q(:'adm', format($$select create_manual_sale('call', 'Ana María', 'Pérez', '3001112233', %L, null, current_date + 30, '05:00', null, null, 1, 130000, 0, 0, null, null, 'us', 1, 0)$$, :'cab')) as s3 \gset
update bookings set booking_status = 'cancelled' where id = :'s3';
select pg_temp.ok(pg_temp.q(:'adm', $$select purchases::text from customers_panel where phone_key = '3001112233'$$) = '2', 'P1. compras: las confirmadas (una anulada no cuenta)');
select pg_temp.ok(pg_temp.q(:'adm', $$select spent_cop::text from customers_panel where phone_key = '3001112233'$$) = (260000 + 120000)::text, 'P2. valor comprado: total menos descuento');
select pg_temp.ok(pg_temp.q(:'adm', $$select last_purchase_date::text from customers_panel where phone_key = '3001112233'$$) = (current_date + 25)::text, 'P3. última compra: la de fecha más reciente');
select pg_temp.ok(pg_temp.q(:'adm', $$select (open_quotes = 1 and open_prospects = 0)::text from customers_panel where phone_key = '3001112233'$$) = 'true', 'P4. su cotización sigue abierta; su potencial ya no (la venta lo cerró)');
select pg_temp.ok(pg_temp.q(:'adm', $$select (open_prospects = 1 and open_quotes = 0)::text from customers_panel where phone_key = '3125550000'$$) = 'true', 'P4b. potencial abierto de otro cliente');
select pg_temp.ok(pg_temp.q(:'adm', $$select (purchases = 0 and spent_cop is null)::text from customers_panel where phone_key = '3209998877'$$) = 'true', 'P5. sin compras: 0');
select pg_temp.ok(pg_temp.q(:'adm', $$select count(*)::text from customers_panel where search like '%perez%' and search like '%ana%'$$) = '1', 'P6. se busca sin tildes por nombre');

-- ---------- Historial ----------
select pg_temp.q(:'adm', format($$select customer_detail(id)::text from customers where phone_key = '3001112233'$$)) as det \gset
select pg_temp.ok((:'det'::jsonb -> 'customer' ->> 'name') = 'Ana María Pérez' and not ((:'det'::jsonb -> 'customer') ? 'search'), 'H1. la ficha trae al cliente');
select pg_temp.ok(jsonb_array_length(:'det'::jsonb -> 'bookings') = 3 and jsonb_array_length(:'det'::jsonb -> 'quotes') = 1 and jsonb_array_length(:'det'::jsonb -> 'prospects') = 1, 'H2. reservas (también la anulada), cotizaciones y potenciales');
select pg_temp.ok((select count(*) from jsonb_array_elements(:'det'::jsonb -> 'bookings') x where (x ->> 'is_sale')::boolean) = 2, 'H3. marca cuáles son compras');
select pg_temp.ok(pg_temp.err(:'adm', format('select customer_detail(%L)', gen_random_uuid())) = 'not_found', 'H4. cliente que no existe');


-- ---------- El asesor (vendedor): solo sus clientes, y de cada uno solo lo suyo ----------
select pg_temp.ok(pg_temp.q(:'asesor', 'select count(*)::text from customers_panel') = '1' and pg_temp.q(:'asesor', 'select count(*)::text from customers') = '1', 'R1. el asesor solo ve los clientes con una venta, cotización o potencial suyo');
select pg_temp.ok(pg_temp.q(:'asesor', $$select purchases || '|' || spent_cop || '|' || open_quotes from customers_panel where phone_key = '3001112233'$$) = '1|260000|1', 'R2. y en sus cifras cuentan solo sus ventas y sus cotizaciones (no las del administrador)');
select pg_temp.q(:'asesor', format($$select customer_detail(id)::text from customers_panel where phone_key = '3001112233'$$)) as mine \gset
select pg_temp.ok(jsonb_array_length(:'mine'::jsonb -> 'bookings') = 1 and jsonb_array_length(:'mine'::jsonb -> 'quotes') = 1 and jsonb_array_length(:'mine'::jsonb -> 'prospects') = 1
  and jsonb_array_length(:'mine'::jsonb -> 'leads') = 0, 'R3. en la ficha: solo su venta, su cotización y el potencial que cerró su venta (ni las ventas del administrador ni «Sin pagar»)');
select id as eva from customers where phone_key = '3209998877' \gset
select pg_temp.ok(pg_temp.err(:'asesor', format('select customer_detail(%L)', :'eva')) = 'not_found', 'R4. la ficha de un cliente que no es suyo no existe para él');
select pg_temp.ok(pg_temp.err(:'asesor', $$select set_customer_stay('3209998877', current_date, current_date + 3)$$) = 'not_found', 'R5. ni le cambia la estadía');
select pg_temp.ok(pg_temp.err(:'asesor', $$select set_customer_stay('3001112233', current_date, current_date + 3)$$) is null, 'R6. a su cliente sí');

-- ---------- Permisos ----------
select pg_temp.ok(pg_temp.q(:'provuser', 'select count(*)::text from customers_panel') = '0', 'S1. el proveedor no ve clientes');
select pg_temp.ok(pg_temp.q(:'provuser', 'select count(*)::text from customers') = '0', 'S2. ni en la tabla');
select id as ana from customers where phone_key = '3001112233' \gset
select pg_temp.ok(pg_temp.err(:'provuser', format('select customer_detail(%L)', :'ana')) = 'forbidden', 'S3. ni su historial');
select pg_temp.ok(pg_temp.err(:'asesor', $$insert into customers (phone_key, phone, first_seen_at, last_seen_at) values ('3000000000', '3000000000', now(), now())$$) like 'permission denied%', 'S4. nadie escribe la tabla directo');
select pg_temp.ok(pg_temp.err(:'asesor', $$select customer_touch('3000000000', 'X', null, null, now(), true)$$) like 'permission denied%', 'S5. ni llama la función interna');
select pg_temp.ok(pg_temp.err(:'asesor', 'select customers_backfill()') like 'permission denied%', 'S6. la carga inicial es solo del servidor');

-- ---------- Carga inicial: reconstruye lo mismo ----------
create temp table antes as select phone_key, name, name_strong, email, hotel, phone from customers;
delete from customers;
select pg_temp.ok(customers_backfill() = 4, 'B1. la carga inicial encuentra los 4 clientes');
select pg_temp.ok(not exists (select phone_key, name, name_strong, email, hotel, phone from antes except select phone_key, name, name_strong, email, hotel, phone from customers), 'B2. y llega a las mismas fichas (nombre, celular, correo y hotel)');
select pg_temp.ok(customers_backfill() = 4, 'B3. repetirla no duplica');

-- ---------- Nunca impide una venta ----------
create or replace function public.customer_touch(p_phone text, p_name text, p_email text, p_hotel text, p_at timestamptz, p_strong boolean) returns void
language plpgsql as $$ begin raise exception 'falla simulada'; end $$;
select pg_temp.q(:'asesor', format($$select create_manual_sale('whatsapp', 'Leo', 'Paz', '3157776655', %L, null, current_date + 9, '17:00', null, null, 1, 130000, 0, 0, null, null, 'us', 1, 0)$$, :'cab')) as s4 \gset
select pg_temp.ok((select count(*) from bookings where id = :'s4') = 1, 'F1. si el directorio falla, la venta se guarda igual');

\echo '=== customers_scenarios: OK ==='
