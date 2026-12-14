-- Pruebas de ADULTOS Y NIÑOS (venta manual y edición del administrador) contra Postgres real. Ejecutar con supabase/tests/run.sh (después de las migraciones).
-- Autónomo: crea sus propias cuentas y reservas. Falla (ON_ERROR_STOP) en la primera aserción rota.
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
\set adm '8a000000-0000-0000-0000-000000000001'
\set asesor '8a000000-0000-0000-0000-000000000002'
\set prov '8c000001-0000-0000-0000-000000000001'

insert into auth.users (id, email) values (:'adm', 'pp-admin@x.co'), (:'asesor', 'pp-asesor@x.co');
insert into providers (id, name) values (:'prov', 'Marine PP');
insert into staff (user_id, role, full_name, provider_id) values (:'adm', 'admin', 'Admin Personas', null), (:'asesor', 'advisor', 'Asesor Personas', null);
-- Valor neto de 20.000 por pasajero en el parasail: la comisión depende del número de personas.
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values (:'prov', 'parasail', 'fixed_per_pax', 20000, current_date - 60);

-- Reserva de la web (parasail, 2 adultos, pagada → confirmada, con proveedor).
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status, provider_id)
values ('8b000001-0000-0000-0000-000000000001', 'parasail', current_date + 5, 'afternoon', 'h1', 2, 0, 260000, 52000, 'Ana PP', 'a@x.co', '+573001', 'Hotel Sol', 'pending_payment', :'prov');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-PP-1' where id = '8b000001-0000-0000-0000-000000000001';
\set w1 '8b000001-0000-0000-0000-000000000001'

-- ---------- Venta manual: adultos y niños ----------
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Mario', 'PP', '+57 300 555 0001', null, 'Parasail', current_date + 6, '17:00', null, null, 3, 390000, 0, 100000, 'nequi', null, 'us', 2, 1)$$) as m1 \gset
select pg_temp.ok((select adults from bookings where id = :'m1') = 2 and (select children from bookings where id = :'m1') = 1, 'P1. la venta manual guarda 2 adultos y 1 niño');
select pg_temp.ok((select pax from admin_bookings where id = :'m1') = 3, 'P1b. el total de personas (pax) es adultos + niños');
select pg_temp.ok((select source from bookings where id = :'m1') = 'manual' and (select booking_status from bookings where id = :'m1') = 'confirmed', 'P1c. queda como venta manual confirmada');

-- Un panel anterior no manda adultos ni niños: todas las personas cuentan como adultos (la migración se puede aplicar antes que el panel nuevo).
select pg_temp.q(:'asesor', $$select create_manual_sale('call', 'Luis', 'PP', '3115550000', null, 'Tour Cabo de la Vela', current_date + 10, null, null, null, 4, 600000, 0, 0, null)$$) as m2 \gset
select pg_temp.ok((select adults from bookings where id = :'m2') = 4 and (select children from bookings where id = :'m2') = 0, 'P2. sin p_adults (panel anterior) las 4 personas cuentan como adultos');
select pg_temp.q(:'asesor', $$select create_manual_sale('whatsapp', 'Eva', 'PP', '3109998877', null, 'Tour Islas del Rosario', current_date + 6, null, null, null, 3, 420000, 0, 0, null, null, 'us', 1, 2)$$) as m3 \gset
select pg_temp.ok((select adults from bookings where id = :'m3') = 1 and (select children from bookings where id = :'m3') = 2, 'P3. el asesor también registra adultos y niños (1 adulto, 2 niños)');

select pg_temp.ok(pg_temp.err(:'asesor', $$select create_manual_sale('whatsapp', 'Eva', 'PP', '3109998877', null, 'X Tour', current_date, null, null, null, 2, 100000, 0, 0, null, null, 'us', 2, 1)$$) like '%invalid_pax%', 'P4. adultos + niños deben sumar el total de personas');
select pg_temp.ok(pg_temp.err(:'asesor', $$select create_manual_sale('whatsapp', 'Eva', 'PP', '3109998877', null, 'X Tour', current_date, null, null, null, 2, 100000, 0, 0, null, null, 'us', 0, 2)$$) like '%invalid_pax%', 'P5. tiene que haber al menos 1 adulto');
select pg_temp.ok(pg_temp.err(:'asesor', $$select create_manual_sale('whatsapp', 'Eva', 'PP', '3109998877', null, 'X Tour', current_date, null, null, null, 1, 100000, 0, 0, null, null, 'us', 2, -1)$$) like '%invalid_pax%', 'P6. los niños no pueden ser negativos');
select pg_temp.ok(pg_temp.err(:'asesor', $$select create_manual_sale('whatsapp', 'Eva', 'PP', '3109998877', null, 'X Tour', current_date, null, null, null, 201, 100000, 0, 0, null, null, 'us', 150, 51)$$) like '%invalid_pax%', 'P7. hasta 200 personas en total');
select pg_temp.ok(pg_temp.err(:'asesor', $$select create_manual_sale('whatsapp', 'Eva', 'PP', '3109998877', null, 'X Tour', current_date, null, null, null, 0, 100000, 0, 0, null)$$) like '%invalid_pax%', 'P8. el total de personas sigue siendo obligatorio (mínimo 1)');
select pg_temp.ok((select count(*) from bookings where holder_name like '% PP' and source = 'manual') = 3, 'P9. las ventas rechazadas no dejaron nada guardado');

-- ---------- Administrador: edita las personas de una venta manual ----------
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, jsonb_build_object('provider_id', %L), 'Proveedor del parasail')::text$$, :'m1', :'prov'));
select pg_temp.ok((select commission_cop from bookings where id = :'m1') = 60000, 'E0. la comisión de la venta (3 personas × 20.000) = 60.000');

select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"adults":3,"children":2,"total_cop":650000}'::jsonb, 'El cliente suma a dos personas más')::text$$, :'m1'));
select pg_temp.ok((select adults from bookings where id = :'m1') = 3 and (select children from bookings where id = :'m1') = 2 and (select total_cop from bookings where id = :'m1') = 650000, 'E1. el administrador cambia a 3 adultos + 2 niños y el valor');
select pg_temp.ok((select pax from admin_bookings where id = :'m1') = 5, 'E1b. pax queda en 5');
select pg_temp.ok((select commission_cop from bookings where id = :'m1') = 100000, 'E1c. la comisión pendiente se recalcula sola (5 × 20.000)');
select pg_temp.ok((select count(*) from audit_log where table_name = 'bookings' and record_id = :'m1' and old_values->>'adults' = '2' and new_values->>'adults' = '3'
                      and old_values->>'children' = '1' and new_values->>'children' = '2' and reason = 'El cliente suma a dos personas más') = 1, 'E1d. queda en la auditoría: antes 2 + 1, ahora 3 + 2, con el motivo');
select pg_temp.ok((select booking_status from bookings where id = :'m1') = 'confirmed' and (select reschedule_count from bookings where id = :'m1') = 0, 'E1e. cambiar las personas no cuenta como reprogramación');

-- Solo niños: los adultos se quedan como están.
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"children":0}'::jsonb, 'Los niños ya no van')::text$$, :'m1'));
select pg_temp.ok((select adults from bookings where id = :'m1') = 3 and (select children from bookings where id = :'m1') = 0, 'E2. se cambian solo los niños y los adultos se conservan');
-- Mandar el mismo número no es un error ni cambia nada.
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"adults":3}'::jsonb, 'Sin cambio real')::text$$, :'m1'));
select pg_temp.ok((select adults from bookings where id = :'m1') = 3, 'E2b. repetir el mismo número de personas no falla');

-- Valores inválidos.
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"adults":0}'::jsonb, 'Sin adultos')::text$$, :'m1')) like '%invalid_pax%', 'E3. no se deja una reserva sin adultos');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"children":-1}'::jsonb, 'Negativo')::text$$, :'m1')) like '%invalid_pax%', 'E3b. los niños no pueden ser negativos');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"adults":"abc"}'::jsonb, 'Texto')::text$$, :'m1')) like '%invalid_pax%', 'E3c. un texto no es un número de personas');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"adults":2.5}'::jsonb, 'Decimal')::text$$, :'m1')) like '%invalid_pax%', 'E3d. un decimal no es un número de personas');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"adults":null}'::jsonb, 'Nulo')::text$$, :'m1')) like '%invalid_pax%', 'E3e. un valor nulo no es un número de personas');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"adults":150,"children":51}'::jsonb, 'Demasiados')::text$$, :'m1')) like '%invalid_pax%', 'E3f. hasta 200 personas en total');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"adults":2}'::jsonb, 'x')::text$$, :'m1')) like '%reason_required%', 'E3g. todo cambio exige motivo');
select pg_temp.ok((select adults from bookings where id = :'m1') = 3 and (select children from bookings where id = :'m1') = 0, 'E3h. los intentos inválidos no cambiaron nada');

-- Permisos: solo el administrador.
select pg_temp.ok(pg_temp.err(:'asesor', format($$select admin_update_booking(%L, '{"adults":9}'::jsonb, 'No soy admin')::text$$, :'m1')) like '%forbidden%', 'E4. el asesor no cambia las personas de una reserva');

-- ---------- Reserva de la web: el precio es fijo, salvo el total cuando cambian las personas ----------
select pg_temp.ok((select commission_cop from bookings where id = :'w1') = 40000, 'W0. fixture: comisión de la reserva web (2 × 20.000)');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"total_cop":300000}'::jsonb, 'Solo precio')::text$$, :'w1')) like '%web_price_locked%', 'W1. el total de una compra de la web sigue fijo si no cambian las personas');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"adults":2,"total_cop":300000}'::jsonb, 'Mismo número')::text$$, :'w1')) like '%web_price_locked%', 'W1b. repetir el mismo número de personas no abre el precio');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"adults":3,"discount_cop":10000}'::jsonb, 'Descuento')::text$$, :'w1')) like '%web_price_locked%', 'W2. el descuento de una compra de la web sigue bloqueado aunque cambien las personas');
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"adults":3,"total_cop":390000}'::jsonb, 'Se suma una persona y se ajusta el valor')::text$$, :'w1'));
select pg_temp.ok((select adults from bookings where id = :'w1') = 3 and (select total_cop from bookings where id = :'w1') = 390000, 'W3. con una persona más se ajusta el total de la reserva web');
select pg_temp.ok((select balance_due_cop from admin_bookings where id = :'w1') > 0, 'W3b. la diferencia aparece como saldo por cobrar');
select pg_temp.ok((select commission_cop from bookings where id = :'w1') = 60000, 'W3c. la comisión sigue al número de personas (3 × 20.000)');
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"children":1}'::jsonb, 'Llega un niño sin costo extra')::text$$, :'w1'));
select pg_temp.ok((select children from bookings where id = :'w1') = 1 and (select total_cop from bookings where id = :'w1') = 390000, 'W4. se puede cambiar solo el número de personas sin tocar el precio');

-- ---------- Cancelada ----------
select pg_temp.q(:'adm', format($$select admin_cancel_booking(%L, 'Se cancela la venta')::text$$, :'m3'));
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"adults":2}'::jsonb, 'Ya cancelada')::text$$, :'m3')) like '%booking_cancelled%', 'C1. no se cambian las personas de una reserva cancelada');

-- ---------- Liquidada: la comisión ya está en una liquidación ----------
select pg_temp.q(:'adm', format($$select create_manual_sale('whatsapp', 'Rosa', 'PP', '3125550000', null, 'Parasail', current_date - 1, '05:30', null, null, 2, 260000, 0, 0, null, null, 'us', 2, 0)$$)) as m4 \gset
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, jsonb_build_object('provider_id', %L), 'Proveedor')::text$$, :'m4', :'prov'));
select pg_temp.q(:'adm', format($$select create_settlement(%L, current_date - 10, current_date)$$, :'prov')) as sid \gset
select pg_temp.ok((select commission_status from bookings where id = :'m4') = 'in_settlement', 'L0. fixture: la venta quedó en una liquidación');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"adults":3}'::jsonb, 'Tarde')::text$$, :'m4')) like '%commission_locked%', 'L1. no se cambian las personas de una reserva ya liquidada');
select pg_temp.ok((select adults from bookings where id = :'m4') = 2, 'L2. y las personas siguen como estaban');
