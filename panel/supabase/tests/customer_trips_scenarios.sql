-- Pruebas de VENTA CRUZADA Y RECOMPRA (parte A): estadía en Cartagena, viajes nuevos, grupos de clientes y el directorio dentro de Campañas.
-- Contra Postgres real (supabase/tests/run.sh). Autónomo: crea sus propias cuentas y datos.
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

\set adm 'f0000000-0000-0000-0000-000000000001'
\set asesor 'f0000000-0000-0000-0000-000000000002'
\set prov 'f0000000-0000-0000-0000-0000000000a1'
\set provuser 'f0000000-0000-0000-0000-000000000004'
insert into auth.users (id, email) values (:'adm', 'ct-admin@x.co'), (:'asesor', 'ct-asesor@x.co'), (:'provuser', 'ct-prov@x.co');
insert into providers (id, name) values (:'prov', 'Proveedor CT');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin CT'), (:'asesor', 'advisor', 'Laura Asesora');
insert into staff (user_id, role, full_name, provider_id) values (:'provuser', 'provider', 'Prov CT', :'prov');
-- El producto Parasail lo siembra la base inactivo y sin precio (la tarifa real la pone el administrador): para la prueba se activa con un precio.
select id as cab from sale_products where experience_id = 'parasail' limit 1 \gset
update sale_products set active = true, price_cop = 130000, times = '{17:00}' where id = :'cab';
select current_date as hoy \gset

create or replace function pg_temp.sale(uid uuid, phone text, d date) returns uuid language plpgsql as $$
declare v text;
begin
  v := pg_temp.q(uid, format($s$select create_manual_sale('whatsapp', 'Ana', 'Pérez', %L, (select id from sale_products where experience_id = 'parasail' limit 1), null, %L::date, '17:00', null, null, 1, 130000, 0, 0, null, null, 'us', 1, 0)::text$s$, phone, d));
  return v::uuid;
end $$;
create or replace function pg_temp.stay(k text) returns text language sql as $$ select coalesce(stay_from::text, '-') || '/' || coalesce(stay_until::text, '-') from customers where phone_key = k $$;

-- ---------- Normalización ----------
select pg_temp.ok(e164_phone('3001112233') = '+573001112233' and e164_phone('+57 300 111 2233') = '+573001112233' and e164_phone('573001112233') = '+573001112233'
                  and e164_phone('+1 555 123 4567') = '+15551234567' and e164_phone('5551234567') is null and e164_phone('') is null, 'N1. celular a E.164 (+57 si es colombiano); sin país conocido, nada');

-- ---------- Estadía ----------
-- Una compra fija la llegada (el día de la actividad).
select pg_temp.sale(:'asesor', '3001112233', :'hoy'::date + 3) as s1 \gset
select pg_temp.ok(pg_temp.stay('3001112233') = (:'hoy'::date + 3)::text || '/-', 'E1. una compra fija la llegada (día de la actividad), sin salida');
-- El potencial dice que llega antes: manda su llegada.
select upsert_superchat_prospect('ct_ct1', 'Ana Pérez', '+573001112233', null, 'Parasail', :'hoy'::date + 1, 2, null, null) \gset
select pg_temp.ok(pg_temp.stay('3001112233') = (:'hoy'::date + 1)::text || '/-', 'E2. la llegada del potencial manda en el mismo viaje');
-- El asesor escribe la salida.
select pg_temp.q(:'asesor', format($$select set_customer_stay('300 111 2233', null, %L)::text$$, :'hoy'::date + 6));
select pg_temp.ok(pg_temp.stay('3001112233') = (:'hoy'::date + 1)::text || '/' || (:'hoy'::date + 6)::text, 'E3. «Se va de Cartagena» guarda la salida');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select set_customer_stay('3001112233', null, %L)$$, :'hoy')) = 'stay_before_arrival', 'E4. la salida no puede ser antes de la llegada');
select pg_temp.ok(pg_temp.err(:'provuser', format($$select set_customer_stay('3001112233', null, %L)$$, :'hoy'::date + 6)) = 'forbidden', 'E5. el proveedor no cambia la estadía');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select set_customer_stay('3999999999', null, %L)$$, :'hoy'::date + 6)) = 'not_found', 'E6. celular que no es cliente');
select pg_temp.ok(pg_temp.err(:'asesor', $$select set_customer_stay('3001112233')$$) = 'invalid_data', 'E7. hace falta la llegada o la salida');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select set_customer_stay('12', null, %L)$$, :'hoy'::date + 6)) = 'invalid_phone', 'E8. celular inválido');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select set_customer_stay('3001112233', null, %L)$$, :'hoy'::date + 900)) = 'invalid_date', 'E9. fechas razonables');
-- Otra compra dentro del viaje no lo cambia.
select pg_temp.sale(:'asesor', '3001112233', :'hoy'::date + 4) as s2 \gset
select pg_temp.ok(pg_temp.stay('3001112233') = (:'hoy'::date + 1)::text || '/' || (:'hoy'::date + 6)::text, 'E10. otra compra dentro del viaje no cambia la estadía');
-- Una compra después de la salida es un viaje nuevo.
select pg_temp.sale(:'adm', '3001112233', :'hoy'::date + 60) as s3 \gset
select pg_temp.ok(pg_temp.stay('3001112233') = (:'hoy'::date + 60)::text || '/-', 'E11. una compra después de la salida es un viaje nuevo');
-- La salida escrita ANTES de saber la llegada se conserva cuando llega la primera actividad.
select pg_temp.q(:'asesor', format($q$select save_quote(null, %L::jsonb)::text$q$, jsonb_build_object('first_name', 'Leo', 'phone', '3157776655', 'valid_until', (current_date + 7)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Traslado', 'per_person', false, 'unit_price_cop', 50000)))));
select pg_temp.q(:'asesor', format($$select set_customer_stay('3157776655', null, %L)::text$$, :'hoy'::date + 8));
select pg_temp.ok(pg_temp.stay('3157776655') = '-/' || (:'hoy'::date + 8)::text, 'E12. se puede guardar la salida sin conocer la llegada');
select pg_temp.sale(:'asesor', '3157776655', :'hoy'::date + 2) as s4 \gset
select pg_temp.ok(pg_temp.stay('3157776655') = (:'hoy'::date + 2)::text || '/' || (:'hoy'::date + 8)::text, 'E13. la primera actividad pone la llegada y conserva esa salida');

-- ---------- Grupos ----------
-- Eva está en Cartagena (llegó ayer, se va en 3 días) y su compra fue ayer: en Cartagena y sin otra actividad → venta cruzada.
select pg_temp.sale(:'asesor', '3209998877', :'hoy'::date - 1) as s5 \gset
select pg_temp.q(:'asesor', format($$select set_customer_stay('3209998877', null, %L)::text$$, :'hoy'::date + 3));
-- Max está en Cartagena pero ya tiene otra actividad comprada (mañana).
select pg_temp.sale(:'asesor', '3201110000', :'hoy'::date - 1) as s6 \gset
select pg_temp.sale(:'asesor', '3201110000', :'hoy'::date + 1) as s7 \gset
-- Sol llega en 3 días (potencial) y no ha comprado.
select upsert_superchat_prospect('ct_ct2', 'Sol Mar', '+573124445566', null, 'Parasail', :'hoy'::date + 3, 2, null, null) \gset
-- Rita compró hace 120 días.
select pg_temp.sale(:'adm', '3135556677', :'hoy'::date - 120) as s8 \gset
-- Leo tiene una cotización vencida.
update quotes set valid_until = current_date - 1 where public.phone_key(phone) = '3157776655';

create or replace function pg_temp.seg(k text) returns text language sql as $$
  select array_to_string(segments, ',') from customers_panel where phone_key = k
$$;
select pg_temp.ok(pg_temp.q(:'adm', $$select pg_temp.seg('3209998877')$$) = 'en_isla,en_isla_sin_plan', 'G1. en Cartagena y sin otra actividad: venta cruzada');
select pg_temp.ok(pg_temp.q(:'adm', $$select pg_temp.seg('3201110000')$$) = 'en_isla', 'G2. en Cartagena con otra actividad comprada: solo «en Cartagena»');
select pg_temp.ok(pg_temp.q(:'adm', $$select pg_temp.seg('3124445566')$$) = 'llegan_sin_comprar,sin_compra', 'G3. llega en 3 días y no ha comprado');
select pg_temp.ok(pg_temp.q(:'adm', $$select pg_temp.seg('3135556677')$$) = 'recompra', 'G4. compró hace más de 3 meses: recompra');
select pg_temp.ok(pg_temp.q(:'adm', $$select pg_temp.seg('3157776655')$$) = 'cotizacion_vencida', 'G5. cotización vencida (y ya compró: no es «sin compra»)');
select pg_temp.ok(pg_temp.q(:'adm', $$select (expired_quotes = 1 and open_quotes = 0 and upcoming_purchases = 1)::text from customers_panel where phone_key = '3157776655'$$) = 'true', 'G6. vencidas aparte de las vigentes; compras próximas');
select pg_temp.q(:'adm', 'select customer_segment_counts()::text') as counts \gset
select pg_temp.ok((:'counts'::jsonb ->> 'en_isla')::int = 2 and (:'counts'::jsonb ->> 'en_isla_sin_plan')::int = 1 and (:'counts'::jsonb ->> 'llegan_sin_comprar')::int = 1
                  and (:'counts'::jsonb ->> 'recompra')::int = 1 and (:'counts'::jsonb ->> 'cotizacion_vencida')::int = 1 and (:'counts'::jsonb ->> 'sin_compra')::int = 1, 'G7. contadores: ' || :'counts');
select pg_temp.ok(pg_temp.err(:'provuser', 'select customer_segment_counts()') = 'forbidden', 'G8. el proveedor no ve los grupos');
select pg_temp.q(:'adm', format($$select customer_detail(id)::text from customers where phone_key = '3209998877'$$)) as det \gset
select pg_temp.ok((:'det'::jsonb -> 'customer' ->> 'stay_until') = (:'hoy'::date + 3)::text and (:'det'::jsonb -> 'customer' -> 'segments') ? 'en_isla_sin_plan', 'G9. la ficha trae la estadía y sus grupos');
-- El asesor (vendedor) cuenta solo a sus clientes: Sol (potencial sin dueño) y Rita (la vendió el administrador) no son suyos.
select pg_temp.q(:'asesor', 'select customer_segment_counts()::text') as mine \gset
select pg_temp.ok(not (:'mine'::jsonb ? 'llegan_sin_comprar') and not (:'mine'::jsonb ? 'recompra') and (:'mine'::jsonb ->> 'en_isla')::int = 2, 'G10. los grupos del asesor cuentan solo sus clientes: ' || :'mine');

-- ---------- El directorio en Campañas ----------
select pg_temp.ok((select (tags @> array['Directorio', 'Ya compró'] and consent = 'unknown' and arrival_date = :'hoy'::date - 1 and departure_date = :'hoy'::date + 3
                           and extra ->> 'Última experiencia' = (select name from sale_products where id = :'cab'))
                     from campaign_contacts where phone = '+573209998877'), 'K1. el cliente entra a Campañas con su estadía, «Ya compró», su última experiencia y SIN autorización inventada');
select pg_temp.ok((select tags @> array['Directorio', 'No ha comprado'] and arrival_date = :'hoy'::date + 3 from campaign_contacts where phone = '+573124445566'), 'K2. el potencial entra como «No ha comprado» con su llegada');
-- Un contacto que ya venía de un Excel conserva lo suyo.
insert into campaign_contacts (phone, name, city, city_key, tags, consent, consent_source) values ('+573118889900', 'JUAN EXCEL', 'Bogotá', 'bogota', array['VIP'], 'yes', 'Formulario');
select pg_temp.sale(:'asesor', '3118889900', :'hoy'::date + 2) as s9 \gset
select pg_temp.ok((select name = 'JUAN EXCEL' and city = 'Bogotá' and consent = 'yes' and consent_source = 'Formulario' and tags @> array['VIP', 'Directorio', 'Ya compró'] and arrival_date = :'hoy'::date + 2
                     from campaign_contacts where phone = '+573118889900'), 'K3. lo del Excel (nombre, ciudad, autorización y sus etiquetas) se respeta; se suman las del directorio');
-- Anular su única compra la pasa a «No ha comprado».
update bookings set booking_status = 'cancelled' where id = :'s9';
select pg_temp.ok((select tags @> array['VIP', 'Directorio', 'No ha comprado'] and not tags @> array['Ya compró'] from campaign_contacts where phone = '+573118889900'), 'K4. una compra anulada cambia la etiqueta (sin tocar las del Excel)');
select pg_temp.ok((select count(*) from campaign_contacts where phone like '%5551234567') = 0, 'K5. un celular sin país conocido no entra a Campañas');
select pg_temp.ok((select count(*) from customers c where e164_phone(c.phone) is not null) = (select count(*) from campaign_contacts where tags @> array['Directorio']), 'K6. todos los clientes con celular válido están en Campañas');

-- ---------- Carga inicial ----------
create temp table antes as select phone_key, stay_from, stay_until from customers;
update customers set stay_from = null, stay_until = null, stay_at = null where phone_key <> '3209998877';
select pg_temp.ok(customers_trips_backfill() = (select count(*) from customers), 'B1. la carga inicial recorre todos los clientes');
select pg_temp.ok((select stay_from from customers where phone_key = '3001112233') = :'hoy'::date + 60, 'B2. con las compras y llegadas en orden llega al viaje más reciente');
select pg_temp.ok((select stay_until from customers where phone_key = '3209998877') = :'hoy'::date + 3, 'B3. no pisa la salida que escribió un asesor');
select pg_temp.ok(pg_temp.err(:'asesor', 'select customers_trips_backfill()') like 'permission denied%' and pg_temp.err(:'asesor', $$select customer_trip('3001112233', current_date, 'activity')$$) like 'permission denied%', 'B4. carga inicial y estadía automática: solo el servidor');

-- ---------- Nunca impide una venta ----------
create or replace function public.customer_to_campaign(p_id uuid) returns void language plpgsql as $$ begin raise exception 'falla simulada'; end $$;
create or replace function public.customer_trip(p_phone text, p_day date, p_kind text) returns void language plpgsql as $$ begin raise exception 'falla simulada'; end $$;
select pg_temp.sale(:'asesor', '3167778899', :'hoy'::date + 5) as s10 \gset
select pg_temp.ok((select count(*) from bookings where id = :'s10') = 1 and (select count(*) from customers where phone_key = '3167778899') = 1, 'F1. si la estadía o Campañas fallan, la venta y la ficha se guardan igual');

\echo '=== customer_trips_scenarios: OK ==='
