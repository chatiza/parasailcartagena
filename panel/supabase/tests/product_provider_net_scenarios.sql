-- Pruebas del VALOR NETO DEL PROVEEDOR POR PRODUCTO (Productos → Editar) contra Postgres real.
-- Ejecutar con supabase/tests/run.sh (después de las migraciones). Autónomo: crea sus propias cuentas y reservas.
-- Falla (ON_ERROR_STOP) en la primera aserción rota.
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
$$ begin if cond is not true then raise exception 'FALLÓ: %', msg; end if; raise notice 'ok  %', msg; end $$;

-- Como usuario autenticado: mensaje de error (o null si no falló).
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

-- Como usuario autenticado: primer valor como texto (falla si la consulta falla).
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
\set adm 'cd000000-0000-0000-0000-000000000001'
\set asesor 'cd000000-0000-0000-0000-000000000002'
\set prov 'cd000001-0000-0000-0000-000000000001'
\set prov2 'cd000001-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'pn-admin@x.co'), (:'asesor', 'pn-asesor@x.co');
insert into providers (id, name) values (:'prov', 'Tours PN'), (:'prov2', 'Operador PN');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin PN'), (:'asesor', 'advisor', 'Asesor PN');
-- Regla de la experiencia (parasail) para comparar: 20.000 por pasajero con Operador PN.
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values (:'prov2', 'parasail', 'fixed_per_pax', 20000, current_date - 60);
select pg_temp.q(:'adm', $$select admin_save_product(null, 'Tour Cabo PN', 350000, 480, '{06:00}', null, true)::text$$) as tour \gset
-- El producto Parasail lo siembra la base inactivo y sin precio (la tarifa real la pone el administrador): para la prueba se activa con un precio.
select id as cab from sale_products where experience_id = 'parasail' limit 1 \gset
update sale_products set active = true, price_cop = 130000, times = '{17:00}' where id = :'cab';

-- ---------- Poner el valor neto ----------
select pg_temp.ok(pg_temp.err(:'asesor', format($$select admin_set_product_provider_net(%L, %L, 'fixed_per_pax', 200000)$$, :'tour', :'prov')) like '%forbidden%', 'N1. el asesor no pone valores netos');
select pg_temp.q(:'adm', format($$select admin_set_product_provider_net(%L, %L, 'fixed_per_pax', 200000)::text$$, :'tour', :'prov'));
select pg_temp.ok(pg_temp.q(:'adm', format($$select amount_cop from product_provider_net where product_id = %L$$, :'tour')) = '200000', 'N2. el administrador pone 200.000 netos por persona y los ve');
select pg_temp.ok(pg_temp.q(:'asesor', format($$select count(*) from product_provider_net where product_id = %L$$, :'tour')) = '0', 'N3. el asesor NO ve los costos');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_set_product_provider_net(%L, %L, 'percent_of_sale', 10)$$, :'tour', :'prov')) like '%invalid_data%', 'N4. solo por persona o por reserva');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_set_product_provider_net(%L, %L, 'fixed_per_pax', -1)$$, :'tour', :'prov')) like '%invalid_data%', 'N4b. el valor no puede ser negativo');

-- ---------- La venta toma el proveedor y el valor del producto ----------
select pg_temp.q(:'asesor', format($$select create_manual_sale('whatsapp', 'Ana', 'PN', '3001112233', %L, null, current_date + 5, '06:00', null, null, 3, 1050000, 0, 0, null, null, 'us', 2, 1)$$, :'tour')) as s1 \gset
select pg_temp.ok((select provider_id from bookings where id = :'s1') = :'prov'::uuid, 'V1. la venta del producto se asigna sola a su proveedor');
select pg_temp.ok((select commission_cop from bookings where id = :'s1') = 600000 and (select commission_rule->>'source' from bookings where id = :'s1') = 'product', 'V2. valor a pagar = 3 personas × 200.000 = 600.000, tomado del producto');

-- ---------- Cambiar el valor no toca las reservas ya calculadas ----------
select pg_temp.q(:'adm', format($$select admin_set_product_provider_net(%L, %L, 'fixed_per_booking', 500000)::text$$, :'tour', :'prov'));
select pg_temp.ok((select commission_cop from bookings where id = :'s1') = 600000, 'C1. la reserva anterior conserva sus 600.000');
select pg_temp.q(:'adm', format($$select create_manual_sale('call', 'Beto', 'PN', '3001112244', %L, null, current_date + 6, null, null, null, 4, 1400000, 0, 0, null)$$, :'tour')) as s2 \gset
select pg_temp.ok((select commission_cop from bookings where id = :'s2') = 500000, 'C2. la venta nueva toma el valor nuevo: 500.000 por reserva');

-- ---------- Producto de la web con su propio valor: manda el producto; con otro proveedor, la regla ----------
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Caro', 'PN', '3001112255', null, 'Parasail', current_date + 7, null, null, null, 2, 260000, 0, 0, null)$$) as s3 \gset
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, jsonb_build_object('provider_id', %L), 'Proveedor')::text$$, :'s3', :'prov2'));
select pg_temp.ok((select commission_cop from bookings where id = :'s3') = 40000, 'W1. sin valor en el producto, sigue la regla de la experiencia (2 × 20.000)');
select pg_temp.q(:'adm', format($$select admin_set_product_provider_net(%L, %L, 'fixed_per_pax', 50000)::text$$, :'cab', :'prov2'));
select pg_temp.q(:'adm', format($$select create_manual_sale('whatsapp', 'Dani', 'PN', '3001112266', %L, null, current_date + 7, '17:00', null, null, 2, 260000, 0, 0, null)$$, :'cab')) as s4 \gset
select pg_temp.ok((select commission_cop from bookings where id = :'s4') = 100000 and (select provider_id from bookings where id = :'s4') = :'prov2'::uuid, 'W2. con valor en el producto, manda el producto (2 × 50.000) sobre la regla');
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, jsonb_build_object('provider_id', %L), 'Lo atiende otro')::text$$, :'s4', :'prov'));
select pg_temp.ok((select commission_status from bookings where id = :'s4') = 'none', 'W3. si lo atiende otro proveedor (sin valor en el producto ni regla), no se usa el valor del producto');

-- ---------- Quitar el valor ----------
select pg_temp.q(:'adm', format($$select admin_set_product_provider_net(%L, null, null, null)::text$$, :'tour'));
select pg_temp.ok((select count(*) from product_provider_net where product_id = :'tour') = 0, 'Q1. quitar el proveedor borra el valor neto del producto');
select pg_temp.q(:'adm', format($$select create_manual_sale('whatsapp', 'Eli', 'PN', '3001112277', %L, null, current_date + 8, null, null, null, 1, 350000, 0, 0, null)$$, :'tour')) as s5 \gset
select pg_temp.ok((select provider_id from bookings where id = :'s5') is null, 'Q2. la venta nueva ya no toma proveedor');
select pg_temp.ok((select commission_cop from bookings where id = :'s2') = 500000, 'Q3. y las anteriores conservan su valor');

-- ---------- Ventas de la web (sin producto): toman el valor del producto de su experiencia ----------
-- El producto Parasail ya tiene 50.000 por persona con Operador PN (W2); la regla de la experiencia dice 20.000.
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('cd000009-0000-0000-0000-000000000001', 'parasail', current_date + 9, 'afternoon', 'h1', 3, 0, 390000, 78000, 'Web PN', 'w@x.co', '+573009', 'Hotel', 'pending_payment');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-PN-1' where id = 'cd000009-0000-0000-0000-000000000001';
select pg_temp.ok((select provider_id from bookings where id = 'cd000009-0000-0000-0000-000000000001') = :'prov2'::uuid, 'X1. la venta de la web toma el proveedor del producto de su experiencia');
select pg_temp.ok((select commission_cop from bookings where id = 'cd000009-0000-0000-0000-000000000001') = 150000
  and (select commission_rule->>'source' from bookings where id = 'cd000009-0000-0000-0000-000000000001') = 'product', 'X2. y su valor: 3 × 50.000 del producto (no los 20.000 de la regla)');
-- Con dos productos de la misma experiencia, la web usa el de menor orden.
select pg_temp.q(:'adm', $$select admin_save_product(null, 'Parasail VIP PN', 300000, 60, '{}', 'parasail', true)::text$$) as vip \gset
update sale_products set sort = 1 where id = :'vip';
select pg_temp.q(:'adm', format($$select admin_set_product_provider_net(%L, %L, 'fixed_per_booking', 90000)::text$$, :'vip', :'prov2'));
select pg_temp.ok(web_product_for('parasail') = :'vip'::uuid, 'X3. con dos productos de parasail con valor, la web usa el de menor orden');
-- (Antes se probaba con otra experiencia sin producto con valor; con un solo producto se quitan los valores de los dos de parasail.)
select pg_temp.q(:'adm', format($$select admin_set_product_provider_net(%L, null, null, null)::text$$, id)) from unnest(array[:'vip', :'cab']::uuid[]) id;
select pg_temp.ok(web_product_for('parasail') is null, 'X4. sin producto con valor para la experiencia, no hay producto para la web (sigue la regla)');
