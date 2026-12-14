-- Pruebas de escenarios: pasarelas de pago (Bold y Wompi), migración 20270225000000_payment_gateways.sql. Ejecutar con supabase/tests/run.sh.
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

\set adm 'c8000000-0000-0000-0000-000000000001'
\set laura 'c8000000-0000-0000-0000-000000000002'
\set b1 'c8100000-0000-0000-0000-000000000001'
\set w1 'c8100000-0000-0000-0000-000000000002'
\set w2 'c8100000-0000-0000-0000-000000000003'
insert into auth.users (id, email) values (:'adm', 'pg-admin@x.co'), (:'laura', 'pg-laura@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Jefe PG'), (:'laura', 'advisor', 'Laura PG');

-- ---------- Ajustes ----------
select pg_temp.ok((select active_provider from payment_gateway_settings) = 'bold', 'A1. por defecto cobra Bold (nada cambia al aplicar la migración)');
select pg_temp.ok(pg_temp.err(:'laura', $$select admin_set_payment_gateway('wompi', null, 'probar')$$) like '%forbidden%', 'A2. solo el administrador cambia la pasarela');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_set_payment_gateway('paypal', null, 'probar')$$) like '%invalid_provider%', 'A3. solo Bold o Wompi');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_set_payment_gateway('wompi', null, '')$$) like '%reason_required%', 'A4. pide motivo');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_set_payment_gateway('wompi', '{"wompi_fee_pct": 50}', 'tarifa')$$) like '%invalid_data%', 'A5. una comisión absurda se rechaza');
select pg_temp.q(:'adm', $$select admin_set_payment_gateway('wompi', '{"bold_fee_pct": 2.99, "bold_fee_fixed_cop": 900, "wompi_fee_pct": 2.65, "wompi_fee_fixed_cop": 700, "fee_vat": true}', 'Probar Wompi dos semanas')::text$$) as _ \gset
select pg_temp.ok((select active_provider = 'wompi' and wompi_fee_pct = 2.65 and bold_fee_fixed_cop = 900 and updated_by = :'adm' from payment_gateway_settings), 'A6. el administrador pasa a Wompi y guarda las tarifas');
select pg_temp.ok(exists (select 1 from audit_log where table_name = 'payment_gateway_settings' and reason = 'Probar Wompi dos semanas'), 'A7. el cambio queda en Auditoría con su motivo');
select pg_temp.q(:'adm', $$select admin_set_payment_gateway('wompi', '{"wompi_fee_fixed_cop": 800}', 'nueva tarifa')::text$$) as _ \gset
select pg_temp.ok((select wompi_fee_fixed_cop = 800 and wompi_fee_pct = 2.65 from payment_gateway_settings), 'A8. lo que no se envía se conserva');
select pg_temp.ok(pg_temp.q(:'laura', $$select count(*)::text from payment_gateway_settings$$) = '0', 'A9. el asesor no ve los ajustes');

-- ---------- El libro de pagos dice la pasarela real ----------
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values (:'b1', 'cabalgata', current_date + 3, 'morning', 'h1', 2, 0, 260000, 52000, 'Ana Bold', 'a@x.co', '+573001110001', 'Hotel', 'pending_payment');
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status, pay_provider)
values (:'w1', 'cabalgata', current_date + 3, 'morning', 'h1', 2, 0, 260000, 52000, 'Wilson Wompi', 'w@x.co', '+573001110002', 'Hotel', 'pending_payment', 'wompi');
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status, pay_provider)
values (:'w2', 'cabalgata', current_date + 3, 'morning', 'h1', 1, 0, 130000, 26000, 'Wendy Wompi', 'w2@x.co', '+573001110003', 'Hotel', 'pending_payment', 'wompi');
select pg_temp.ok((select method from payments where booking_id = :'b1' and kind = 'online') = 'bold', 'L1. una reserva de Bold sigue registrando «bold»');
select pg_temp.ok((select method from payments where booking_id = :'w1' and kind = 'online') = 'wompi', 'L2. la de Wompi nace como «wompi» en el libro');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'wompi:tx-1' where id = :'w1';
select pg_temp.ok((select method || '|' || status || '|' || verification_result || '|' || provider_txn_id from payments where booking_id = :'w1' and kind = 'online') = 'wompi|approved|webhook_wompi_firmado|wompi:tx-1', 'L3. al pagarse queda aprobada, firmada por Wompi');
update bookings set status = 'payment_failed', bold_payment_id = 'wompi:tx-9' where id = :'w2';
select pg_temp.ok((select method || '|' || status || '|' || error from payments where booking_id = :'w2' and kind = 'online') = 'wompi|rejected|Pago rechazado por Wompi', 'L4. un rechazo dice Wompi, no Bold');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'BOLD-1' where id = :'b1';
select pg_temp.ok((select method || '|' || verification_result from payments where booking_id = :'b1' and kind = 'online') = 'bold|webhook_bold_firmado', 'L5. Bold no cambia');
-- Un pago de cotización llega con la transacción «wompi:…» aunque la función de la base escriba 'bold'.
insert into payments (booking_id, kind, status, amount_cop, method, provider_txn_id, occurred_at, verification_result, source, source_key, note)
values (:'b1', 'manual', 'pending_verification', 10000, 'bold', 'wompi:tx-77', now(), 'pago_despues_de_vender', 'webhook', 'cot:wompi:tx-77:1', 'Pago en línea (Bold) de la cotización');
select pg_temp.ok((select method || '|' || note from payments where source_key = 'cot:wompi:tx-77:1') = 'wompi|Pago en línea (Wompi) de la cotización', 'L6. el pago de una cotización por Wompi queda como Wompi');
-- Lo que registra una persona no se toca.
insert into payments (booking_id, kind, status, amount_cop, method, occurred_at, source) values (:'w1', 'manual', 'pending_verification', 5000, 'bold', now(), 'staff');
select pg_temp.ok((select method from payments where booking_id = :'w1' and source = 'staff') = 'bold', 'L7. un pago registrado por el equipo conserva su medio');

-- ---------- Comparativo ----------
select pg_temp.ok(pg_temp.err(:'laura', $$select online_gateway_summary(current_date, current_date)$$) like '%forbidden%', 'R1. solo el administrador');
select pg_temp.ok(pg_temp.err(:'adm', $$select online_gateway_summary(current_date, current_date - 1)$$) like '%invalid_date%', 'R2. periodo válido');
select pg_temp.q(:'adm', $$select online_gateway_summary(current_date - 1, current_date + 1)::text$$) as r \gset
select pg_temp.ok((select (p->>'attempts')::int = 2 and (p->>'approved_n')::int = 1 and (p->>'rejected_n')::int = 1 and (p->>'approved_cop')::int = 52000
                  from jsonb_array_elements(:'r'::jsonb -> 'providers') p where p->>'provider' = 'wompi'), 'R3. Wompi: 2 intentos, 1 aprobada por 52.000, 1 rechazada');
-- Comisión Wompi: (52.000 × 2,65 % + 800) × 1,19 = (1.378 + 800) × 1,19 = 2.591,82 → 2.592.
select pg_temp.ok((select (p->>'fee_cop')::int = 2592 from jsonb_array_elements(:'r'::jsonb -> 'providers') p where p->>'provider' = 'wompi'), 'R4. la comisión estimada usa porcentaje + fijo + IVA');
select pg_temp.ok((select (p->>'attempts')::int = 1 and (p->>'approved_n')::int = 1 and (p->>'approved_cop')::int = 52000 and (p->>'review_n')::int = 1
                  from jsonb_array_elements(:'r'::jsonb -> 'providers') p where p->>'provider' = 'bold'), 'R5. Bold: su intento aprobado y el pago «Bold» que registró el equipo por verificar (el de la cotización por Wompi no cuenta en Bold)');
