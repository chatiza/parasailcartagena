-- Pruebas de «Corregir pago» (20270305000000, correct_payment): el medio (se registró en efectivo y fue por transferencia), el valor
-- (p. ej. $128.000 que no era) y la referencia.
-- Contra Postgres real.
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

\set adm 'c9700000-0000-0000-0000-000000000001'
\set ana 'c9700000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'pm-admin@x.co'), (:'ana', 'pm-ana@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Jefe PM'), (:'ana', 'advisor', 'Ana PM');
-- Marine Parasail: el proveedor que siembra la base.
select id as disc from providers where name = 'Marine Parasail' \gset
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values (:'disc', 'parasail', 'fixed_per_pax', 200000, current_date - 90);
select pg_temp.q(:'adm', format($$select set_experience_provider('parasail', %L)::text$$, :'disc')) as _ \gset

-- A: abonó $200.000 «en efectivo» (en realidad fue por transferencia). B: un pago por verificar en efectivo. C: un pago rechazado.
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Laura', 'Ana', '3006000001', null, 'Parasail', current_date - 3, null, current_date - 10, null, 2, 560000, 0, 200000, 'efectivo', null, 'us')::text$$) as a \gset
select id as pa from payments where booking_id = :'a' \gset
select pg_temp.ok((select status || '|' || method from payments where id = :'pa') = 'approved|efectivo', 'S1. el abono quedó aprobado y en efectivo');
-- Antes de cualquier correct_payment: en esta sesión la marca nunca se puso (current_setting da null) y aun así se bloquea.
do $$
declare m text;
begin
  perform pg_temp.ok(current_setting('app.allow_payment_correction', true) is null, 'G0a. (la marca nunca se puso en esta sesión)');
  begin update payments set amount_cop = 1 where booking_id = (select id from bookings where holder_name = 'Laura Ana');
  exception when others then m := sqlerrm; end;
  perform pg_temp.ok(m like '%payment_approved_immutable%', 'G0b. sin la marca, ni el dueño de la base cambia el valor de un pago aprobado');
end $$;

-- ---------- Cambiar el medio ----------
select pg_temp.ok(pg_temp.err(:'ana', format($$select correct_payment(%L, 'transferencia')$$, :'pa')) like '%forbidden%', 'M1. solo el administrador cambia el medio');
select pg_temp.ok(pg_temp.err(:'adm', format($$select correct_payment(%L, 'bold')$$, :'pa')) like '%invalid_method%', 'M2. Bold o Wompi no se eligen a mano');
select pg_temp.q(:'adm', format($$select correct_payment(%L, 'transferencia', null, 'TR-55')::text$$, :'pa')) as _ \gset
select pg_temp.ok((select status || '|' || method || '|' || reference || '|' || amount_cop || '|' || received_by from payments where id = :'pa') = 'approved|transferencia|TR-55|200000|us',
  'M3. efectivo → transferencia con su referencia: sigue aprobado, mismo valor y quién lo recibió');
select pg_temp.ok((select reason from audit_log where table_name = 'payments' and record_id = :'pa' and action = 'update' order by at desc limit 1) = 'Medio de pago: Efectivo → Transferencia',
  'M4. queda en Auditoría con el cambio');
select pg_temp.q(:'adm', format($$select correct_payment(%L, 'nequi', null, null, 'Fue por Nequi, lo confirmó Sara')::text$$, :'pa')) as _ \gset
select pg_temp.ok((select method || '|' || reference from payments where id = :'pa') = 'nequi|TR-55', 'M5. sin referencia nueva, la referencia se queda');
select pg_temp.ok((select reason from audit_log where table_name = 'payments' and record_id = :'pa' and action = 'update' order by at desc limit 1) = 'Fue por Nequi, lo confirmó Sara',
  'M6. con motivo escrito, ese es el que queda');
select count(*) as audit_n from audit_log where table_name = 'payments' and record_id = :'pa' \gset
select pg_temp.q(:'adm', format($$select correct_payment(%L, 'nequi', null, 'TR-55')::text$$, :'pa')) as _ \gset
select pg_temp.ok((select count(*) from audit_log where table_name = 'payments' and record_id = :'pa') = :audit_n, 'M7. si no cambia nada, no se toca el pago');

-- ---------- Un pago aprobado sigue sin editarse por fuera ----------
do $$
declare m text;
begin
  begin update payments set method = 'efectivo' where booking_id = (select id from bookings where holder_name = 'Laura Ana');
  exception when others then m := sqlerrm; end;
  perform pg_temp.ok(m like '%payment_approved_immutable%', 'G1. un UPDATE directo del medio de un pago aprobado sigue bloqueado');
  m := null;
  perform set_config('app.allow_payment_correction', 'on', true);
  begin update payments set status = 'rejected' where booking_id = (select id from bookings where holder_name = 'Laura Ana');
  exception when others then m := sqlerrm; end;
  perform set_config('app.allow_payment_correction', '', true);
  perform pg_temp.ok(m like '%payment_approved_immutable%', 'G2. la marca sola no abre el estado del pago');
end $$;
select set_config('app.allow_payment_correction', 'on', false) as _ \gset
select pg_temp.ok(pg_temp.err(:'adm', format($$update payments set method = 'efectivo' where id = %L$$, :'pa')) is not null,
  'G3. desde la API (rol authenticated) la marca no sirve');
select set_config('app.allow_payment_correction', '', false) as _ \gset
select pg_temp.ok((select method from payments where id = :'pa') = 'nequi', 'G4. el pago quedó como estaba');

-- ---------- Otros pagos ----------
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Bruno', 'Be', '3006000002', null, 'Parasail', current_date - 2, null, current_date - 10, null, 2, 560000, 0, 0, null, null, 'us')::text$$) as b \gset
insert into payments (booking_id, kind, status, amount_cop, method, occurred_at, source, received_by, reported_by)
  values (:'b', 'manual', 'pending_verification', 100000, 'efectivo', now(), 'staff', 'us', :'ana') returning id as pb \gset
select pg_temp.q(:'adm', format($$select correct_payment(%L, 'transferencia', null, 'TR-77')::text$$, :'pb')) as _ \gset
select pg_temp.ok((select status || '|' || method || '|' || reference from payments where id = :'pb') = 'pending_verification|transferencia|TR-77', 'O1. un pago por verificar también, y sigue por verificar');
insert into payments (booking_id, kind, status, amount_cop, method, occurred_at, source, received_by, reported_by)
  values (:'b', 'manual', 'pending_verification', 50000, 'efectivo', now(), 'staff', 'us', :'ana') returning id as pc \gset
select pg_temp.q(:'adm', format($$select verify_payment(%L, false, 'no llegó')::text$$, :'pc')) as _ \gset
select pg_temp.ok(pg_temp.err(:'adm', format($$select correct_payment(%L, 'transferencia')$$, :'pc')) like '%payment_rejected%', 'O2. un pago rechazado no se cambia');
insert into payments (booking_id, kind, status, amount_cop, method, occurred_at, source, received_by, provider_txn_id)
  values (:'b', 'online', 'approved', 100000, 'bold', now(), 'webhook', 'us', 'BOLD-PM-1') returning id as po \gset
select pg_temp.ok(pg_temp.err(:'adm', format($$select correct_payment(%L, 'transferencia')$$, :'po')) like '%online_method_locked%', 'O3. un pago en línea (Bold / Wompi) no se cambia');
select pg_temp.ok(pg_temp.err(:'adm', $$select correct_payment('00000000-0000-0000-0000-000000000000', 'transferencia')$$) like '%not_found%', 'O4. un pago que no existe');

-- ---------- Corregir el valor ----------
select pg_temp.ok(pg_temp.err(:'adm', format($$select correct_payment(%L, 'nequi', 150000)$$, :'pa')) like '%reason_required%', 'V1. cambiar el valor pide motivo');
select pg_temp.ok(pg_temp.err(:'adm', format($$select correct_payment(%L, 'nequi', 0, null, 'error')$$, :'pa')) like '%invalid_amount%', 'V2. el valor tiene que ser mayor que 0');
select pg_temp.ok(pg_temp.err(:'ana', format($$select correct_payment(%L, 'nequi', 150000, null, 'error')$$, :'pa')) like '%forbidden%', 'V3. solo el administrador');
select pg_temp.q(:'adm', format($$select correct_payment(%L, 'nequi', 128000, null, 'Era $128.000, no $200.000')::text$$, :'pa')) as _ \gset
select pg_temp.ok((select status || '|' || amount_cop || '|' || method from payments where id = :'pa') = 'approved|128000|nequi', 'V4. el valor queda corregido y el pago sigue aprobado');
select pg_temp.ok((select net_paid_cop || '|' || balance_due_cop from admin_bookings where id = :'a') = '128000|432000', 'V5. lo pagado y el saldo de la reserva cambian');
select pg_temp.ok((select reason || '|' || (old_values->>'amount_cop') || '|' || (new_values->>'amount_cop') from audit_log where table_name = 'payments' and record_id = :'pa' and action = 'update' order by at desc limit 1)
                  = 'Era $128.000, no $200.000|200000|128000', 'V6. en Auditoría: el motivo y el valor de antes y de ahora');
select pg_temp.q(:'adm', format($$select correct_payment(%L, 'transferencia', 200000, null, 'Sí era $200.000')::text$$, :'pa')) as _ \gset
select pg_temp.ok(pg_temp.err(:'adm', format($$select correct_payment(%L, 'transferencia', 90000, null, 'error')$$, :'po')) like '%online_method_locked%', 'V7. un pago en línea tampoco cambia de valor');
select pg_temp.q(:'adm', format($$select register_refund(%L, 20000, 'transferencia', 'devolución de prueba')::text$$, :'b')) as _ \gset
select id as pr from payments where booking_id = :'b' and kind = 'refund' \gset
select pg_temp.ok(pg_temp.err(:'adm', format($$select correct_payment(%L, 'transferencia', 10000, null, 'error')$$, :'pr')) like '%amount_manual_only%', 'V8. el valor de un reembolso no se cambia aquí');
select pg_temp.q(:'adm', format($$select correct_payment(%L, 'nequi')::text$$, :'pr')) as _ \gset
select pg_temp.ok((select method from payments where id = :'pr') = 'nequi', 'V9. el medio de un reembolso sí');

-- ---------- Ya liquidada: el medio se puede corregir (no cambia ninguna cuenta), el valor no ----------
select pg_temp.q(:'adm', format($$select set_attendance(%L, 'attended')::text$$, :'a')) as _ \gset
select (pg_temp.q(:'adm', format($$select settle_booking(%L, true, 'transferencia', 'L-1')::text$$, :'a'))::jsonb ->> 'net_cop')::int as net_before \gset
select pg_temp.q(:'adm', format($$select correct_payment(%L, 'nequi')::text$$, :'pa')) as _ \gset
select pg_temp.ok((select method from payments where id = :'pa') = 'nequi'
                  and (select s.net_cop from provider_settlements s join bookings bk on bk.settlement_id = s.id where bk.id = :'a') = :net_before,
  'L1. en una reserva ya liquidada también, y la liquidación no cambia');
select pg_temp.ok(pg_temp.err(:'adm', format($$select correct_payment(%L, 'transferencia', 150000, null, 'error')$$, :'pa')) like '%commission_locked%',
  'L2. el valor no: la liquidación ya contó ese dinero');

-- ---------- Mes cerrado ----------
insert into month_closings (period, snapshot, approved_by) select date_trunc('month', bogota_date(occurred_at))::date, '{}', :'adm' from payments where id = :'pa';
select pg_temp.ok(pg_temp.err(:'adm', format($$select correct_payment(%L, 'efectivo')$$, :'pa')) like '%period_closed%', 'C1. en un mes cerrado no (como cualquier corrección)');
