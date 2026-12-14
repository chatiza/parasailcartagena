-- Pruebas de escenarios del dashboard contra Postgres real. Ejecutar con supabase/tests/run.sh
-- (aplica el stub de Supabase + todas las migraciones y luego este archivo). Falla (ON_ERROR_STOP) en la primera aserción rota.
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
$$ begin if cond is not true then raise exception 'FALLÓ: %', msg; end if; raise notice 'ok  %', msg; end $$;

-- Ejecuta sql como un rol/usuario y devuelve el mensaje de error (o null si no falló).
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

-- Ejecuta sql con el rol actual (propietario/sistema: sin RLS) y devuelve el error.
create or replace function pg_temp.err_su(sql text) returns text language plpgsql as
$$ declare m text; begin begin execute sql; exception when others then m := sqlerrm; end; return m; end $$;

-- Ejecuta sql como usuario y devuelve el primer valor como texto.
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
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@x.co'), ('00000000-0000-0000-0000-0000000000b1', 'asesor@x.co'),
  ('00000000-0000-0000-0000-0000000000c1', 'prov1@x.co'), ('00000000-0000-0000-0000-0000000000c2', 'prov2@x.co'),
  ('00000000-0000-0000-0000-0000000000d1', 'nadie@x.co');
insert into providers (id, name) values ('11111111-1111-1111-1111-111111111111', 'Marine del Sur'), ('22222222-2222-2222-2222-222222222222', 'Vuelos del Caribe');
insert into staff (user_id, role, full_name, provider_id) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin', 'Admin Uno', null),
  ('00000000-0000-0000-0000-0000000000b1', 'advisor', 'Asesora Uno', null),
  ('00000000-0000-0000-0000-0000000000c1', 'provider', 'Proveedor Uno', '11111111-1111-1111-1111-111111111111'),
  ('00000000-0000-0000-0000-0000000000c2', 'provider', 'Proveedor Dos', '22222222-2222-2222-2222-222222222222');

-- Reglas: Marine del Sur = 10 % de la venta neta; Vuelos del Caribe = $20.000 por pasajero (tarifa acordada del parasail)
insert into commission_rules (provider_id, experience_id, kind, percent_bp, valid_from) values ('11111111-1111-1111-1111-111111111111', null, 'percent_of_sale', 1000, current_date - 60);
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values ('22222222-2222-2222-2222-222222222222', 'parasail', 'fixed_per_pax', 20000, current_date - 60);

-- Reserva A (parasail, 2 pax, $260.000, anticipo $52.000) creada por la web → el webhook (sistema) la paga
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status, provider_id)
values ('aaaaaaaa-0000-0000-0000-00000000000a', 'parasail', current_date + 3, 'morning', 'h1', 2, 0, 260000, 52000, 'Ana', 'a@x.co', '+573001', 'Hotel Sol', 'pending_payment', '11111111-1111-1111-1111-111111111111');
-- Reserva B (parasail, 3 pax, $450.000, anticipo $90.000) queda sin pagar
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status, provider_id)
values ('bbbbbbbb-0000-0000-0000-00000000000b', 'parasail', current_date + 4, 'morning', 'h3', 3, 0, 450000, 90000, 'Beto', 'b@x.co', '+573002', 'Hostal Mar', 'pending_payment', '22222222-2222-2222-2222-222222222222');
-- (Las dos las vendió la asesora: el asesor ahora solo ve y atiende sus propias ventas.)
update bookings set advisor_id = '00000000-0000-0000-0000-0000000000b1' where id in ('aaaaaaaa-0000-0000-0000-00000000000a', 'bbbbbbbb-0000-0000-0000-00000000000b');

select pg_temp.ok((select count(*) from payments where kind = 'online' and status = 'initiated') = 2, '1. nuevas reservas crean un pago "iniciado" en el ledger');
select pg_temp.ok((select received_cop from admin_bookings where id = 'bbbbbbbb-0000-0000-0000-00000000000b') = 0, '4. un pago iniciado/pendiente NO cuenta como recaudo');
select pg_temp.ok((select booking_status from bookings where id = 'bbbbbbbb-0000-0000-0000-00000000000b') = 'pending_confirmation', '4b. sin pago la reserva sigue pendiente de confirmación');

-- Webhook de Bold aprueba A
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-1' where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
select pg_temp.ok((select status from payments where booking_id = 'aaaaaaaa-0000-0000-0000-00000000000a' and kind = 'online') = 'approved', '3. pago aprobado se refleja en el ledger');
select pg_temp.ok((select booking_status from bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 'confirmed', '3b. la reserva pasa a confirmada');
select pg_temp.ok((select net_paid_cop from admin_bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 52000, '3c. recaudo = anticipo');
select pg_temp.ok((select payment_status from admin_bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 'partial', '5. pago parcial: NO figura como pagada con saldo pendiente');
select pg_temp.ok((select balance_due_cop from admin_bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 208000, '5b. saldo = 260.000 − 52.000');
select pg_temp.ok((select commission_cop from bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 26000, '11. comisión 10 % de la venta neta = 26.000');
select pg_temp.ok((select commission_status from bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 'pending', '11b. comisión queda pendiente de liquidar');

-- Webhook repetido / evento duplicado no duplica el ledger
update bookings set status = 'paid', paid_at = now() where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
select pg_temp.ok((select count(*) from payments where booking_id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 1, '3d. el ledger no se duplica');

-- B pagada: parasail 3 pax × 20.000 = 60.000 (regla de tarifa por pasajero)
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-2' where id = 'bbbbbbbb-0000-0000-0000-00000000000b';
select pg_temp.ok((select commission_cop from bookings where id = 'bbbbbbbb-0000-0000-0000-00000000000b') = 60000, '11c. comisión por pasajero = 60.000');

-- Un cambio posterior de tarifa NO altera la comisión ya congelada
select pg_temp.ok(pg_temp.err('00000000-0000-0000-0000-0000000000a1', $$update commission_rules set percent_bp = 2000$$) like '%commission_rule_immutable%', '11d0. una regla de comisión no se edita (se versiona)');
update commission_rules set active = false where provider_id = '11111111-1111-1111-1111-111111111111';
insert into commission_rules (provider_id, kind, percent_bp, valid_from) values ('11111111-1111-1111-1111-111111111111', 'percent_of_sale', 2000, current_date);
select pg_temp.ok((select commission_cop from bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 26000, '11d. cambiar la tarifa no modifica comisiones ya calculadas');

-- ---------- Seguridad (RLS y roles) ----------
\set admin '00000000-0000-0000-0000-0000000000a1'
\set asesor '00000000-0000-0000-0000-0000000000b1'
\set prov1 '00000000-0000-0000-0000-0000000000c1'
\set prov2 '00000000-0000-0000-0000-0000000000c2'
\set nadie '00000000-0000-0000-0000-0000000000d1'

select pg_temp.ok(pg_temp.q(:'admin', 'select count(*) from admin_bookings')::int = 2, '14. el administrador ve las reservas');
select pg_temp.ok(pg_temp.q(:'asesor', 'select count(*) from admin_bookings')::int = 0, '14b. el asesor NO ve la vista financiera');
select pg_temp.ok(pg_temp.q(:'asesor', 'select count(*) from bookings')::int = 0, '14c. el asesor no ve filas de bookings (RLS)');
select pg_temp.ok(pg_temp.q(:'asesor', 'select count(*) from payments')::int = 0, '14d. el asesor no ve pagos (RLS)');
select pg_temp.ok(pg_temp.q(:'prov1', 'select count(*) from commission_rules')::int = 0, '14e. el proveedor no ve comisiones (RLS)');
select pg_temp.ok(pg_temp.q(:'nadie', 'select count(*) from ops_bookings')::int = 0, '14f. un usuario sin rol no ve nada');
select pg_temp.ok(pg_temp.err(:'asesor', 'update bookings set total_cop = 1') like '%permission denied%', '6. el asesor no puede cambiar precios directamente');
select pg_temp.ok(pg_temp.err(:'asesor', $$select admin_update_booking('aaaaaaaa-0000-0000-0000-00000000000a', '{"discount_cop":1000}', 'x quiero')$$) like '%forbidden%', '6b. el asesor no puede usar la función de precios');
select pg_temp.ok(pg_temp.err(:'asesor', $$select decide_change(gen_random_uuid(), true, 'ok')$$) like '%forbidden%', '8. el asesor no puede aprobar novedades');
select pg_temp.ok(pg_temp.err(:'prov1', $$select verify_payment(gen_random_uuid(), true)$$) like '%forbidden%', '14g. el proveedor no verifica pagos');
select pg_temp.ok(pg_temp.err(:'asesor', $$insert into audit_log (actor_role, action, table_name) values ('x','x','x')$$) like '%permission denied%', '15. nadie inserta a mano en la auditoría');
select pg_temp.ok(pg_temp.err(:'admin', $$delete from audit_log$$) like '%permission denied%', '15b. ni el administrador borra auditoría');
select pg_temp.ok(pg_temp.err(null, $$select * from admin_bookings$$) like '%permission denied%' or pg_temp.q(null, 'select count(*) from admin_bookings')::int = 0, '14h. sin sesión no se ve nada');

-- Proveedor = la operación: ve TODAS las reservas (de cualquier empresa) con toda la información
select pg_temp.ok(pg_temp.q(:'prov1', 'select count(*) from ops_bookings')::int = 2, '7. el proveedor 1 ve todas las reservas');
select pg_temp.ok(pg_temp.q(:'prov2', $$select string_agg(experience_id, ',' order by experience_id) from ops_bookings$$) = 'parasail,parasail', '7b. el proveedor 2 también (no solo las de su empresa)');
select pg_temp.ok(pg_temp.q(:'prov1', $$select (holder_phone = '+573001' and balance_due_cop = 208000 and lodging = 'Hotel Sol' and advisor_name = 'Asesora Uno')::text from ops_bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a'$$) = 'true', '7c. con celular, hospedaje, saldo y quién vendió');
select pg_temp.ok(pg_temp.err(:'prov1', 'select total_cop from ops_bookings') like '%does not exist%', '7d. la vista operativa no expone descuentos ni comisiones (el valor va en payable_cop)');
select pg_temp.ok(pg_temp.err(:'prov1', $$select set_attendance('bbbbbbbb-0000-0000-0000-00000000000b', 'attended')$$) like '%activity_not_started%', '7e. el proveedor marca la asistencia de cualquier reserva (solo lo frena que aún no es el día)');
-- Asesor (vendedor): ve sus ventas con teléfono y saldo
select pg_temp.ok(pg_temp.q(:'asesor', $$select balance_due_cop::text from ops_bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a'$$) = '208000', '6c. el asesor ve el saldo a cobrar');

-- ---------- Asistencia ----------
select pg_temp.ok(pg_temp.err(:'asesor', $$select set_attendance('aaaaaaaa-0000-0000-0000-00000000000a', 'attended')$$) like '%activity_not_started%', '6d. no se marca asistencia antes del día de la actividad');
update bookings set date = current_date where id = 'aaaaaaaa-0000-0000-0000-00000000000a';  -- (sistema) el día llegó
select pg_temp.ok((select original_date from bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = current_date + 3, '9a. reprogramación conserva la fecha original');
select pg_temp.ok((select booking_status from bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 'confirmed' and (select reschedule_count from bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 1, '9b. reprogramada sigue «confirmada»; la reprogramación se cuenta aparte (reschedule_count)');
select pg_temp.q(:'asesor', $$select set_attendance('aaaaaaaa-0000-0000-0000-00000000000a', 'attended', 'Llegaron puntuales')$$);
select pg_temp.ok((select attendance_status from bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 'attended', '6e. el asesor registra asistencia');
select pg_temp.ok((select net_paid_cop from admin_bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 52000, '6f. la asistencia NO cambia lo financiero');

-- ---------- Novedades con aprobación ----------
select pg_temp.q(:'asesor', $$select report_change('bbbbbbbb-0000-0000-0000-00000000000b', 'weather_reschedule', 'Mar picado', current_date + 9)$$) as change_id \gset
select pg_temp.ok((select approval_status from booking_changes where id = :'change_id') = 'pending', '8b. el cambio de fecha queda pendiente de aprobación');
select pg_temp.ok((select date from bookings where id = 'bbbbbbbb-0000-0000-0000-00000000000b') = current_date + 4, '8c. la fecha NO cambia hasta que el administrador apruebe');
select pg_temp.ok((select booking_status from bookings where id = 'bbbbbbbb-0000-0000-0000-00000000000b') = 'reschedule_requested', '8d. estado "reprogramación solicitada"');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select decide_change(%L, true, 'ok')$$, :'change_id')) like '%forbidden%', '8e. el solicitante no aprueba su propia solicitud');
select pg_temp.q(:'admin', format($$select decide_change(%L, true, 'Aprobado por clima')$$, :'change_id'));
select pg_temp.ok((select date from bookings where id = 'bbbbbbbb-0000-0000-0000-00000000000b') = current_date + 9, '9c. aprobado: la fecha cambia');
select pg_temp.ok((select count(*) from audit_log where table_name = 'bookings' and record_id = 'bbbbbbbb-0000-0000-0000-00000000000b' and new_values ? 'date') >= 1, '9d. el cambio queda en la auditoría con valores anterior/nuevo');
select pg_temp.ok((select decided_by from booking_changes where id = :'change_id') = :'admin'::uuid, '9e. queda quién aprobó');

-- ---------- Pagos manuales ----------
select pg_temp.q(:'asesor', $$select report_manual_payment('aaaaaaaa-0000-0000-0000-00000000000a', 208000, 'efectivo', now(), 'recibo 1')$$) as mp \gset
select pg_temp.ok((select received_cop from admin_bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 52000, '4c. un pago manual sin verificar NO es recaudo');
select pg_temp.ok((select payment_status from admin_bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 'in_verification', '4d. estado "pago en verificación"');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select verify_payment(%L, true)$$, :'mp')) like '%forbidden%', '4e. el asesor no verifica');
select pg_temp.ok(pg_temp.err(:'asesor', $$select report_manual_payment('aaaaaaaa-0000-0000-0000-00000000000a', 1000, 'efectivo')$$) like '%amount_exceeds_balance%', '5c. no se puede pagar más que el saldo');
select pg_temp.q(:'admin', format($$select verify_payment(%L, true, 'Contado en caja')$$, :'mp'));
select pg_temp.ok((select payment_status from admin_bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 'paid', '5d. con el saldo verificado la reserva queda pagada');
select pg_temp.ok((select balance_due_cop from admin_bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 0, '5e. saldo 0');
select pg_temp.ok((select reported_by from payments where id = :'mp') = :'asesor'::uuid and (select verified_by from payments where id = :'mp') = :'admin'::uuid, '10b. se registra quién reportó y quién verificó');
select pg_temp.ok(pg_temp.err_su(format($$update payments set amount_cop = 1 where id = %L$$, :'mp')) like '%payment_approved_immutable%', '10c. un pago aprobado no se edita');
select pg_temp.ok(pg_temp.err_su($$delete from payments$$) like '%payments_immutable%', '10d. los pagos no se borran');

-- ---------- Cancelación + reembolso parcial ----------
select pg_temp.q(:'admin', $$select admin_cancel_booking('bbbbbbbb-0000-0000-0000-00000000000b', 'Cliente cancela')$$);
select pg_temp.ok((select count(*) from payments where booking_id = 'bbbbbbbb-0000-0000-0000-00000000000b' and status = 'approved') = 1, '10. la cancelación NO elimina los pagos históricos');
select pg_temp.ok((select commission_status from bookings where id = 'bbbbbbbb-0000-0000-0000-00000000000b') = 'void', '11e. al cancelar, la comisión pendiente se anula');
select pg_temp.q(:'admin', $$select register_refund('bbbbbbbb-0000-0000-0000-00000000000b', 40000, 'transferencia', 'Reembolso parcial 40k')$$);
select pg_temp.ok((select payment_status from admin_bookings where id = 'bbbbbbbb-0000-0000-0000-00000000000b') = 'partial_refund', '10e. reembolso parcial');
select pg_temp.ok(pg_temp.err(:'admin', $$select register_refund('bbbbbbbb-0000-0000-0000-00000000000b', 90000, 'otro', 'demasiado')$$) like '%refund_exceeds_paid%', '10f. no se reembolsa más de lo pagado');

-- ---------- Liquidación ----------
update bookings set date = current_date - 1 where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
select pg_temp.q(:'admin', $$select create_settlement('11111111-1111-1111-1111-111111111111', current_date - 10, current_date)$$) as sid \gset
select pg_temp.ok((select commission_total_cop from provider_settlements where id = :'sid') = 26000, '11f. la liquidación suma las comisiones congeladas');
select pg_temp.ok((select commission_status from bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 'in_settlement', '11g. la reserva queda en liquidación');
-- (Estas reservas pasan a ser ventas manuales: el precio de las compras de la web es fijo y se prueba más abajo.)
update bookings set source = 'manual' where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
select pg_temp.ok(pg_temp.err(:'admin', $$select admin_update_booking('aaaaaaaa-0000-0000-0000-00000000000a', '{"discount_cop":5000}', 'ajuste tardío')$$) like '%commission_locked%', '11h. no se cambia el precio de una reserva ya liquidada sin anular la liquidación');
select pg_temp.q(:'admin', format($$select add_settlement_adjustment(%L, -2000, 'Descuento por demora')$$, :'sid'));
select pg_temp.q(:'admin', format($$select pay_settlement(%L, 'transferencia', 'REF1')$$, :'sid'));
select pg_temp.ok((select total_cop from provider_settlements where id = :'sid') = 24000, '11i. total liquidado = comisión + ajuste');
select pg_temp.ok((select commission_status from bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 'paid', '11j. comisión pagada');

-- ---------- Cierre mensual ----------
-- Dos meses atrás para que el periodo esté terminado: se crea una reserva histórica pagada
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status, created_at, provider_id)
values ('cccccccc-0000-0000-0000-00000000000c', 'parasail', (date_trunc('month', current_date) - interval '40 days')::date, 'night', 'h2', 2, 0, 420000, 84000, 'Cris', 'c@x.co', '+573003', 'Hotel', 'pending_payment',
        (date_trunc('month', current_date) - interval '45 days'), '11111111-1111-1111-1111-111111111111');
update bookings set status = 'paid', paid_at = (date_trunc('month', current_date) - interval '44 days') where id = 'cccccccc-0000-0000-0000-00000000000c';
update payments set occurred_at = (date_trunc('month', current_date) - interval '44 days') where booking_id = 'cccccccc-0000-0000-0000-00000000000c';  -- (sistema)
select to_char((date_trunc('month', current_date) - interval '40 days')::date, 'YYYY-MM-01') as mes \gset
select pg_temp.ok((pg_temp.q(:'admin', format($$select month_report(%L)->'totals'->>'activities_n'$$, :'mes')))::int >= 1, '12. el reporte mensual cuenta las actividades del mes');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select month_report(%L)$$, :'mes')) like '%forbidden%', '12b. solo el administrador consulta cierres');
select pg_temp.q(:'admin', format($$select approve_closing(%L, 'Cierre de prueba')$$, :'mes'));
select pg_temp.ok((select count(*) from month_closings where status = 'approved') = 1, '12c. cierre aprobado');
select pg_temp.ok(pg_temp.err(:'admin', format($$select approve_closing(%L)$$, :'mes')) like '%already_closed%', '12d. no se cierra dos veces');
update bookings set source = 'manual' where id = 'cccccccc-0000-0000-0000-00000000000c';
select pg_temp.ok(pg_temp.err(:'admin', $$select admin_update_booking('cccccccc-0000-0000-0000-00000000000c', '{"discount_cop":10000}', 'corrijo precio')$$) like '%period_closed%', '12e. el mes cerrado bloquea cambios ordinarios');
select pg_temp.ok(pg_temp.err(:'admin', format($$select authorize_period_correction(%L, 'corto')$$, :'mes')) is not null, '12f. la corrección extraordinaria exige motivo de verdad');
select pg_temp.q(:'admin', format($$select authorize_period_correction(%L, 'Descuento acordado con el cliente que no se registró')$$, :'mes'));
select pg_temp.q(:'admin', $$select admin_update_booking('cccccccc-0000-0000-0000-00000000000c', '{"discount_cop":10000}', 'corrijo precio')$$);
select pg_temp.ok((select discount_cop from bookings where id = 'cccccccc-0000-0000-0000-00000000000c') = 10000, '12g. con corrección autorizada el cambio procede');
select pg_temp.ok((select count(*) from audit_log where table_name = 'closing_overrides') = 1, '12h. la corrección queda auditada');
select pg_temp.ok(jsonb_array_length(pg_temp.q(:'admin', format($$select closing_drift(%L)::text$$, :'mes'))::jsonb) >= 1, '12i. se detectan las diferencias posteriores al cierre');
select pg_temp.ok((select count(*) from month_closings) = 1, '12j. el cierre original sigue ahí');
select pg_temp.ok(pg_temp.err_su($$delete from month_closings$$) like '%audit_log_immutable%', '12k. los cierres no se borran ni con acceso de propietario');
select pg_temp.ok(pg_temp.err(:'admin', $$select admin_update_booking('cccccccc-0000-0000-0000-00000000000c', '{"discount_cop":10000}', 'x')$$) like '%reason_required%', '15c. todo cambio exige motivo');

-- ---------- Integridad de la auditoría ----------
select pg_temp.ok(pg_temp.err_su($$update audit_log set reason = 'x'$$) like '%audit_log_immutable%' and pg_temp.err_su($$delete from audit_log$$) like '%audit_log_immutable%', '15d. la auditoría no se edita ni se borra ni con acceso de propietario');
select pg_temp.ok((select count(*) from audit_log where new_values::text like '%@x.co%') = 0, '15e. correos y teléfonos no se copian a la auditoría');

-- ---------- Dashboard ----------
select pg_temp.ok((pg_temp.q(:'admin', $$select admin_dashboard(current_date - 60, current_date + 30, 'activity')->'financial'->>'commission_generated_cop'$$))::int > 0, 'dashboard responde con comisiones generadas');
select pg_temp.ok((pg_temp.q(:'admin', $$select (admin_dashboard(current_date - 60, current_date + 30, 'activity')->'financial'->>'expenses_cop') is null$$)) = 'true', 'gastos: null mientras no existan datos confiables');
select pg_temp.ok(pg_temp.err(:'asesor', $$select admin_dashboard(current_date - 1, current_date)$$) like '%forbidden%', 'el dashboard financiero es solo del administrador');
select pg_temp.ok(json_array_length(pg_temp.q(:'admin', $$select admin_report('ventas_experiencia', current_date - 60, current_date + 30, 'activity')::text$$)::json) >= 1, 'reportes por experiencia');


-- ---------- Perfil, mis solicitudes, personal ----------
select pg_temp.ok(pg_temp.q(:'asesor', $$select (app_me()::jsonb)->>'role'$$) = 'advisor', 'app_me devuelve el rol');
select pg_temp.ok(pg_temp.q(:'nadie', $$select app_me()::text$$) is null, 'app_me es null sin rol');
select pg_temp.ok(pg_temp.q(:'asesor', 'select count(*) from my_changes')::int = 1, '8f. el asesor consulta el estado de sus solicitudes');
select pg_temp.ok(pg_temp.q(:'prov1', 'select count(*) from my_changes')::int = 1 and pg_temp.q(:'prov1', 'select reported_by_name from my_changes') = 'Asesora Uno', '8g. el proveedor (la operación) ve todas las novedades y quién las reportó');
select pg_temp.ok(pg_temp.err(:'asesor', $$select admin_create_staff(gen_random_uuid(), 'admin', 'Intruso')$$) like '%forbidden%', 'el asesor no crea usuarios');
select pg_temp.ok(pg_temp.err(:'admin', format($$select admin_update_staff(%L, 'advisor', 'Admin Uno', null, true)$$, :'admin')) like '%cannot_demote_self%', 'el administrador no se quita su propio rol');
select pg_temp.err(:'asesor', $$update staff set role = 'admin'$$);
select pg_temp.err(:'prov1', $$update staff set role = 'admin', provider_id = null$$);
select pg_temp.ok((select role from staff where user_id = :'asesor') = 'advisor' and (select role from staff where user_id = :'prov1') = 'provider', 'nadie se asciende a sí mismo (RLS: 0 filas)');

select pg_temp.ok((select (x->>'owed_now_cop')::int from json_array_elements(pg_temp.q(:'admin', $$select provider_summary(current_date - 60, current_date + 30)::text$$)::json) x where x->>'name' = 'Marine del Sur') >= 0, 'resumen por proveedor');
select pg_temp.ok(pg_temp.err(:'prov1', $$select provider_summary(current_date - 1, current_date)$$) like '%forbidden%', 'el proveedor no ve el resumen financiero de proveedores');

-- ---------- Datos personales fuera de la auditoría ----------
select pg_temp.q(:'asesor', $$select report_change('aaaaaaaa-0000-0000-0000-00000000000a', 'data_correction', 'Teléfono mal escrito', null, null, '{"holder_phone":"+57999888777","notes":"Prefiere llamada"}'::jsonb)$$) as fix \gset
select pg_temp.ok(pg_temp.err(:'asesor', $$select report_change('aaaaaaaa-0000-0000-0000-00000000000a', 'data_correction', 'x quiero', null, null, '{"total_cop":1}'::jsonb)$$) like '%field_not_allowed%', '6g. una corrección de datos no puede tocar importes');
select pg_temp.ok(pg_temp.err(:'admin', $$select admin_update_booking('aaaaaaaa-0000-0000-0000-00000000000a', '{"experience_id":"buceo"}', 'prueba')$$) like '%invalid_experience%', 'la experiencia debe existir');
update bookings set date = current_date + 1 where id = 'aaaaaaaa-0000-0000-0000-00000000000a'; -- fuera de cierres
select pg_temp.q(:'admin', format($$select decide_change(%L, true, 'Corregido')$$, :'fix'));
select pg_temp.ok((select holder_phone from bookings where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = '+57999888777', '9f. la corrección aprobada se aplica');
select pg_temp.ok((select count(*) from audit_log where old_values::text like '%999888777%' or new_values::text like '%999888777%' or old_values::text like '%+573001%') = 0, '15f. teléfonos y correcciones no se copian a la auditoría');

-- ---------- Endurecimiento tras la revisión independiente ----------
-- (a) report_change de inasistencia / incidencia funciona (había una variable ambigua)
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status, provider_id)
values ('dddddddd-0000-0000-0000-00000000000d', 'parasail', current_date, 'morning', 'h1', 2, 0, 260000, 52000, 'Dora', 'd@x.co', '+573004', 'Hotel', 'pending_payment', '11111111-1111-1111-1111-111111111111');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-D' where id = 'dddddddd-0000-0000-0000-00000000000d';
select pg_temp.q(:'prov1', $$select report_change('dddddddd-0000-0000-0000-00000000000d', 'no_show', 'No llegaron')$$) is not null as ok_ns \gset
select pg_temp.ok((select attendance_status from bookings where id = 'dddddddd-0000-0000-0000-00000000000d') = 'no_show', 'H5. el proveedor reporta una inasistencia');
select pg_temp.q(:'prov1', $$select report_change('dddddddd-0000-0000-0000-00000000000d', 'other', 'Cliente se mareó')$$) as _x \gset
select pg_temp.ok((select attendance_status from bookings where id = 'dddddddd-0000-0000-0000-00000000000d') = 'incident', 'H5b. incidencia operativa');
-- (b) un reembolso del administrador y luego la anulación de Bold no dejan el neto negativo
select pg_temp.q(:'admin', $$select register_refund('dddddddd-0000-0000-0000-00000000000d', 30000, 'transferencia', 'Reembolso parcial')$$) as _y \gset
update bookings set status = 'refunded' where id = 'dddddddd-0000-0000-0000-00000000000d';
select pg_temp.ok((select net_paid_cop from admin_bookings where id = 'dddddddd-0000-0000-0000-00000000000d') = 0, 'H2. reembolso manual + anulación de Bold: el neto queda en 0, no negativo');
select pg_temp.ok(pg_temp.err_su($$insert into payments (booking_id, kind, status, amount_cop) values ('dddddddd-0000-0000-0000-00000000000d', 'refund', 'approved', 1)$$) like '%refund_exceeds_paid%', 'H2b. ningún reembolso supera lo recibido, ni con acceso de sistema');
-- (c) liquidación: solo se reclama una vez y el total sale de lo reclamado
update bookings set date = current_date - 2 where id = 'cccccccc-0000-0000-0000-00000000000c';
select pg_temp.ok(pg_temp.err(:'admin', $$select create_settlement('11111111-1111-1111-1111-111111111111', current_date - 1, current_date - 1)$$) like '%nothing_to_settle%', 'H1. una liquidación sin reservas reclamadas falla y no deja una liquidación fantasma');
select pg_temp.ok((select count(*) from provider_settlements where commission_total_cop > 0 and not exists (select 1 from bookings b where b.settlement_id = provider_settlements.id)) = 0, 'H1b. no existen liquidaciones sin reservas');
-- (d) comisión con regla enorme nunca rompe el pago (webhook). La regla más nueva del proveedor 2 en parasail manda sobre la de 20.000.
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values ('22222222-2222-2222-2222-222222222222', 'parasail', 'fixed_per_pax', 100000000, current_date - 60);
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status, provider_id)
values ('eeeeeeee-0000-0000-0000-00000000000e', 'parasail', current_date + 5, 'night', 'h2', 25, 0, 5250000, 1050000, 'Grupo', 'g@x.co', '+573005', 'Hotel', 'pending_payment', '22222222-2222-2222-2222-222222222222');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-E', advisor_id = '00000000-0000-0000-0000-0000000000b1' where id = 'eeeeeeee-0000-0000-0000-00000000000e';
select pg_temp.ok((select status from bookings where id = 'eeeeeeee-0000-0000-0000-00000000000e') = 'paid', 'H4. un pago de Bold nunca falla por el cálculo de comisión');
select pg_temp.ok((select commission_cop from bookings where id = 'eeeeeeee-0000-0000-0000-00000000000e') = 2000000000, 'H4b. la comisión se topa en vez de desbordar');
update closing_overrides set closed_at = now() where closed_at is null; -- cierra la corrección anterior
-- (e) mes cerrado: reembolso/pago manual con fecha del mes cerrado, y comisión manual
select pg_temp.ok(pg_temp.err(:'admin', format($$select register_refund('cccccccc-0000-0000-0000-00000000000c', 1000, 'otro', 'reembolso al mes cerrado', (%L::date + 14)::timestamptz)$$, :'mes')) like '%period_closed%' or pg_temp.err(:'admin', format($$select register_refund('cccccccc-0000-0000-0000-00000000000c', 1000, 'otro', 'reembolso al mes cerrado', (%L::date + 14)::timestamptz)$$, :'mes')) like '%refund_exceeds%', 'H3. no se registran reembolsos fechados en un mes cerrado');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select report_manual_payment('cccccccc-0000-0000-0000-00000000000c', 1000, 'efectivo', (%L::date + 14)::timestamptz)$$, :'mes')) is not null, 'H3b. el asesor no reporta pagos con fecha de un mes cerrado');
-- la corrección extraordinaria vigente solo sirve al administrador (el asesor sigue bloqueado)
select pg_temp.q(:'admin', format($$select authorize_period_correction(%L, 'Corrección para verificar el candado por actor')$$, :'mes'));
update bookings set advisor_id = null, date = (:'mes'::date + 14) where id = 'cccccccc-0000-0000-0000-00000000000c'; -- (sistema) de vuelta al mes cerrado
select pg_temp.ok(pg_temp.err(:'asesor', $$select set_attendance('cccccccc-0000-0000-0000-00000000000c', 'attended')$$) is not null, 'H11. con una corrección autorizada, el asesor sigue sin poder tocar el mes cerrado');

-- ---------- Eliminar reservas ----------
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('ffffffff-0000-0000-0000-00000000000f', 'parasail', current_date + 20, 'morning', 'h3', 2, 0, 300000, 60000, 'Prueba Uno', 'p1@x.co', '+573009', 'Hotel', 'pending_payment');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-F' where id = 'ffffffff-0000-0000-0000-00000000000f';
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('99999999-0000-0000-0000-000000000009', 'parasail', current_date + 21, 'morning', 'h3', 1, 0, 150000, 30000, 'Prueba Dos', 'p2@x.co', '+573010', 'Hotel', 'pending_payment');
update bookings set status = 'expired' where id = '99999999-0000-0000-0000-000000000009';
select pg_temp.ok(pg_temp.err(:'asesor', $$select admin_delete_bookings(array['ffffffff-0000-0000-0000-00000000000f']::uuid[], 'prueba', 'ELIMINAR')$$) like '%forbidden%', 'D1. el asesor no elimina reservas');
select pg_temp.ok(pg_temp.err(:'prov1', $$select admin_delete_bookings(array['ffffffff-0000-0000-0000-00000000000f']::uuid[], 'prueba', 'ELIMINAR')$$) like '%forbidden%', 'D1b. el proveedor no elimina reservas');
select pg_temp.ok(pg_temp.err(:'admin', $$select admin_delete_bookings(array['ffffffff-0000-0000-0000-00000000000f']::uuid[], 'prueba', 'eliminar')$$) like '%confirmation_required%', 'D2. exige escribir ELIMINAR');
select pg_temp.ok(pg_temp.err(:'admin', $$select admin_delete_bookings(array['ffffffff-0000-0000-0000-00000000000f']::uuid[], '', 'ELIMINAR')$$) like '%reason_required%', 'D2b. exige motivo');
select pg_temp.ok(pg_temp.err(:'asesor', $$delete from bookings$$) like '%permission denied%', 'D3. nadie borra reservas por SQL directo');
select pg_temp.ok(pg_temp.err_su($$delete from payments where booking_id = 'ffffffff-0000-0000-0000-00000000000f'$$) like '%payments_immutable%', 'D3b. el borrado de pagos sigue prohibido fuera de la función');
select pg_temp.q(:'admin', $$select admin_delete_bookings(array['ffffffff-0000-0000-0000-00000000000f','99999999-0000-0000-0000-000000000009']::uuid[], 'Reservas de prueba', 'ELIMINAR')::text$$) as del \gset
select pg_temp.ok((select count(*) from bookings where id in ('ffffffff-0000-0000-0000-00000000000f','99999999-0000-0000-0000-000000000009')) = 0, 'D4. las reservas desaparecen');
select pg_temp.ok((select count(*) from payments where booking_id in ('ffffffff-0000-0000-0000-00000000000f','99999999-0000-0000-0000-000000000009')) = 0, 'D4b. y sus pagos');
select pg_temp.ok((select count(*) from deleted_bookings where id = 'ffffffff-0000-0000-0000-00000000000f' and had_money and net_paid_cop = 60000) = 1, 'D5. queda constancia con el dinero que tenía');
select pg_temp.ok((select count(*) from deleted_bookings where to_jsonb(deleted_bookings)::text like '%Prueba%' or to_jsonb(deleted_bookings)::text like '%@x.co%') = 0, 'D5b. la constancia no guarda datos personales');
select pg_temp.ok((select count(*) from audit_log where table_name = 'bookings' and action = 'delete' and reason like 'Eliminación:%') >= 2, 'D6. la eliminación queda en la auditoría con su motivo');
select pg_temp.ok((select count(*) from audit_log where action = 'delete' and (old_values::text like '%Prueba%' or old_values::text like '%@x.co%')) = 0, 'D6b. sin datos personales en la auditoría');
select pg_temp.ok(pg_temp.err(:'admin', $$select count(*) from deleted_bookings$$) is null, 'D7. el administrador consulta las constancias');
select pg_temp.ok(pg_temp.err_su($$delete from deleted_bookings$$) like '%audit_log_immutable%', 'D7b. las constancias no se borran');
-- no se eliminan reservas en liquidación ni de un mes cerrado: se omiten y se informa
select pg_temp.ok(((pg_temp.q(:'admin', $$select admin_delete_bookings(array['aaaaaaaa-0000-0000-0000-00000000000a']::uuid[], 'prueba', 'ELIMINAR')::text$$))::json->'skipped'->0->>'reason') = 'commission_locked', 'D8. una reserva ya liquidada no se elimina');
select pg_temp.ok(((pg_temp.q(:'admin', $$select admin_delete_bookings(array['cccccccc-0000-0000-0000-00000000000c']::uuid[], 'prueba', 'ELIMINAR')::text$$))::json->'skipped'->0->>'reason') in ('period_closed', 'commission_locked'), 'D8b. una reserva de un mes cerrado no se elimina');

-- ---------- Proveedor por defecto de cada experiencia ----------
select pg_temp.ok(pg_temp.err(:'asesor', $$select set_experience_provider('parasail', '11111111-1111-1111-1111-111111111111')$$) like '%forbidden%', 'P1. solo el administrador elige el proveedor de una experiencia');
select pg_temp.ok((select p.name from experience_providers ep join providers p on p.id = ep.provider_id where ep.experience_id = 'parasail') = 'Marine Parasail', 'P1b. los datos iniciales asignan Marine Parasail al parasail');
-- El administrador quita la asignación: una venta web de parasail queda sin proveedor
select pg_temp.q(:'admin', $$select set_experience_provider('parasail', null)::text$$);
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('12121212-0000-0000-0000-000000000012', 'parasail', current_date + 30, 'night', 'h2', 2, 0, 420000, 84000, 'Web Uno', 'w1@x.co', '+573011', 'Hotel', 'pending_payment');
select pg_temp.ok((select provider_id from bookings where id = '12121212-0000-0000-0000-000000000012') is null, 'P2. sin proveedor configurado, la reserva queda sin proveedor');
select pg_temp.q(:'admin', $$select set_experience_provider('parasail', '22222222-2222-2222-2222-222222222222', true)::text$$) as asg \gset
select pg_temp.ok((select provider_id from bookings where id = '12121212-0000-0000-0000-000000000012') = '22222222-2222-2222-2222-222222222222', 'P3. "aplicar a las existentes" asigna las reservas sin proveedor');
-- venta web nueva de parasail → proveedor automático → al pagar se calcula el valor neto (las reglas del proveedor 2 en parasail se reemplazan por 70.000 por pax)
update commission_rules set active = false where provider_id = '22222222-2222-2222-2222-222222222222' and experience_id = 'parasail';
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values ('22222222-2222-2222-2222-222222222222', 'parasail', 'fixed_per_pax', 70000, current_date - 90);
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('13131313-0000-0000-0000-000000000013', 'parasail', current_date + 31, 'night', 'h2', 3, 0, 630000, 126000, 'Web Dos', 'w2@x.co', '+573012', 'Hotel', 'pending_payment');
select pg_temp.ok((select provider_id from bookings where id = '13131313-0000-0000-0000-000000000013') = '22222222-2222-2222-2222-222222222222', 'P4. una venta web nueva recibe sola el proveedor de su experiencia');
select pg_temp.ok((select commission_status from bookings where id = '13131313-0000-0000-0000-000000000013') = 'none', 'P5. sin pago aún no hay valor a pagar');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-W2' where id = '13131313-0000-0000-0000-000000000013';
select pg_temp.ok((select commission_cop from bookings where id = '13131313-0000-0000-0000-000000000013') = 210000, 'P6. al pagarse se calcula el valor neto del proveedor: 3 pax × 70.000');
select pg_temp.ok(pg_temp.err(:'admin', $$select set_experience_provider('buceo', null)$$) like '%invalid_experience%', 'P7. solo experiencias existentes');
select pg_temp.q(:'admin', $$select set_experience_provider('parasail', null)::text$$);
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('14141414-0000-0000-0000-000000000014', 'parasail', current_date + 32, 'night', 'h2', 1, 0, 210000, 42000, 'Web Tres', 'w3@x.co', '+573013', 'Hotel', 'pending_payment');
select pg_temp.ok((select provider_id from bookings where id = '14141414-0000-0000-0000-000000000014') is null, 'P8. al quitar la asignación, las nuevas quedan sin proveedor');

-- ---------- El asesor ve valor, abonado y saldo de sus ventas; el proveedor también (es la operación) ----------
select pg_temp.ok(pg_temp.q(:'asesor', $$select payable_cop || '/' || paid_cop || '/' || balance_due_cop from ops_bookings where id = 'eeeeeeee-0000-0000-0000-00000000000e'$$) = '5250000/1050000/4200000', 'A1. el asesor ve valor, abonado y por cobrar');
select pg_temp.ok(pg_temp.q(:'asesor', $$select (payable_cop - paid_cop = balance_due_cop)::text from ops_bookings where payable_cop > 0 and paid_cop > 0 and balance_due_cop > 0 limit 1$$) = 'true', 'A2. valor − abonado = por cobrar');
select pg_temp.ok(pg_temp.q(:'prov1', $$select payable_cop || '/' || paid_cop || '/' || balance_due_cop from ops_bookings where id = 'eeeeeeee-0000-0000-0000-00000000000e'$$) = '5250000/1050000/4200000', 'A3. el proveedor ve valor, abonado y saldo');
select pg_temp.ok(pg_temp.err(:'asesor', $$select commission_cop from ops_bookings$$) like '%does not exist%', 'A4. el asesor sigue sin ver comisiones');

-- ---------- Panel del asesor (solo lectura) ----------
select pg_temp.ok((pg_temp.q(:'asesor', $$select ops_summary()::text$$))::json->>'to_collect_cop' is not null, 'S1. el asesor ve su resumen con lo que falta por cobrar');
select pg_temp.ok((pg_temp.q(:'prov1', $$select ops_summary()::text$$))::json->>'to_collect_cop' is not null, 'S2. el proveedor ve el resumen con lo que falta por cobrar');
select pg_temp.ok((pg_temp.q(:'prov1', $$select ops_summary()::text$$))::json->>'today_n' is not null, 'S2b. pero sí sus conteos');
select pg_temp.ok((select count(*) from json_array_elements((pg_temp.q(:'asesor', $$select ops_summary()::text$$))::json->'to_collect') e) > 0
  and (select bool_and(e->>'holder_phone' is not null and e->>'attendance_status' is not null and e->>'provider_name' is not null)
         from json_array_elements((pg_temp.q(:'asesor', $$select ops_summary()::text$$))::json->'to_collect') e), 'S1b. cada reserva por cobrar del resumen trae celular, asistencia y proveedor (la hoja de acciones del asesor los usa)');
select pg_temp.ok((select count(*) from json_array_elements((pg_temp.q(:'asesor', $$select ops_summary()::text$$))::json->'upcoming') e where e->>'holder_phone' is not null) > 0
  and (select count(*) from json_array_elements((pg_temp.q(:'asesor', $$select ops_summary()::text$$))::json->'upcoming') e where not (e::jsonb ? 'holder_phone')) = 0, 'S1c. las reservas próximas también traen el celular');
select pg_temp.ok((select count(*) from (select e from json_array_elements((pg_temp.q(:'prov1', $$select ops_summary()::text$$))::json->'today') e union all select e from json_array_elements((pg_temp.q(:'prov1', $$select ops_summary()::text$$))::json->'upcoming') e) x where x.e->>'holder_phone' is not null) > 0, 'S2c. al proveedor le llega el celular en el resumen (para coordinar la operación)');
select pg_temp.ok(pg_temp.err(:'nadie', $$select ops_summary()$$) like '%forbidden%', 'S3. sin rol no hay resumen');
select pg_temp.ok(pg_temp.q(:'asesor', $$select payment_status from ops_bookings where id = 'eeeeeeee-0000-0000-0000-00000000000e'$$) = 'partial', 'S4. el asesor ve el estado de pago');
select pg_temp.ok(pg_temp.q(:'prov1', $$select count(*) from ops_bookings where payment_status is null$$)::int = 0, 'S5. el proveedor ve el estado de pago de todas');
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*) from ops_payments where booking_id = 'eeeeeeee-0000-0000-0000-00000000000e'$$)::int = 1, 'S6. el asesor ve los abonos de sus reservas');
select pg_temp.ok(pg_temp.err(:'asesor', $$select reference from ops_payments$$) like '%does not exist%', 'S7. los abonos no traen referencias internas');
select pg_temp.ok(pg_temp.q(:'prov1', $$select count(*) from ops_payments where booking_id = 'eeeeeeee-0000-0000-0000-00000000000e'$$)::int = 1, 'S8. el proveedor ve los abonos');
select pg_temp.ok(pg_temp.err(:'asesor', $$update bookings set notes = 'x'$$) like '%permission denied%' and pg_temp.err(:'asesor', $$delete from bookings$$) like '%permission denied%', 'S10. el asesor no edita ni borra reservas');

-- ---------- Eliminar usuarios ----------
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'asesor2@x.co');
insert into staff (user_id, role, full_name) values ('00000000-0000-0000-0000-0000000000e1', 'advisor', 'Asesor Dos');
update bookings set advisor_id = '00000000-0000-0000-0000-0000000000e1' where id = '13131313-0000-0000-0000-000000000013';
select pg_temp.ok(pg_temp.err(:'asesor', $$select admin_delete_staff('00000000-0000-0000-0000-0000000000e1')$$) like '%forbidden%', 'U1. solo el administrador elimina usuarios');
select pg_temp.ok(pg_temp.err(:'admin', format($$select admin_delete_staff(%L)$$, :'admin')) like '%cannot_delete_self%', 'U2. nadie se elimina a sí mismo');
select pg_temp.ok(pg_temp.err(:'admin', $$select admin_delete_staff(gen_random_uuid())$$) like '%not_found%', 'U3. usuario inexistente');
select pg_temp.q(:'admin', $$select admin_delete_staff('00000000-0000-0000-0000-0000000000e1')$$);
select pg_temp.ok((select count(*) from staff where user_id = '00000000-0000-0000-0000-0000000000e1') = 0, 'U4. el usuario ya no está en el equipo');
select pg_temp.ok((select advisor_id from bookings where id = '13131313-0000-0000-0000-000000000013') is null, 'U5. sus reservas quedan sin asesor (no se bloquea la eliminación)');
select pg_temp.ok((select count(*) from audit_log where table_name = 'staff' and action = 'delete') >= 1, 'U6. la eliminación queda en la auditoría');

-- ---------- Ventas manuales (WhatsApp / llamada) ----------
select pg_temp.ok((select count(*) from sale_products) = 1 and (select count(*) from sale_products where name = 'Parasail' and experience_id = 'parasail' and not active and price_cop = 0) = 1,
  'M0. el catálogo se siembra solo con Parasail, inactivo y sin precio (la tarifa está pendiente: no se inventa)');
select id as prod_cab from sale_products where name = 'Parasail' \gset
select pg_temp.ok(pg_temp.err(:'asesor', format($$select create_manual_sale('whatsapp', 'Ana', 'Pérez', '3001234567', %L, null, current_date + 5, null, null, null, 1, 130000, 0, 0, null)$$, :'prod_cab')) like '%product_not_found%', 'M0b. mientras esté inactivo no se vende desde el catálogo');
-- El administrador pone la tarifa (dato de prueba) y lo activa.
select pg_temp.q(:'admin', format($$select admin_save_product(%L, 'Parasail', 130000, 60, '{09:00,17:00}', 'parasail', true)::text$$, :'prod_cab'));
select pg_temp.q(:'asesor', format($$select create_manual_sale('whatsapp', 'Ana', 'Pérez', '+57 300 123 4567', %L, null, current_date + 5, '17:00', null, 'Hotel Decameron', 3, 390000, 0, 100000, 'nequi')$$, :'prod_cab')) as ms1 \gset
select pg_temp.ok((select source from bookings where id = :'ms1') = 'manual' and (select booking_status from bookings where id = :'ms1') = 'confirmed', 'M1. la venta manual queda confirmada y marcada como manual');
select pg_temp.ok((select count(*) from payments where booking_id = :'ms1' and kind = 'online') = 0, 'M2. no crea cobro en línea (Bold) falso');
select pg_temp.ok((select status from payments where booking_id = :'ms1' and kind = 'manual') = 'pending_verification', 'M3. el abono del asesor queda por verificar');
select pg_temp.ok((select holder_name || '|' || holder_phone || '|' || plan_name || '|' || sale_channel || '|' || start_time || '|' || lodging from bookings where id = :'ms1') = 'Ana Pérez|+573001234567|Parasail|whatsapp|17:00|Hotel Decameron', 'M4. guarda nombre, número, producto, canal, horario y hotel de recogida');
select pg_temp.ok((select experience_id from bookings where id = :'ms1') = 'parasail' and (select advisor_id from bookings where id = :'ms1') = :'asesor'::uuid and (select product_id from bookings where id = :'ms1') = :'prod_cab'::uuid, 'M5. el producto del catálogo se reconoce; queda a nombre del asesor');
select pg_temp.ok(pg_temp.q(:'asesor', format($$select payable_cop::text || '|' || paid_cop::text from ops_bookings where id = %L$$, :'ms1')) = '390000|0', 'M6. con el abono sin verificar, no cuenta como abonado (nada de recaudo falso)');
select pg_temp.q(:'admin', format($$select verify_payment((select id from payments where booking_id = %L and kind = 'manual'), true, 'Visto en Nequi')$$, :'ms1'));
select pg_temp.ok((select net_paid_cop from admin_bookings where id = :'ms1') = 100000 and (select balance_due_cop from admin_bookings where id = :'ms1') = 290000, 'M7. verificado: abonado 100.000 y saldo 290.000');
select pg_temp.q(:'admin', $$select create_manual_sale('call', 'Luis', 'Gómez', '3115550000', null, 'Tour Cabo de la Vela', current_date + 10, null, current_date - 3, null, 2, 1500000, 0, 500000, 'transferencia')$$) as ms2 \gset
select pg_temp.ok((select status from payments where booking_id = :'ms2' and kind = 'manual') = 'approved', 'M8. el abono del administrador se aprueba de una vez');
select pg_temp.ok((select experience_id || '|' || plan_name from bookings where id = :'ms2') = 'otro|Tour Cabo de la Vela', 'M9. un plan escrito fuera del catálogo cuenta como otro');
select pg_temp.ok((select (created_at at time zone 'America/Bogota')::date from bookings where id = :'ms2') = current_date - 3, 'M10. la fecha de la venta pasada se guarda como fecha de creación');
select pg_temp.ok((select created_at from bookings where id = :'ms1') > now() - interval '1 minute', 'M10b. sin fecha de venta se usa ahora');
select pg_temp.ok(pg_temp.err(:'asesor', $$select create_manual_sale('whatsapp', 'Ana', 'P', '3001234567', null, 'X Tour', current_date, null, current_date + 2, null, 1, 100000, 0, 0, null)$$) like '%future_date%', 'M10c. la fecha de la venta no puede ser futura');
select pg_temp.ok(pg_temp.err(:'asesor', $$select create_manual_sale('whatsapp', 'Ana', 'P', '3001234567', null, 'X Tour', current_date, '25:99', null, null, 1, 100000, 0, 0, null)$$) like '%invalid_time%', 'M10d. horario inválido');
select pg_temp.ok(pg_temp.err(:'asesor', $$select create_manual_sale('whatsapp', 'Ana', 'P', '3001234567', null, 'X Tour', current_date, null, null, null, 1, 100000, 0, 200000, 'efectivo')$$) like '%amount_exceeds_balance%', 'M11. el abono no supera el valor');
select pg_temp.ok(pg_temp.err(:'asesor', $$select create_manual_sale('whatsapp', 'Ana', 'P', '12', null, 'X Tour', current_date, null, null, null, 1, 100000, 0, 0, null)$$) like '%invalid_phone%', 'M12. número inválido');
select pg_temp.ok(pg_temp.err(:'asesor', $$select create_manual_sale('whatsapp', 'Ana', 'P', '3001234567', gen_random_uuid(), null, current_date, null, null, null, 1, 100000, 0, 0, null)$$) like '%product_not_found%', 'M13. producto inexistente');
select pg_temp.ok(pg_temp.err(:'prov1', $$select create_manual_sale('call', 'Ana', 'P', '3001234567', null, 'X Tour', current_date, null, null, null, 1, 100000, 0, 0, null)$$) like '%forbidden%', 'M14. el proveedor no registra ventas');
select pg_temp.ok((select count(*) from audit_log where table_name = 'bookings' and record_id = :'ms1' and action = 'insert') = 1, 'M16. la venta queda en la auditoría');
select pg_temp.ok(pg_temp.q(:'asesor', $$select sale_plan_names()->'hotels'->>0$$) = 'Hotel Decameron', 'M18. el formulario sugiere los hoteles de recogida usados');
select pg_temp.ok((select start_time from admin_bookings where id = :'ms1') = '17:00', 'M19. el panel ve el horario');
select pg_temp.ok(pg_temp.q(:'asesor', format($$select (select x->>'start_time' from json_array_elements(ops_summary()->'upcoming') x where x->>'id' = %L)$$, :'ms1')) = '17:00', 'M20. el resumen del asesor entrega la hora escrita de la venta manual (la línea de tiempo del día la ordena por hora)');
select pg_temp.ok(pg_temp.q(:'asesor', format($$select (select x->>'start_time' from json_array_elements(ops_summary()->'to_collect') x where x->>'id' = %L)$$, :'ms1')) = '17:00', 'M21. y también en «por cobrar»');

-- Descuento en ventas manuales y precio fijo en la web
select pg_temp.q(:'asesor', $$select create_manual_sale('whatsapp', 'Eva', 'Ríos', '3109998877', null, 'Tour Islas del Rosario', current_date + 6, null, null, null, 2, 420000, 40000, 100000, 'efectivo')$$) as ms4 \gset
select pg_temp.ok((select discount_cop::text || '|' || payable_cop::text from admin_bookings where id = :'ms4') = '40000|380000', 'D1. el descuento de la venta manual se guarda y baja el valor a pagar');
select pg_temp.ok(pg_temp.err(:'asesor', $$select create_manual_sale('whatsapp', 'Eva', 'R', '3109998877', null, 'X Tour', current_date, null, null, null, 1, 100000, 100000, 0, null)$$) like '%invalid_discount%', 'D2. el descuento no puede igualar o superar el valor');
select pg_temp.ok(pg_temp.err(:'asesor', $$select create_manual_sale('whatsapp', 'Eva', 'R', '3109998877', null, 'X Tour', current_date, null, null, null, 1, 100000, 20000, 90000, 'efectivo')$$) like '%amount_exceeds_balance%', 'D3. el abono no supera el valor menos el descuento');
select pg_temp.ok(pg_temp.err(:'admin', $$select admin_update_booking('bbbbbbbb-0000-0000-0000-00000000000b', '{"discount_cop":1000}', 'rebaja')$$) like '%web_price_locked%', 'D4. el precio de una compra de la web es fijo (descuento)');
select pg_temp.ok(pg_temp.err(:'admin', $$select admin_update_booking('bbbbbbbb-0000-0000-0000-00000000000b', '{"total_cop":1000}', 'rebaja')$$) like '%web_price_locked%', 'D5. el precio de una compra de la web es fijo (total)');
select pg_temp.q(:'admin', format($$select admin_update_booking(%L, '{"discount_cop":10000}', 'descuento acordado por WhatsApp')$$, :'ms4'));
select pg_temp.ok((select discount_cop from bookings where id = :'ms4') = 10000, 'D6. el precio de una venta manual sí se puede editar');
select pg_temp.q(:'admin', $$select admin_update_booking('bbbbbbbb-0000-0000-0000-00000000000b', '{"notes":"ok"}', 'nota')$$);
select pg_temp.ok((select notes from bookings where id = 'bbbbbbbb-0000-0000-0000-00000000000b') = 'ok', 'D7. lo demás de una reserva web sí se puede editar');

-- Catálogo de productos
select pg_temp.ok(pg_temp.err(:'asesor', $$select admin_save_product(null, 'Nuevo', 100000, 60, '{09:00}', null, true)$$) like '%forbidden%', 'PR1. el asesor no administra productos');
select pg_temp.q(:'admin', $$select admin_save_product(null, 'Tour Cabo de la Vela', 350000, 480, '{06:00,05:00,06:00}', null, true)$$) as prod_new \gset
select pg_temp.ok((select times::text from sale_products where id = :'prod_new') = '{05:00,06:00}', 'PR2. el administrador crea un producto; los horarios quedan ordenados y sin repetir');
select pg_temp.ok(pg_temp.err(:'admin', $$select admin_save_product(null, 'tour cabo de la vela', 1, null, '{}', null, true)$$) like '%product_exists%', 'PR3. no se repite el nombre');
select pg_temp.ok(pg_temp.err(:'admin', $$select admin_save_product(null, 'Otro', 1, null, '{9:00}', null, true)$$) like '%invalid_time%', 'PR4. horario inválido en el producto');
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*) from sale_products$$)::int = 2, 'PR5. el asesor lee el catálogo');
select pg_temp.ok(pg_temp.q(:'prov1', $$select count(*) from sale_products$$)::int = 0, 'PR6. el proveedor no ve el catálogo');
select pg_temp.ok(pg_temp.err(:'asesor', $$update sale_products set price_cop = 1$$) like '%permission denied%', 'PR7. el asesor no edita precios directamente');
select pg_temp.q(:'admin', format($$select admin_save_product(%L, 'Tour Cabo de la Vela', 350000, 480, '{05:00}', null, false)$$, :'prod_new'));
select pg_temp.ok(pg_temp.err(:'asesor', format($$select create_manual_sale('call', 'Ana', 'P', '3001234567', %L, null, current_date, null, null, null, 1, 100000, 0, 0, null)$$, :'prod_new')) like '%product_not_found%', 'PR8. un producto inactivo no se puede vender');

-- ---------- ¿Quién recibió el pago? y cruce con el proveedor ----------
select pg_temp.ok((select count(*) from payments where kind = 'online' and received_by <> 'us') = 0, 'Q1. los pagos en línea siempre los recibe la empresa');
select pg_temp.ok(pg_temp.err_su($$update payments set received_by = 'provider' where kind = 'online'$$) like '%payments_online_received_by_us%', 'Q1b. la base no deja marcar un pago en línea como recibido por el proveedor');
select id as prod_cab2 from sale_products where name = 'Parasail' \gset
select pg_temp.q(:'admin', format($$select create_manual_sale('whatsapp', 'Rosa', 'Mejía', '3125550000', %L, null, current_date - 1, '05:30', null, null, 2, 260000, 0, 52000, 'transferencia')$$, :'prod_cab2')) as qs \gset
select pg_temp.ok((select received_by from payments where booking_id = :'qs' and kind = 'manual') = 'us', 'Q2. el abono de una venta manual es nuestro por defecto');
select pg_temp.ok(pg_temp.err(:'admin', format($$select report_manual_payment(%L, 100000, 'efectivo', now(), null, null, 'provider')$$, :'qs')) like '%provider_required%', 'Q3. sin proveedor asignado no se puede marcar «recibió el proveedor»');
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values ('11111111-1111-1111-1111-111111111111', 'parasail', 'fixed_per_pax', 30000, current_date - 60);
select pg_temp.q(:'admin', format($$select admin_update_booking(%L, '{"provider_id":"11111111-1111-1111-1111-111111111111"}', 'proveedor del parasail')$$, :'qs'));
select pg_temp.ok((select commission_cop from bookings where id = :'qs') = 60000, 'Q3b. con proveedor se calcula su valor neto ($30.000 por pasajero en este caso de prueba)');
select pg_temp.ok(pg_temp.err(:'admin', format($$select report_manual_payment(%L, 100000, 'efectivo', now(), null, null, 'otro')$$, :'qs')) like '%invalid_received_by%', 'Q4. valor inválido de quién recibió');
select pg_temp.q(:'admin', format($$select report_manual_payment(%L, 100000, 'efectivo', now(), 'recibo 9', null, 'provider')$$, :'qs')) as qp \gset
select pg_temp.ok((select received_by from payments where id = :'qp') = 'provider', 'Q5. el pago queda marcado como recibido por el proveedor');
select pg_temp.ok((select provider_collected_cop from admin_bookings where id = :'qs') = 0, 'Q5b. sin verificar no cuenta como cobrado por el proveedor');
select pg_temp.q(:'admin', format($$select verify_payment(%L, true, 'Confirmado con el proveedor')$$, :'qp'));
select pg_temp.ok((select us_collected_cop::text || '|' || provider_collected_cop::text from admin_bookings where id = :'qs') = '52000|100000', 'Q6. el panel separa lo cobrado por nosotros y por el proveedor');
select pg_temp.ok((select net_paid_cop from admin_bookings where id = :'qs') = 152000, 'Q6b. el saldo del cliente suma ambos cobros');
select pg_temp.ok((select provider_net_cop from admin_bookings where id = :'qs') = (select commission_cop - 100000 from bookings where id = :'qs'), 'Q7. saldo con el proveedor = su valor neto − lo que cobró');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select set_payment_received_by(%L, 'us', 'corrección')$$, :'qp')) like '%forbidden%', 'Q8. solo el administrador corrige quién recibió');
select pg_temp.ok(pg_temp.err(:'admin', format($$select set_payment_received_by((select id from payments where booking_id = %L and kind = 'manual' order by created_at limit 1), 'provider', 'x')$$, :'qs')) like '%reason_required%', 'Q8b. la corrección exige motivo');
select pg_temp.q(:'admin', format($$select create_settlement('11111111-1111-1111-1111-111111111111', current_date - 1, current_date - 1)$$)) as qsid \gset
-- El cliente pagó $52.000 a Parasail Cartagena y $100.000 al proveedor; los $108.000 que faltan se dan por cobrados por el proveedor (la actividad ya pasó).
select pg_temp.ok((select collected_cop from provider_settlements where id = :'qsid') = 100000 + 108000, 'Q9. la liquidación descuenta lo que el proveedor ya cobró y el saldo del cliente (lo cobra él)');
select pg_temp.ok((select net_cop from provider_settlements where id = :'qsid') = (select commission_total_cop - 208000 from provider_settlements where id = :'qsid'), 'Q9b. neto = comisión + ajustes − cobrado por el proveedor − saldo del cliente');
select pg_temp.ok((select net_cop from provider_settlements where id = :'qsid') < 0, 'Q9c. si el proveedor cobró más de lo que se le debe, el neto es negativo (nos debe)');
select pg_temp.ok(pg_temp.err(:'admin', format($$select set_payment_received_by(%L, 'us', 'ya estaba en liquidación')$$, :'qp')) like '%commission_locked%', 'Q10. con la reserva en liquidación ya no se cambia quién recibió');
select pg_temp.q(:'admin', format($$select pay_settlement(%L, 'transferencia', 'REF-NEG')$$, :'qsid'));
select pg_temp.ok((select status from provider_settlements where id = :'qsid') = 'paid', 'Q11. una liquidación con neto negativo se puede cerrar (el proveedor nos transfiere la diferencia)');
select pg_temp.ok((select (x->>'provider_collected_cop')::int is not null and x->>'net_owed_now_cop' is not null from json_array_elements(pg_temp.q(:'admin', $$select provider_summary(current_date - 60, current_date + 30)::text$$)::json) x where x->>'name' = 'Marine del Sur'), 'Q12. el resumen por proveedor trae lo cobrado por él y el saldo para cruzar');
select pg_temp.ok(((pg_temp.q(:'admin', $$select month_report(current_date)->'totals'->>'cash_in_provider_cop'$$))::numeric) >= 100000, 'Q13. el cierre del mes separa el recaudo del proveedor');
select pg_temp.ok(((pg_temp.q(:'admin', $$select month_report(current_date)->'totals'->>'cash_in_us_cop'$$))::numeric) > 0, 'Q13b. y el recaudo de la empresa');

-- ---------- Rol anónimo (la llave pública sola no abre nada) ----------
create or replace function pg_temp.err_anon(sql text) returns text language plpgsql as
$$ declare m text; begin set local role anon; begin execute sql; exception when others then m := sqlerrm; end; reset role; return m; end $$;
select pg_temp.ok(pg_temp.err_anon('select count(*) from bookings') like '%permission denied%', '14i. anon no lee reservas');
select pg_temp.ok(pg_temp.err_anon('select count(*) from payments') like '%permission denied%', '14j. anon no lee pagos');
select pg_temp.ok(pg_temp.err_anon('select count(*) from admin_bookings') like '%permission denied%', '14k. anon no lee la vista del administrador');
select pg_temp.ok(pg_temp.err_anon('select count(*) from ops_bookings') like '%permission denied%', '14l. anon no lee la vista operativa');
select pg_temp.ok(pg_temp.err_anon('select count(*) from reservas') like '%permission denied%', '14m. anon no lee la vista reservas existente');
select pg_temp.ok(pg_temp.err_anon($$select admin_dashboard(current_date, current_date)$$) like '%permission denied%', '14n. anon no ejecuta el dashboard');
select pg_temp.ok(pg_temp.err_anon($$select set_attendance(gen_random_uuid(), 'attended')$$) like '%permission denied%', '14o. anon no marca asistencia');
select pg_temp.ok(pg_temp.err_anon($$select app_me()$$) like '%permission denied%', '14p. anon no consulta perfiles');
select pg_temp.ok(pg_temp.err_anon($$select count(*) from ops_payments$$) like '%permission denied%', 'S9. anon no ve abonos');


-- ---------- El asesor es vendedor: solo ve y atiende SUS ventas (ni las del administrador ni las de otro asesor) ----------
select pg_temp.ok((select advisor_id from bookings where id = :'ms2') = :'admin'::uuid, 'V1. la venta manual del administrador queda a su nombre');
select pg_temp.ok(pg_temp.q(:'asesor', format($$select count(*) from ops_bookings where id = %L$$, :'ms2'))::int = 0, 'V2. el asesor NO ve la venta que subió el administrador');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select set_attendance(%L, 'attended')$$, :'ms2')) like '%forbidden%', 'V3. ni puede actuar sobre ella');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select report_manual_payment(%L, 1000, 'efectivo')$$, :'ms2')) like '%forbidden%', 'V4. ni registrarle abonos');
select pg_temp.ok(pg_temp.q(:'asesor', format($$select count(*) from ops_payments where booking_id = %L$$, :'ms2'))::int = 0, 'V5. ni ve sus abonos');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000ad', 'asesor3@x.co');
insert into staff (user_id, role, full_name) values ('00000000-0000-0000-0000-0000000000ad', 'advisor', 'Asesor Tres');
select pg_temp.q('00000000-0000-0000-0000-0000000000ad', $$select create_manual_sale('whatsapp', 'Eva', 'Ruiz', '3105550000', null, 'Parasail', current_date + 6, '17:00', null, null, 2, 260000, 0, 0, 'efectivo')$$) as ms3 \gset
select pg_temp.ok(pg_temp.q(:'asesor', format($$select count(*) from ops_bookings where id = %L$$, :'ms3'))::int = 0, 'V6. un asesor no ve las ventas de otro asesor');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select set_attendance(%L, 'attended')$$, :'ms3')) like '%forbidden%', 'V7. ni actúa sobre ellas');
select pg_temp.ok(pg_temp.q('00000000-0000-0000-0000-0000000000ad', format($$select count(*) from ops_bookings where id = %L$$, :'ms3'))::int = 1, 'V7b. quien la vendió sí la ve');
select pg_temp.ok(pg_temp.q(:'admin', format($$select count(*) from ops_bookings where id in (%L, %L)$$, :'ms2', :'ms3'))::int = 2, 'V8. el administrador sigue viendo todo');
select pg_temp.ok(pg_temp.q(:'prov1', format($$select count(*) from ops_bookings where id in (%L, %L)$$, :'ms2', :'ms3'))::int = 2, 'V9. el proveedor (la operación) ve las ventas de todos');
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('cdcdcdcd-0000-0000-0000-0000000000cd', 'parasail', current_date + 8, 'morning', 'h1', 2, 0, 260000, 52000, 'Carla', 'c@x.co', '+573003', 'Hotel Luna', 'pending_payment');
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*) from ops_bookings where id = 'cdcdcdcd-0000-0000-0000-0000000000cd'$$)::int = 0
  and pg_temp.q(:'admin', $$select count(*) from admin_bookings where id = 'cdcdcdcd-0000-0000-0000-0000000000cd'$$)::int = 1, 'V10. una reserva sin pago confirmado sigue sin verse para el asesor (el administrador sí la ve), como antes');
select pg_temp.q(:'admin', format($$select admin_cancel_booking(%L, 'prueba de visibilidad')$$, :'ms3'));
select pg_temp.ok(pg_temp.q(:'asesor', format($$select count(*) from ops_bookings where id = %L$$, :'ms3'))::int = 0, 'V11. una reserva cancelada deja de verse para el asesor (como antes)');

-- ---------- El Resumen carga rápido: la gráfica diaria y las alertas dan los mismos números que el resto del tablero ----------
select pg_temp.ok(pg_temp.q(:'admin', $$select jsonb_array_length(admin_dashboard(current_date - 6, current_date, 'created')->'series')$$)::int = 7, 'W1. la gráfica diaria trae un punto por cada día del rango (también los días sin ventas)');
select pg_temp.ok(
  pg_temp.q(:'admin', $$select (select coalesce(sum((e->>'sales_cop')::bigint), 0) from jsonb_array_elements(admin_dashboard(current_date - 30, current_date, 'created')->'series') e)$$)
  = pg_temp.q(:'admin', $$select admin_dashboard(current_date - 30, current_date, 'created')->'commercial'->>'net_sales_cop'$$)
  and pg_temp.q(:'admin', $$select admin_dashboard(current_date - 30, current_date, 'created')->'commercial'->>'net_sales_cop'$$)::bigint > 0,
  'W2. la suma de las ventas por día de la gráfica es igual a las ventas netas del periodo');
select pg_temp.ok(
  pg_temp.q(:'admin', $$select (select coalesce(sum((e->>'received_cop')::bigint), 0) from jsonb_array_elements(admin_dashboard(current_date - 30, current_date, 'created')->'series') e)$$)::bigint
  = pg_temp.q(:'admin', $$select (admin_dashboard(current_date - 30, current_date, 'created')->'financial'->>'received_in_range_cop')::bigint - (admin_dashboard(current_date - 30, current_date, 'created')->'financial'->>'refunds_in_range_cop')::bigint$$)::bigint,
  'W3. el dinero recibido por día suma lo recibido del periodo (los reembolsos restan)');
select pg_temp.ok(
  pg_temp.q(:'admin', $$select admin_dashboard(current_date - 30, current_date, 'created')->'commercial'->>'bookings_new'$$)::int
  = (select count(*) from bookings where bogota_date(created_at) between current_date - 30 and current_date),
  'W4. «reservas nuevas» del Resumen cuenta las reservas creadas en el periodo');
select pg_temp.ok(
  pg_temp.q(:'admin', $$select admin_dashboard(current_date - 30, current_date, 'created')->'alerts'->>'pending_payment_links'$$)::int
  = (select count(*) from bookings where booking_status = 'pending_confirmation' and status = 'pending_payment')
  and (select count(*) from bookings where booking_status = 'pending_confirmation' and status = 'pending_payment') > 0,
  'W5. la alerta de links de pago pendientes cuenta las reservas sin pagar');
select pg_temp.ok(
  pg_temp.q(:'admin', $$select admin_dashboard(current_date - 30, current_date, 'created')->'alerts'->>'confirmed_without_provider'$$)::int
  = (select count(*) from admin_bookings where is_sale and date >= current_date and provider_id is null),
  'W6. la alerta de reservas sin proveedor da lo mismo que contarlas en la vista del administrador');


\echo '=== TODAS LAS PRUEBAS DE BASE DE DATOS PASARON ==='
