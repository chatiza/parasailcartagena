-- Pruebas del NOMBRE DEL PRODUCTO en el resumen operativo (ops_summary) contra Postgres real.
-- Ejecutar con supabase/tests/run.sh (después de las migraciones). Autónomo: crea sus propias cuentas y reservas.
-- Falla (ON_ERROR_STOP) en la primera aserción rota.
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
$$ begin if cond is not true then raise exception 'FALLÓ: %', msg; end if; raise notice 'ok  %', msg; end $$;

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
\set adm 'da000000-0000-0000-0000-000000000001'
\set asesor 'da000000-0000-0000-0000-000000000002'
\set provu 'da000000-0000-0000-0000-000000000003'
\set prov 'dc000001-0000-0000-0000-000000000001'
insert into auth.users (id, email) values (:'adm', 'rs-admin@x.co'), (:'asesor', 'rs-asesor@x.co'), (:'provu', 'rs-prov@x.co');
insert into providers (id, name) values (:'prov', 'Operador RS');
insert into staff (user_id, role, full_name, provider_id) values
  (:'adm', 'admin', 'Admin Resumen', null), (:'asesor', 'advisor', 'Asesor Resumen', null), (:'provu', 'provider', 'Proveedor Resumen', :'prov');

-- Ventas manuales de un producto PROPIO (experience_id = 'otro'): una de hoy con abono (queda por cobrar) y una de dentro de 3 días.
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Mario', 'RS', '+57 300 555 0001', null, 'Tour Cabo de la Vela', current_date, '07:00', null, null, 2, 400000, 0, 100000, 'nequi')$$) as m1 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('call', 'Eva', 'RS', '3109998877', null, 'Tour Cabo de la Vela', current_date + 3, '08:30', null, null, 2, 400000, 0, 0, null)$$) as m2 \gset
-- Una venta con hotel (dato antiguo: hotel_name) a 4 días y una reserva de la web a 2 días, las dos con el mismo proveedor.
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Luis', 'RS', '3115550000', null, 'Pasadía', current_date + 4, null, null, null, 2, 300000, 0, 0, null)$$) as m3 \gset
update bookings set hotel_name = 'Hotel Wayira' where id = :'m3';
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('db000001-0000-0000-0000-000000000001', 'cabalgata', current_date + 2, 'afternoon', 'h1', 2, 0, 260000, 52000, 'Ana RS', 'a@x.co', '+573001', 'Hotel Sol', 'pending_payment');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-RS-1' where id = 'db000001-0000-0000-0000-000000000001';
\set w1 'db000001-0000-0000-0000-000000000001'
update bookings set provider_id = :'prov' where id in (:'m1', :'m2', :'m3', :'w1');
-- (Las cuatro son ventas del asesor: el asesor ahora solo ve las suyas.)
update bookings set advisor_id = :'asesor' where id in (:'m1', :'m2', :'m3', :'w1');

select pg_temp.ok((select experience_id from bookings where id = :'m1') = 'otro' and (select plan_name from bookings where id = :'m1') = 'Tour Cabo de la Vela', 'R0. fixture: la venta es de un producto propio (experience_id «otro», plan_name con su nombre)');

-- ---------- Asesor: las tres listas del resumen traen el nombre del producto ----------
select pg_temp.ok(pg_temp.q(:'asesor', format($$select (select x->>'plan_name' from json_array_elements(ops_summary()->'today') x where x->>'id' = %L)$$, :'m1')) = 'Tour Cabo de la Vela', 'R1. «hoy» trae el nombre del producto');
select pg_temp.ok(pg_temp.q(:'asesor', format($$select (select x->>'plan_name' from json_array_elements(ops_summary()->'upcoming') x where x->>'id' = %L)$$, :'m2')) = 'Tour Cabo de la Vela', 'R2. «próximos 7 días» trae el nombre del producto');
select pg_temp.ok(pg_temp.q(:'asesor', format($$select (select x->>'plan_name' from json_array_elements(ops_summary()->'to_collect') x where x->>'id' = %L)$$, :'m1')) = 'Tour Cabo de la Vela', 'R3. «por cobrar» trae el nombre del producto');
select pg_temp.ok(pg_temp.q(:'asesor', format($$select (select x->>'experience_id' from json_array_elements(ops_summary()->'today') x where x->>'id' = %L)$$, :'m1')) = 'otro', 'R3b. el id interno sigue ahí (el panel solo lo usa si no hay nombre)');

-- Una reserva de la web no tiene nombre propio: el campo viene vacío (el panel usa la experiencia).
select pg_temp.ok(pg_temp.q(:'asesor', format($$select (select (x::jsonb ? 'plan_name')::text || '/' || coalesce(x->>'plan_name', 'nulo') from json_array_elements(ops_summary()->'upcoming') x where x->>'id' = %L)$$, :'w1')) = 'true/nulo', 'R4. una reserva de la web trae el campo plan_name vacío');
-- Todas las filas de las tres listas traen las dos llaves nuevas.
select pg_temp.ok((select count(*) from (select e from json_array_elements(pg_temp.q(:'asesor', $$select (ops_summary()->'today')::text$$)::json) e
                    union all select e from json_array_elements(pg_temp.q(:'asesor', $$select (ops_summary()->'upcoming')::text$$)::json) e
                    union all select e from json_array_elements(pg_temp.q(:'asesor', $$select (ops_summary()->'to_collect')::text$$)::json) e) z
                   where not (z.e::jsonb ? 'plan_name' and z.e::jsonb ? 'hotel_name')) = 0, 'R5. todas las filas del resumen traen plan_name y hotel_name');

-- ---------- Permisos: igual que la lista de «Operación» ----------
select pg_temp.ok(pg_temp.q(:'asesor', format($$select (select x->>'hotel_name' from json_array_elements(ops_summary()->'upcoming') x where x->>'id' = %L)$$, :'m3')) = 'Hotel Wayira', 'P1. el asesor ve el hotel');
select pg_temp.ok(pg_temp.q(:'provu', format($$select (select x->>'plan_name' from json_array_elements(ops_summary()->'today') x where x->>'id' = %L)$$, :'m1')) = 'Tour Cabo de la Vela', 'P2. el proveedor ve el nombre del producto de sus reservas');
select pg_temp.ok(pg_temp.q(:'provu', format($$select (select x->>'hotel_name' from json_array_elements(ops_summary()->'upcoming') x where x->>'id' = %L)$$, :'m3')) = 'Hotel Wayira', 'P3. y el hotel (el proveedor es la operación: ve toda la información)');
select pg_temp.ok(pg_temp.q(:'provu', $$select ops_summary()->>'to_collect_cop'$$) = '508000', 'P4. el proveedor ve lo que falta por cobrar');
select pg_temp.ok(pg_temp.q(:'provu', format($$select (select x->>'payable_cop' from json_array_elements(ops_summary()->'upcoming') x where x->>'id' = %L)$$, :'m2')) = '400000', 'P4b. y el valor de cada reserva');

-- ---------- Lo de siempre no cambió ----------
select pg_temp.ok((pg_temp.q(:'asesor', $$select ops_summary()::text$$))::json->>'today_n' = '1' and (pg_temp.q(:'asesor', $$select ops_summary()::text$$))::json->>'next7_n' = '3', 'S1. los conteos son los mismos: 1 hoy y 3 en los próximos 7 días');
select pg_temp.ok(pg_temp.q(:'asesor', format($$select (select x->>'start_time' from json_array_elements(ops_summary()->'upcoming') x where x->>'id' = %L)$$, :'m2')) = '08:30', 'S2. la hora escrita sigue llegando (migración anterior)');
-- Por cobrar = (400.000 − 100.000 abonados de la venta de hoy) + (260.000 − 52.000 del anticipo en línea de la reserva web) = 508.000.
select pg_temp.ok((pg_temp.q(:'asesor', $$select ops_summary()::text$$))::json->>'to_collect_cop' = '508000', 'S3. y el dinero por cobrar sigue igual (300.000 de la venta manual + 208.000 de la reserva web)');
