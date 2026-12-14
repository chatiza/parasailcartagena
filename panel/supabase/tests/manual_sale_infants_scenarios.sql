-- Pruebas de INFANTES (0 a 4 años) en la venta manual y en la edición de la reserva contra Postgres real.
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
\set adm 'ca000000-0000-0000-0000-000000000001'
\set asesor 'ca000000-0000-0000-0000-000000000002'
\set prov 'cc000001-0000-0000-0000-000000000001'
insert into auth.users (id, email) values (:'adm', 'in-admin@x.co'), (:'asesor', 'in-asesor@x.co');
insert into providers (id, name) values (:'prov', 'Marine IN');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin Infantes'), (:'asesor', 'advisor', 'Asesor Infantes');
-- Valor neto de 20.000 por pasajero en el parasail: la comisión depende de adultos + niños (los infantes NO cuentan).
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values (:'prov', 'parasail', 'fixed_per_pax', 20000, current_date - 60);

-- Reserva de la web (2 adultos, con proveedor, pagada → confirmada).
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status, provider_id)
values ('cb000001-0000-0000-0000-000000000001', 'parasail', current_date + 5, 'afternoon', 'h1', 2, 0, 260000, 52000, 'Ana IN', 'a@x.co', '+573001', 'Hotel Sol', 'pending_payment', :'prov');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-IN-1' where id = 'cb000001-0000-0000-0000-000000000001';
\set w1 'cb000001-0000-0000-0000-000000000001'
select pg_temp.ok((select infants from bookings where id = :'w1') = 0, 'I0. fixture: una reserva de la web nace sin infantes');

-- ---------- Venta manual con infantes ----------
-- (canal, nombre, apellido, celular, producto, plan, fecha, hora, fecha venta, hotel, personas, total, descuento, abono, medio, notas, quién recibió, adultos, niños, documento, infantes)
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Mario', 'IN', '+57 300 555 0001', null, 'Parasail', current_date + 6, '17:00', null, null, 2, 260000, 0, 0, null, null, 'us', 2, 0, null, 1)$$) as m1 \gset
select pg_temp.ok((select infants from bookings where id = :'m1') = 1 and (select adults from bookings where id = :'m1') = 2 and (select children from bookings where id = :'m1') = 0, 'I1. la venta guarda 2 adultos y 1 infante');
select pg_temp.ok(pg_temp.q(:'adm', format($$select pax from admin_bookings where id = %L$$, :'m1')) = '2', 'I1b. los infantes no cuentan como personas (pax = adultos + niños = 2)');
select pg_temp.ok(pg_temp.q(:'adm', format($$select infants from admin_bookings where id = %L$$, :'m1')) = '1', 'I1c. el administrador ve los infantes en su vista de reservas');
select pg_temp.ok(pg_temp.q(:'adm', format($$select infants from ops_bookings where id = %L$$, :'m1')) = '1', 'I1d. y también en la vista de operación');
select pg_temp.ok((select total_cop from bookings where id = :'m1') = 260000, 'I1e. el valor lo manda el panel (adultos + niños): el infante no suma ni resta');

-- Un asesor registra infantes y los ve en «Operación»; la llamada de un panel anterior (sin infantes) sigue funcionando.
select pg_temp.q(:'asesor', $$select create_manual_sale('call', 'Eva', 'IN', '3109998877', null, 'Tour Islas del Rosario', current_date + 6, null, null, null, 3, 630000, 0, 0, null, null, 'us', 2, 1, null, 2)$$) as m2 \gset
select pg_temp.ok(pg_temp.q(:'asesor', format($$select infants from ops_bookings where id = %L$$, :'m2')) = '2', 'I2. el asesor registra 2 infantes y los ve en su vista de operación');
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Luis', 'IN', '3115550000', null, 'Tour Cabo de la Vela', current_date + 10, null, null, null, 3, 600000, 0, 0, null, null, 'us', 2, 1, '52.111.222')$$) as m3 \gset
select pg_temp.ok((select infants from bookings where id = :'m3') = 0 and (select holder_document from bookings where id = :'m3') = '52111222', 'I3. la llamada del panel anterior (con documento, sin infantes) sigue funcionando: 0 infantes');
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Rosa', 'IN', '3125550000', null, 'Parasail', current_date + 7, null, null, null, 2, 260000, 0, 0, null)$$) as m4 \gset
select pg_temp.ok((select infants from bookings where id = :'m4') = 0, 'I3b. la llamada más antigua (solo los argumentos de siempre) también: 0 infantes');
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Pablo', 'IN', '3135550000', null, 'Parasail', current_date + 7, null, null, null, 1, 130000, 0, 0, null, null, 'us', 1, 0, null, null)$$) as m5 \gset
select pg_temp.ok((select infants from bookings where id = :'m5') = 0, 'I3c. un valor nulo de infantes cuenta como 0');

-- Inválidos: se rechazan y no queda nada guardado.
select pg_temp.ok(pg_temp.err(:'adm', $$select create_manual_sale('whatsapp', 'X', 'IN', '3001234567', null, 'X Tour', current_date, null, null, null, 1, 100000, 0, 0, null, null, 'us', 1, 0, null, -1)$$) like '%invalid_infants%', 'I4. los infantes no pueden ser negativos');
select pg_temp.ok(pg_temp.err(:'adm', $$select create_manual_sale('whatsapp', 'X', 'IN', '3001234567', null, 'X Tour', current_date, null, null, null, 1, 100000, 0, 0, null, null, 'us', 1, 0, null, 21)$$) like '%invalid_infants%', 'I4b. hasta 20 infantes');
select pg_temp.ok((select count(*) from bookings where holder_name = 'X IN') = 0, 'I4c. los intentos inválidos no dejaron ninguna reserva');
select pg_temp.ok(pg_temp.err(:'adm', $$select create_manual_sale('whatsapp', 'X', 'IN', '3001234567', null, 'X Tour', current_date, null, null, null, 1, 100000, 0, 0, null, null, 'us', 0, 1, null, 2)$$) like '%invalid_pax%', 'I4d. con infantes, sigue haciendo falta al menos 1 adulto (un grupo solo de niños e infantes no se vende)');

-- ---------- Comisión: los infantes no cuentan ----------
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, jsonb_build_object('provider_id', %L), 'Proveedor del parasail')::text$$, :'m1', :'prov'));
select pg_temp.ok((select commission_cop from bookings where id = :'m1') = 40000, 'C1. la comisión es de 2 pasajeros × 20.000 = 40.000 (el infante no cuenta)');

-- ---------- Administrador: edita los infantes ----------
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"infants":3}'::jsonb, 'Llegan dos infantes más')::text$$, :'m1'));
select pg_temp.ok((select infants from bookings where id = :'m1') = 3, 'E1. el administrador cambia a 3 infantes');
select pg_temp.ok((select commission_cop from bookings where id = :'m1') = 40000 and (select total_cop from bookings where id = :'m1') = 260000, 'E1b. no cambia el valor ni la comisión');
select pg_temp.ok((select booking_status from bookings where id = :'m1') = 'confirmed' and (select reschedule_count from bookings where id = :'m1') = 0 and (select adults from bookings where id = :'m1') = 2, 'E1c. ni el estado, ni cuenta como reprogramación, ni toca los adultos');
select pg_temp.ok((select count(*) from audit_log where table_name = 'bookings' and record_id = :'m1' and old_values->>'infants' = '1' and new_values->>'infants' = '3'
                      and not (new_values ? 'adults') and reason = 'Llegan dos infantes más') = 1, 'E2. queda en la auditoría: antes 1, ahora 3, solo ese campo, con el motivo');
-- Adultos e infantes en el mismo cambio: la comisión sigue a adultos + niños.
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"adults":3,"infants":0}'::jsonb, 'Suma un adulto y los infantes ya no van')::text$$, :'m1'));
select pg_temp.ok((select adults from bookings where id = :'m1') = 3 and (select infants from bookings where id = :'m1') = 0 and (select commission_cop from bookings where id = :'m1') = 60000, 'E3. con 3 adultos y 0 infantes la comisión es 3 × 20.000 = 60.000');

-- Reserva de la web: los infantes NO abren el precio (solo un cambio de adultos o niños lo hace).
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"infants":2}'::jsonb, 'Llegan con dos infantes')::text$$, :'w1'));
select pg_temp.ok((select infants from bookings where id = :'w1') = 2 and (select total_cop from bookings where id = :'w1') = 260000 and (select commission_cop from bookings where id = :'w1') = 40000, 'W1. se agregan infantes a una reserva de la web sin tocar el precio ni la comisión');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"infants":1,"total_cop":300000}'::jsonb, 'Intento de cambiar el precio')::text$$, :'w1')) like '%web_price_locked%', 'W2. cambiar solo los infantes NO permite cambiar el precio de una compra de la web');
select pg_temp.ok((select infants from bookings where id = :'w1') = 2, 'W2b. y el intento fallido no cambió nada');

-- Valores inválidos al editar.
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"infants":21}'::jsonb, 'Demasiados')::text$$, :'m1')) like '%invalid_infants%', 'V1. hasta 20 infantes');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"infants":-1}'::jsonb, 'Negativo')::text$$, :'m1')) like '%invalid_infants%', 'V2. no puede ser negativo');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"infants":"abc"}'::jsonb, 'Texto')::text$$, :'m1')) like '%invalid_infants%', 'V3. un texto no es un número');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"infants":1.5}'::jsonb, 'Decimal')::text$$, :'m1')) like '%invalid_infants%', 'V4. un decimal no es un número entero');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"infants":null}'::jsonb, 'Nulo')::text$$, :'m1')) like '%invalid_infants%', 'V5. un nulo se rechaza (para quitarlos se manda 0)');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"infants":2}'::jsonb, 'x')::text$$, :'m1')) like '%reason_required%', 'V6. todo cambio exige motivo');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select admin_update_booking(%L, '{"infants":2}'::jsonb, 'No soy admin')::text$$, :'m1')) like '%forbidden%', 'V7. el asesor no cambia los infantes de una reserva');
select pg_temp.ok((select infants from bookings where id = :'m1') = 0, 'V8. los intentos inválidos no cambiaron nada');

-- Cancelada.
select pg_temp.q(:'adm', format($$select admin_cancel_booking(%L, 'Se cancela la venta')::text$$, :'m2'));
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"infants":1}'::jsonb, 'Ya cancelada')::text$$, :'m2')) like '%booking_cancelled%', 'X1. no se cambian los infantes de una reserva cancelada');

-- ---------- Comisión ya liquidada: los infantes no son dinero, los adultos sí están bloqueados ----------
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Nina', 'IN', '3145550000', null, 'Parasail', current_date - 1, '05:30', null, null, 2, 260000, 0, 0, null, null, 'us', 2, 0, null, 0)$$) as m6 \gset
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, jsonb_build_object('provider_id', %L), 'Proveedor')::text$$, :'m6', :'prov'));
select pg_temp.q(:'adm', format($$select create_settlement(%L, current_date - 10, current_date)$$, :'prov')) as sid \gset
select pg_temp.ok((select commission_status from bookings where id = :'m6') = 'in_settlement', 'L0. fixture: la venta quedó en una liquidación');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"adults":3}'::jsonb, 'Tarde')::text$$, :'m6')) like '%commission_locked%', 'L1. los adultos de una reserva liquidada siguen bloqueados');
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"infants":1}'::jsonb, 'Corrige el registro de infantes')::text$$, :'m6'));
select pg_temp.ok((select infants from bookings where id = :'m6') = 1 and (select commission_cop from bookings where id = :'m6') = 40000, 'L2. los infantes sí se pueden corregir (no afectan el dinero) y la comisión liquidada no cambia');
