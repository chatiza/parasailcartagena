-- «Anuncios» · atribución por anuncio (ad_attribution) contra Postgres real: enlace por celular, regla de llegada, qué cuenta como venta,
-- permisos y estado de la sincronización. Ejecutar con supabase/tests/run.sh (después de las migraciones).
-- Autónomo y a prueba de base compartida: sus códigos (PC-AD991, PC-AD992) y celulares son propios, y las cuentas generales se miden contra
-- una línea base tomada antes de sembrar.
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

-- ---------- Datos base ----------
\set adm 'ad000000-0000-0000-0000-000000000001'
\set asesor 'ad000000-0000-0000-0000-000000000002'
\set recep 'ad000000-0000-0000-0000-000000000003'
\set prov 'ad000000-0000-0000-0000-000000000004'
\set provid 'ad0c0001-0000-0000-0000-000000000001'

insert into auth.users (id, email) values (:'adm', 'aa-admin@x.co'), (:'asesor', 'aa-asesor@x.co'), (:'recep', 'aa-recepcion@x.co'), (:'prov', 'aa-proveedor@x.co');
insert into providers (id, name) values (:'provid', 'Proveedor AA');
insert into staff (user_id, role, full_name, provider_id) values
  (:'adm', 'admin', 'Admin AA', null), (:'asesor', 'advisor', 'Asesora AA', null), (:'recep', 'availability', 'Disponibilidad AA', null), (:'prov', 'provider', 'Proveedor AA', :'provid');

-- Línea base (otras pruebas pueden haber dejado ventas de hoy en la misma base).
select pg_temp.q(:'adm', $$select ad_attribution()::text$$) as base \gset

-- ---------- Clientes de Superchat (los escribe el servidor con la llave de servicio; aquí, el superusuario) ----------
-- A y B llegaron por el anuncio AD991 hace un minuto; C no tiene código; E tiene código pero es un celular que no compra.
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at, origin, ad_code) values
  ('ct_AA0001', 'cv_AA0001', 'mc_AA', '3001119901', now() - interval '1 minute', 'PC-AD991', 'PC-AD991'),
  ('ct_AA0002', 'cv_AA0002', 'mc_AA', '3001119902', now() - interval '1 minute', 'PC-AD991', 'PC-AD991'),
  ('ct_AA0003', 'cv_AA0003', 'mc_AA', '3001119903', now() - interval '1 minute', 'Otro', null),
  ('ct_AA0005', 'cv_AA0005', 'mc_AA', '3001119905', now() - interval '1 minute', 'PC-AD992', 'PC-AD992');

-- ---------- Ventas: la misma persona con formatos distintos de celular ----------
select pg_temp.q(:'asesor', $$select create_manual_sale('whatsapp', 'Ana', 'AA', '+57 300 111 9901', null, 'Cabalgata', current_date + 5, '09:00', null, null, 2, 300000, 0, 100000, 'nequi', null, 'us', 2, 0)$$) as s1 \gset
select pg_temp.q(:'asesor', $$select create_manual_sale('whatsapp', 'Beto', 'AA', '(300) 111-9902', null, 'Cabalgata', current_date + 5, '10:00', null, null, 4, 500000, 50000, 100000, 'nequi', null, 'us', 3, 1)$$) as s2 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('call', 'Caro', 'AA', '300-111-9903', null, 'Cabalgata', current_date + 6, '11:00', null, null, 2, 200000, 0, 100000, 'efectivo', null, 'us', 2, 0)$$) as s3 \gset
-- Una venta que se cancela NO cuenta (aunque su celular tenga anuncio).
select pg_temp.q(:'asesor', $$select create_manual_sale('whatsapp', 'Ana', 'AA', '3001119901', null, 'Cabalgata', current_date + 6, '12:00', null, null, 2, 999000, 0, 100000, 'nequi', null, 'us', 2, 0)$$) as s5 \gset
update bookings set booking_status = 'cancelled' where id = :'s5';
-- La misma Ana vuelve y compra por la WEB: esa venta ya se registra como «web» y NO se enlaza con anuncios (ni cuenta como «sin anuncio»).
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('ad0b0001-0000-0000-0000-000000000007', 'cabalgata', current_date + 7, 'afternoon', 'h1', 2, 0, 260000, 52000, 'Ana AA', 'a@x.co', '+573001119901', 'Hotel Sol', 'pending_payment');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-AA-7' where id = 'ad0b0001-0000-0000-0000-000000000007';
-- Un celular con pocos dígitos no se puede enlazar (se registra como venta por WhatsApp para probar la causa «no_phone»).
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('ad0b0001-0000-0000-0000-000000000006', 'cabalgata', current_date + 7, 'afternoon', 'h1', 2, 0, 130000, 26000, 'Corto AA', 'c@x.co', '+573001', 'Hotel Sol', 'pending_payment');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-AA-6' where id = 'ad0b0001-0000-0000-0000-000000000006';
update bookings set sale_channel = 'whatsapp' where id = 'ad0b0001-0000-0000-0000-000000000006';
-- D: escribió por el anuncio AD992 DESPUÉS de haber comprado: esa compra no es de ese anuncio.
select pg_temp.q(:'adm', $$select create_manual_sale('call', 'Dani', 'AA', '300 111 9904', null, 'Cabalgata', current_date + 6, '13:00', null, null, 2, 100000, 0, 100000, 'efectivo', null, 'us', 2, 0)$$) as s4 \gset
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at, origin, ad_code)
values ('ct_AA0004', 'cv_AA0004', 'mc_AA', '3001119904', now() + interval '5 minutes', 'PC-AD992', 'PC-AD992');

-- Una venta de alguien que no escribió desde ese número (o que la sincronización aún no trajo): sin ningún cliente de Superchat con ese celular.
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Fer', 'AA', '300 111 9906', null, 'Cabalgata', current_date + 6, '14:00', null, null, 1, 80000, 0, 40000, 'nequi', null, 'us', 1, 0)$$) as s8 \gset

select pg_temp.q(:'adm', $$select ad_attribution()::text$$) as r \gset

select pg_temp.ok((:'r'::jsonb->'sales'->>'count')::int - (:'base'::jsonb->'sales'->>'count')::int = 7, 'A1. cuentan 7 ventas nuevas (la cancelada no)');
select pg_temp.ok((:'r'::jsonb->'sales'->>'revenue_cop')::bigint - (:'base'::jsonb->'sales'->>'revenue_cop')::bigint = 300000 + 450000 + 200000 + 260000 + 130000 + 100000 + 80000, 'A2. en valor neto (el descuento se resta): 1.520.000');
select pg_temp.ok((:'r'::jsonb->'attributed'->>'count')::int - (:'base'::jsonb->'attributed'->>'count')::int = 2, 'A3. 2 ventas se enlazan con un anuncio: Ana y Beto (por WhatsApp); la compra web de Ana NO');
select pg_temp.ok((:'r'::jsonb->'attributed'->>'revenue_cop')::bigint - (:'base'::jsonb->'attributed'->>'revenue_cop')::bigint = 300000 + 450000, 'A4. por 750.000');

-- El celular se enlaza sin importar el formato: +57 300…, (300) 111-…, 300-111-…, con espacios.
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r'::jsonb->'by_code') x where x->>'code' = 'PC-AD991' and (x->>'sales')::int = 2 and (x->>'revenue_cop')::bigint = 750000), 'B1. PC-AD991: 2 ventas por 750.000 sin importar cómo esté escrito el celular (+57 300…, (300) 111-…)');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r'::jsonb->'by_code') x where x->>'code' = 'PC-AD991' and (x->>'leads')::int = 2), 'B2. y 2 clientes llegaron por ese anuncio este mes');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(:'r'::jsonb->'by_code') x where x->>'code' = 'PC-AD992' and (x->>'sales')::int > 0), 'B3. una compra anterior a la llegada del cliente NO es de ese anuncio');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r'::jsonb->'by_code') x where x->>'code' = 'PC-AD992' and (x->>'leads')::int >= 1) or (select count(*) from superchat_leads where ad_code = 'PC-AD992' and public.bogota_date(arrived_at) > public.bogota_date(now())) > 0, 'B4. el cliente de AD992 sí cuenta como llegada (si no cae en otro día)');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(:'r'::jsonb->'by_code') x where x->>'code' is null), 'B5. sin código no hay fila (el cliente «Otro» no inventa un anuncio)');
select pg_temp.ok((:'r'::jsonb->'leads'->>'total')::int - (:'base'::jsonb->'leads'->>'total')::int >= 3, 'B6. los clientes del mes se cuentan (con o sin código)');
select pg_temp.ok((:'r'::jsonb->'leads'->>'with_code')::int >= (:'base'::jsonb->'leads'->>'with_code')::int + 2, 'B7. y cuántos traen código de anuncio');

-- Qué pasa cuando el cliente tiene dos chats/anuncios: gana el primero que llegó (primer contacto).
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at, origin, ad_code)
values ('ct_AA0009', 'cv_AA0009', 'mc_AA', '3001119901', now() - interval '30 seconds', 'PC-AD992', 'PC-AD992');
select pg_temp.q(:'adm', $$select ad_attribution()::text$$) as r2 \gset
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r2'::jsonb->'by_code') x where x->>'code' = 'PC-AD991' and (x->>'sales')::int = 2), 'C1. si el mismo celular tiene dos clientes con anuncio, se lleva la venta el PRIMERO que llegó');

-- ---------- Las ventas de la web ya se registran como «web» ----------
select pg_temp.ok((:'r'::jsonb->'web'->>'count')::int - (:'base'::jsonb->'web'->>'count')::int = 1, 'H1. la compra web de Ana se cuenta como «web» (1), aparte');
select pg_temp.ok((:'r'::jsonb->'web'->>'revenue_cop')::bigint - (:'base'::jsonb->'web'->>'revenue_cop')::bigint = 260000, 'H2. por 260.000');
select pg_temp.ok((:'r'::jsonb->'attributable'->>'count')::int - (:'base'::jsonb->'attributable'->>'count')::int = 6, 'H3. solo las ventas por WhatsApp y llamada se atribuyen a anuncios (6)');
select pg_temp.ok((:'r'::jsonb->'web'->>'count')::int + (:'r'::jsonb->'attributable'->>'count')::int = (:'r'::jsonb->'sales'->>'count')::int, 'H4. web + por WhatsApp/llamada = todas las ventas del mes (nada se pierde)');
select pg_temp.ok((:'r'::jsonb->'web'->>'revenue_cop')::bigint + (:'r'::jsonb->'attributable'->>'revenue_cop')::bigint = (:'r'::jsonb->'sales'->>'revenue_cop')::bigint, 'H5. y en dinero también');

-- ---------- Por qué una venta no tiene anuncio ----------
select pg_temp.ok((:'r'::jsonb->'unattributed'->>'no_code')::int - (:'base'::jsonb->'unattributed'->>'no_code')::int = 1, 'W1. «no_code»: Caro tiene cliente en Superchat pero sin origen anotado (1)');
select pg_temp.ok((:'r'::jsonb->'unattributed'->>'late')::int - (:'base'::jsonb->'unattributed'->>'late')::int = 1, 'W2. «late»: Dani escribió por un anuncio DESPUÉS de comprar (1)');
select pg_temp.ok((:'r'::jsonb->'unattributed'->>'no_phone')::int - (:'base'::jsonb->'unattributed'->>'no_phone')::int = 1, 'W3. «no_phone»: la reserva con celular de 6 dígitos no se puede enlazar (1)');
select pg_temp.ok((:'r'::jsonb->'unattributed'->>'no_lead')::int - (:'base'::jsonb->'unattributed'->>'no_lead')::int = 1, 'W4. «no_lead»: Fer no tiene ningún cliente de Superchat con ese celular (1)');
select pg_temp.ok(
  ((:'r'::jsonb->'attributable'->>'count')::int - (:'r'::jsonb->'attributed'->>'count')::int)
  = (select sum(v::int) from jsonb_each_text(:'r'::jsonb->'unattributed') x(k, v)), 'W5. las cuatro causas suman EXACTAMENTE las ventas por WhatsApp/llamada sin anuncio (nada queda sin explicar, y la web no entra)');
select pg_temp.ok((:'base'::jsonb->'unattributed') is not null and (select sum(v::int) from jsonb_each_text(:'base'::jsonb->'unattributed') x(k, v)) = (:'base'::jsonb->'attributable'->>'count')::int - (:'base'::jsonb->'attributed'->>'count')::int, 'W6. y también en la línea base (con datos de otras pruebas)');

-- ---------- «Ver cuáles»: la lista de ventas sin anuncio ----------
select pg_temp.q(:'adm', $$select ad_attribution()::text$$) as rl \gset
select pg_temp.ok(jsonb_typeof(:'rl'::jsonb->'unattributed_sales') = 'array', 'L0. el resultado trae la lista de ventas sin anuncio');
select pg_temp.ok((select count(*) from jsonb_array_elements(:'rl'::jsonb->'unattributed_sales') x where x->>'name' like '%AA') = 4, 'L1. las 4 ventas nuevas sin anuncio (Caro, Dani, Corto y Fer) están en la lista');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(:'rl'::jsonb->'unattributed_sales') x where x->>'name' in ('Ana AA', 'Beto AA')), 'L2. las que SÍ tienen anuncio (Ana y Beto), la web y la cancelada NO están');
select pg_temp.ok((select x->>'reason' from jsonb_array_elements(:'rl'::jsonb->'unattributed_sales') x where x->>'name' = 'Caro AA') = 'no_code'
  and (select x->>'reason' from jsonb_array_elements(:'rl'::jsonb->'unattributed_sales') x where x->>'name' = 'Dani AA') = 'late'
  and (select x->>'reason' from jsonb_array_elements(:'rl'::jsonb->'unattributed_sales') x where x->>'name' = 'Corto AA') = 'no_phone'
  and (select x->>'reason' from jsonb_array_elements(:'rl'::jsonb->'unattributed_sales') x where x->>'name' = 'Fer AA') = 'no_lead', 'L3. cada una trae su causa: no_code, late, no_phone y no_lead');
select pg_temp.ok((select (x->>'net_cop')::bigint = 80000 and x->>'channel' = 'whatsapp' and x->>'phone' like '%9906' and coalesce(x->>'product', '') <> '' and (x->>'date')::date = public.bogota_date(now())
                     from jsonb_array_elements(:'rl'::jsonb->'unattributed_sales') x where x->>'name' = 'Fer AA'), 'L4. y su valor neto, canal, celular, producto y fecha (hoy, hora de Colombia)');
select pg_temp.ok((select count(*) from (select distinct jsonb_object_keys(x) k from jsonb_array_elements(:'rl'::jsonb->'unattributed_sales') x) t) = 8
  and not exists (select 1 from jsonb_array_elements(:'rl'::jsonb->'unattributed_sales') x, jsonb_object_keys(x) k where k not in ('id', 'date', 'channel', 'net_cop', 'name', 'phone', 'product', 'reason')), 'L5. cada fila trae solo esos 8 campos (id, fecha, canal, valor, cliente, celular, producto y causa)');
-- Con muchas ventas sin anuncio, la lista trae las 50 más recientes (el conteo de causas sigue diciendo el total).
do $$
declare i int;
begin
  for i in 1..55 loop
    perform pg_temp.q('ad000000-0000-0000-0000-000000000002'::uuid, format($q$select create_manual_sale('whatsapp', 'Masa%s', 'AA', '30011188%s', null, 'Cabalgata', current_date + 8, '15:00', null, null, 1, 50000, 0, 10000, 'nequi', null, 'us', 1, 0)$q$, i, lpad(i::text, 2, '0')));
  end loop;
end $$;
select pg_temp.q(:'adm', $$select ad_attribution()::text$$) as rm \gset
select pg_temp.ok(jsonb_array_length(:'rm'::jsonb->'unattributed_sales') = 50, 'L6. con más de 50 ventas sin anuncio, la lista trae solo las 50 más recientes');
select pg_temp.ok((select sum(v::int) from jsonb_each_text(:'rm'::jsonb->'unattributed') x(k, v)) >= 59, 'L7. y las causas siguen contando todas (' || (select sum(v::int) from jsonb_each_text(:'rm'::jsonb->'unattributed') x(k, v)) || ')');
select pg_temp.ok(pg_temp.err(:'asesor', $$select ad_attribution()$$) like '%forbidden%', 'L8. la lista (con nombres y celulares) es solo del administrador');

-- ---------- Título del anuncio: a qué anuncios les falta su rama en el flujo de Superchat ----------
select pg_temp.ok(exists (select 1 from information_schema.columns where table_name = 'superchat_leads' and column_name = 'ad_title'), 'T0. la tabla guarda el título del anuncio');
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at, origin, ad_code, ad_title) values
  ('ct_AA0011', 'cv_AA0011', 'mc_AA', '3001119911', now() - interval '1 minute', 'Otro', null, 'Velero amanecer AA'),
  ('ct_AA0012', 'cv_AA0012', 'mc_AA', '3001119912', now() - interval '1 minute', 'Otro', null, 'Velero amanecer AA'),
  ('ct_AA0013', 'cv_AA0013', 'mc_AA', '3001119913', now() - interval '1 minute', 'Otro', null, 'Velero amanecer AA'),
  ('ct_AA0014', 'cv_AA0014', 'mc_AA', '3001119914', now() - interval '1 minute', 'Otro', null, 'Paddle drone AA'),
  ('ct_AA0015', 'cv_AA0015', 'mc_AA', '3001119915', now() - interval '1 minute', 'PC-AD991', 'PC-AD991', 'Cabalgata AA'),
  ('ct_AA0016', 'cv_AA0016', 'mc_AA', '3001119916', now() - interval '40 days', 'Otro', null, 'Viejo AA'),
  ('ct_AA0017', 'cv_AA0017', 'mc_AA', '3001119917', now() - interval '1 minute', 'Otro', null, null);
select pg_temp.q(:'adm', $$select ad_attribution()::text$$) as rt \gset
select pg_temp.ok((:'rt'::jsonb->'leads'->>'untagged')::int - (:'base'::jsonb->'leads'->>'untagged')::int = 4, 'T1. 4 clientes del mes entraron por un anuncio (traen título) y no tienen código');
select pg_temp.ok((select (x->>'leads')::int from jsonb_array_elements(:'rt'::jsonb->'untagged_titles') x where x->>'title' = 'Velero amanecer AA') = 3
  and (select (x->>'leads')::int from jsonb_array_elements(:'rt'::jsonb->'untagged_titles') x where x->>'title' = 'Paddle drone AA') = 1, 'T2. se agrupan por título: «Velero amanecer» 3 clientes, «Paddle drone» 1');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(:'rt'::jsonb->'untagged_titles') x where x->>'title' in ('Cabalgata AA', 'Viejo AA')), 'T3. un título que sí recibió su código NO sale, ni uno de otro mes');
select pg_temp.ok((select (x->>'title') from jsonb_array_elements(:'rt'::jsonb->'untagged_titles') x where x->>'title' like '%AA' limit 1) = 'Velero amanecer AA', 'T4. y ordenados del que más clientes tiene al que menos');
select pg_temp.ok((:'rt'::jsonb->'leads'->>'untagged')::int >= (select sum((x->>'leads')::int) from jsonb_array_elements(:'rt'::jsonb->'untagged_titles') x), 'T5. el total de clientes sin código nunca es menor que la suma de los títulos listados');
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at, origin, ad_code, ad_title)
select 'ct_AB' || lpad(i::text, 4, '0'), 'cv_AB' || lpad(i::text, 4, '0'), 'mc_AA', null, now() - interval '1 minute', 'Otro', null, 'Título extra AA ' || lpad(i::text, 2, '0') from generate_series(1, 12) i;
select pg_temp.q(:'adm', $$select ad_attribution()::text$$) as rt2 \gset
select pg_temp.ok(jsonb_array_length(:'rt2'::jsonb->'untagged_titles') = 10, 'T6. la lista trae como máximo los 10 títulos con más clientes');
select pg_temp.ok((:'rt2'::jsonb->'leads'->>'untagged')::int - (:'rt'::jsonb->'leads'->>'untagged')::int = 12, 'T7. y el total cuenta a todos los clientes sin código, también los de los títulos que no caben');
do $$
begin
  begin insert into superchat_leads (contact_id, conversation_id, channel_id, arrived_at, ad_title) values ('ct_BAD4', 'cv_BAD4', 'mc_BAD', now(), repeat('x', 201)); raise exception 'FALLÓ: aceptó un título de más de 200 caracteres'; exception when check_violation then null; end;
  insert into superchat_leads (contact_id, conversation_id, channel_id, arrived_at, ad_title) values ('ct_BAD5', 'cv_BAD5', 'mc_BAD', now() - interval '60 days', repeat('x', 200));
  raise notice 'ok  T8. la base rechaza un título de más de 200 caracteres (y acepta uno de 200)';
end $$;

-- ---------- Permisos ----------
select pg_temp.ok(pg_temp.err(:'asesor', $$select ad_attribution()$$) like '%forbidden%', 'P1. un asesor no ve la atribución');
select pg_temp.ok(pg_temp.err(:'recep', $$select ad_attribution()$$) like '%forbidden%', 'P1b. control de disponibilidad tampoco');
select pg_temp.ok(pg_temp.err(:'prov', $$select ad_attribution()$$) like '%forbidden%', 'P1c. ni el proveedor');
select pg_temp.ok(pg_temp.err(null, $$select ad_attribution()$$) like '%forbidden%', 'P1d. ni sin sesión');
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*)::text from superchat_leads$$)::int = 0, 'P2. la tabla de clientes es invisible para el asesor (RLS)');
select pg_temp.ok(pg_temp.q(:'adm', $$select count(*)::text from superchat_leads$$)::int >= 5, 'P2b. el administrador sí la lee');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into superchat_leads (contact_id, conversation_id, channel_id, arrived_at) values ('ct_ZZ', 'cv_ZZ', 'mc_ZZ', now())$$) like '%permission denied%', 'P3. nadie escribe clientes desde el panel: solo el servidor');
select pg_temp.ok(pg_temp.err(:'adm', $$select * from superchat_sync_state$$) like '%permission denied%', 'P4. el cursor de la sincronización es solo del servidor');

-- ---------- Datos que no se guardan ----------
select pg_temp.ok(not exists (select 1 from information_schema.columns where table_name = 'superchat_leads' and column_name in ('name', 'first_name', 'last_name', 'email', 'phone', 'message', 'labels')), 'D1. la tabla no tiene nombre, correo, celular completo, mensajes ni etiquetas');
select pg_temp.ok((select count(*) from superchat_leads where phone10 !~ '^[0-9]{10}$') = 0, 'D2. el celular guardado son siempre 10 dígitos');
-- Las reglas de la tabla rechazan datos mal formados (códigos sin la forma PC-AD### / PC-TR##, celulares que no son 10 dígitos).
do $$
begin
  begin insert into superchat_leads (contact_id, conversation_id, channel_id, arrived_at, ad_code) values ('ct_BAD1', 'cv_BAD1', 'mc_BAD', now(), 'AD112'); raise exception 'FALLÓ: aceptó un código sin la forma PC-AD###'; exception when check_violation then null; end;
  begin insert into superchat_leads (contact_id, conversation_id, channel_id, arrived_at, phone10) values ('ct_BAD2', 'cv_BAD2', 'mc_BAD', now(), '+573001119901'); raise exception 'FALLÓ: aceptó un celular que no son 10 dígitos'; exception when check_violation then null; end;
  begin insert into superchat_leads (contact_id, conversation_id, channel_id, arrived_at) values ('BAD3', 'cv_BAD3', 'mc_BAD', now()); raise exception 'FALLÓ: aceptó un contacto sin el formato ct_…'; exception when check_violation then null; end;
  raise notice 'ok  D3. la base rechaza códigos, celulares y contactos mal formados';
end $$;

-- ---------- Meses ----------
select pg_temp.ok(pg_temp.err(:'adm', $$select ad_attribution(((date_trunc('month', now()) + interval '1 month')::date))$$) like '%invalid_date%', 'M1. un mes por venir no se consulta');
select pg_temp.ok(pg_temp.err(:'adm', $$select ad_attribution(((date_trunc('month', now()) - interval '25 months')::date))$$) like '%invalid_date%', 'M1b. ni más de 24 meses atrás');
select pg_temp.ok((pg_temp.q(:'adm', $$select (ad_attribution(((date_trunc('month', now()) - interval '1 month')::date)))->>'from'$$))::date = (date_trunc('month', now()) - interval '1 month')::date, 'M2. un mes pasado empieza el día 1 de ese mes');
select pg_temp.ok((pg_temp.q(:'adm', format($$select (ad_attribution(%L))->>'from'$$, (date_trunc('month', now())::date + 12))))::date = date_trunc('month', now())::date, 'M3. un día cualquiera del mes se normaliza al día 1');

-- ---------- Estado de la sincronización ----------
insert into superchat_sync_runs (started_at, finished_at, ok, detail) values (now() - interval '2 hours', now() - interval '2 hours', true, '{"leads": 3}');
insert into superchat_sync_runs (started_at, finished_at, ok, detail) values (now() - interval '3 hours', now() - interval '3 hours', true, '{"done": false}');
select pg_temp.ok(not (pg_temp.q(:'adm', $$select (ad_attribution()->'sync'->>'caught_up')$$))::boolean, 'S0b. si la última corrida buena no llegó al final, caught_up = false (faltan clientes por traer)');
select pg_temp.q(:'adm', $$select ad_attribution()::text$$) as s_ok \gset
select pg_temp.ok((:'s_ok'::jsonb->'sync'->>'last_ok')::boolean and (:'s_ok'::jsonb->'sync'->>'last_error') is null, 'S1. la última corrida salió bien: sin error');
insert into superchat_sync_runs (started_at, finished_at, ok, detail) values (now() - interval '90 minutes', now() - interval '90 minutes', true, '{"done": true}');
select pg_temp.ok((pg_temp.q(:'adm', $$select (ad_attribution()->'sync'->>'caught_up')$$))::boolean, 'S1c. cuando la última corrida buena llegó al final, caught_up = true');
insert into superchat_sync_runs (started_at, finished_at, ok, detail) values (now() - interval '1 hour', now() - interval '1 hour', false, '{"error": "superchat_http_401"}');
select pg_temp.q(:'adm', $$select ad_attribution()::text$$) as s_bad \gset
select pg_temp.ok(not (:'s_bad'::jsonb->'sync'->>'last_ok')::boolean and (:'s_bad'::jsonb->'sync'->>'last_error') = 'superchat_http_401', 'S2. si la última corrida falló, se ve cuál fue el error');
select pg_temp.ok((:'s_bad'::jsonb->'sync'->>'caught_up')::boolean, 'S2b. una corrida que FALLÓ no cambia el «al día» de la última buena');
select pg_temp.ok((:'s_bad'::jsonb->'sync'->>'last_ok_at') is not null and (:'s_bad'::jsonb->'sync'->>'last_ok_at')::timestamptz < (:'s_bad'::jsonb->'sync'->>'last_run_at')::timestamptz, 'S3. y cuándo fue la última que sí salió bien');
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*)::text from superchat_sync_runs$$)::int = 0, 'S4. el registro de corridas es solo del administrador');

\echo '=== ATRIBUCIÓN POR ANUNCIO: TODAS LAS PRUEBAS PASARON ==='
