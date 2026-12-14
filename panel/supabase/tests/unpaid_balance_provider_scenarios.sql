-- Pruebas de «solo debo lo que yo recibo»: el saldo que el cliente no le pagó a Parasail Cartagena se da por cobrado por el proveedor (actividad ya
-- pasada, el cliente no faltó). Ejemplo: parasail de $560.000, neto de Marine Parasail $400.000; el cliente le pagó $200.000 a Parasail Cartagena
-- y el resto no está registrado → Parasail Cartagena le debe a Marine Parasail $40.000. Contra Postgres real.
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
$$ begin if cond is not true then raise exception 'FALLÓ: %', msg; end if; raise notice 'ok  %', msg; end $$;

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

\set adm 'c9500000-0000-0000-0000-000000000001'
\set ana 'c9500000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'ub-admin@x.co'), (:'ana', 'ub-ana@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Jefe UB'), (:'ana', 'advisor', 'Ana UB');
-- Marine Parasail: el proveedor que siembra la base.
select id as disc from providers where name = 'Marine Parasail' \gset
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values (:'disc', 'parasail', 'fixed_per_pax', 200000, current_date - 90);
select pg_temp.q(:'adm', format($$select set_experience_provider('parasail', %L)::text$$, :'disc')) as _ \gset

-- Todas de 2 personas a $280.000 ($560.000; neto de Marine Parasail $400.000; parte de Parasail Cartagena $160.000).
-- A: le pagó $200.000 a Parasail Cartagena, el resto sin registrar.        B: le pagó $100.000 a Parasail Cartagena (menos que su parte).
-- C: todo a Parasail Cartagena.                                               D: $200.000 a Parasail Cartagena y $300.000 a Marine Parasail (faltan $60.000).
-- E: no asistió (abonó $200.000 a Parasail Cartagena).                        F: todavía no es el día (abonó $200.000 a Parasail Cartagena).
-- G: abonó $200.000 a Parasail Cartagena y tiene $100.000 más por verificar.
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Laura', 'Ana', '3005000001', null, 'Parasail', current_date - 10, null, current_date - 15, null, 2, 560000, 0, 200000, 'nequi', null, 'us')::text$$) as a \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Bruno', 'Be', '3005000002', null, 'Parasail', current_date - 9, null, current_date - 15, null, 2, 560000, 0, 100000, 'nequi', null, 'us')::text$$) as b \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Carla', 'Ce', '3005000003', null, 'Parasail', current_date - 8, null, current_date - 15, null, 2, 560000, 0, 560000, 'transferencia', null, 'us')::text$$) as c \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Dario', 'De', '3005000004', null, 'Parasail', current_date - 7, null, current_date - 15, null, 2, 560000, 0, 200000, 'nequi', null, 'us')::text$$) as d \gset
insert into payments (booking_id, kind, status, amount_cop, method, occurred_at, source, received_by, reported_by, verified_by)
  values (:'d', 'manual', 'approved', 300000, 'efectivo', now(), 'staff', 'provider', :'adm', :'adm');
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Elsa', 'E', '3005000005', null, 'Parasail', current_date - 6, null, current_date - 15, null, 2, 560000, 0, 200000, 'nequi', null, 'us')::text$$) as e \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Fede', 'Efe', '3005000006', null, 'Parasail', current_date + 4, null, current_date - 1, null, 2, 560000, 0, 200000, 'nequi', null, 'us')::text$$) as f \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Gina', 'Ge', '3005000007', null, 'Parasail', current_date - 5, null, current_date - 15, null, 2, 560000, 0, 200000, 'nequi', null, 'us')::text$$) as g \gset
insert into payments (booking_id, kind, status, amount_cop, method, occurred_at, source, received_by, reported_by)
  values (:'g', 'manual', 'pending_verification', 100000, 'transferencia', now(), 'staff', 'us', :'ana');
select pg_temp.q(:'adm', format($$select set_attendance(%L, 'attended')::text$$, id)) from unnest(array[:'a', :'b', :'c', :'d', :'g']::uuid[]) id;
select pg_temp.q(:'adm', format($$select set_attendance(%L, 'no_show')::text$$, :'e')) as _ \gset
select pg_temp.ok((select commission_cop from bookings where id = :'a') = 400000, 'S1. el parasail de 2 personas vale $400.000 para Marine Parasail');

-- ---------- El saldo del cliente que cobra el proveedor ----------
select pg_temp.ok(pg_temp.q(:'adm', format($$select client_unpaid_cop(%L)::text$$, :'a'))::int = 360000, 'U1. A: le faltan $360.000 y se dan por cobrados por Marine Parasail');
select pg_temp.ok(pg_temp.q(:'adm', format($$select client_unpaid_cop(%L)::text$$, :'c'))::int = 0, 'U2. C: pagó todo, no hay saldo');
select pg_temp.ok(pg_temp.q(:'adm', format($$select client_unpaid_cop(%L)::text$$, :'e'))::int = 0, 'U3. E: no asistió, nadie le cobró el resto');
select pg_temp.ok(pg_temp.q(:'adm', format($$select client_unpaid_cop(%L)::text$$, :'f'))::int = 0, 'U4. F: todavía no es el día');
select pg_temp.ok(pg_temp.q(:'adm', format($$select client_unpaid_cop(%L)::text$$, :'g'))::int = 260000, 'U5. G: el pago por verificar cuenta como pagado (ya dice quién lo recibió)');
select pg_temp.ok(pg_temp.q(null, format($$select client_unpaid_cop(%L)::text$$, :'a'))::int = 0, 'U6. sin rol del equipo da 0');

-- ---------- La revisión ----------
select pg_temp.q(:'adm', format($$select settlement_review(%L, current_date - 30, current_date, 'parasail', true)::text$$, :'disc')) as rv \gset
select pg_temp.ok((select (x->>'commission_cop')::int - (x->>'provider_collected_cop')::int - (x->>'client_unpaid_cop')::int from jsonb_array_elements(:'rv'::jsonb -> 'rows') x where x->>'holder_name' = 'Laura Ana') = 40000,
  'R1. A: la revisión dice que Parasail Cartagena le debe $40.000 ($200.000 recibidos − $160.000 de su parte)');
select pg_temp.ok(:'rv'::jsonb -> 'totals' @> '{"commission_cop": 2000000, "collected_cop": 300000, "unpaid_cop": 1140000}'::jsonb
                  and (:'rv'::jsonb #>> '{totals,net_cop}')::int = 2000000 - 300000 - 1140000,
  'R2. totales: saldo de A $360.000 + B $460.000 + D $60.000 + G $260.000, aparte de lo que cobró Marine Parasail');

-- ---------- Liquidar una por una ----------
select pg_temp.ok((pg_temp.q(:'adm', format($$select settle_booking(%L, true, 'transferencia', 'A-1')::text$$, :'a'))::jsonb ->> 'net_cop')::int = 40000,
  'L1. A: le pagó $200.000 a Parasail Cartagena → Parasail Cartagena le transfiere a Marine Parasail $40.000, no $400.000');
select pg_temp.ok((pg_temp.q(:'adm', format($$select settle_booking(%L, true, 'nequi', 'B-1')::text$$, :'b'))::jsonb ->> 'net_cop')::int = -60000,
  'L2. B: Parasail Cartagena recibió $100.000, menos que su parte → Marine Parasail le debe $60.000');
select pg_temp.ok((pg_temp.q(:'adm', format($$select settle_booking(%L, true, 'transferencia')::text$$, :'c'))::jsonb ->> 'net_cop')::int = 400000,
  'L3. C: todo lo recibió Parasail Cartagena → le transfiere a Marine Parasail su neto completo');
select pg_temp.ok((pg_temp.q(:'adm', format($$select settle_booking(%L, true, 'transferencia')::text$$, :'d'))::jsonb ->> 'net_cop')::int = 40000,
  'L4. D: Marine Parasail cobró $300.000 y faltan $60.000 → Parasail Cartagena le debe $40.000 (lo que recibió menos su parte)');

-- ---------- Liquidar todas: lo mismo, y al pagarla se recalcula ----------
select pg_temp.q(:'adm', format($$select verify_payment(%L, true, null)::text$$, id)) from payments where booking_id = :'g' and status = 'pending_verification';
select pg_temp.q(:'adm', format($$select create_settlement(%L, current_date - 30, current_date, null, 'parasail', false)::text$$, :'disc')) as sm \gset
select pg_temp.ok((select array_agg(b.holder_name order by b.date) from bookings b where b.settlement_id = :'sm'::uuid) = array['Elsa E', 'Gina Ge'], 'M1. sin el filtro entran la que no asistió y la que quedaba');
-- E: no asistió → sin saldo que cobre Marine Parasail (neto $400.000). G: recibió $300.000 → le debe $140.000.
select pg_temp.ok((select collected_cop || '|' || net_cop from provider_settlements where id = :'sm'::uuid) = '260000|540000', 'M2. solo se descuenta el saldo de la que asistió');
insert into payments (booking_id, kind, status, amount_cop, method, occurred_at, source, received_by, reported_by, verified_by)
  values (:'g', 'manual', 'approved', 260000, 'efectivo', now(), 'staff', 'provider', :'adm', :'adm');
select pg_temp.q(:'adm', format($$select pay_settlement(%L, 'transferencia', 'M-1')::text$$, :'sm')) as _ \gset
select pg_temp.ok((select collected_cop || '|' || net_cop from provider_settlements where id = :'sm'::uuid) = '260000|540000', 'M3. si después se registra que el saldo lo cobró Marine Parasail, el total no cambia (ya estaba descontado)');

-- ---------- Resumen por proveedor ----------
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Hugo', 'Hache', '3005000008', null, 'Parasail', current_date - 2, null, current_date - 15, null, 2, 560000, 0, 200000, 'nequi', null, 'us')::text$$) as h \gset
select pg_temp.q(:'adm', format($$select set_attendance(%L, 'attended')::text$$, :'h')) as _ \gset
select (pg_temp.q(:'adm', $$select provider_summary(current_date - 30, current_date + 30)::text$$)::jsonb) as summ \gset
select pg_temp.ok((select (r->>'net_owed_now_cop')::int from jsonb_array_elements(:'summ'::jsonb) r where r->>'name' = 'Marine Parasail') = (400000 - 360000) + 400000,
  'P1. «Le debemos hoy»: por H solo $40.000 (no $400.000); por F (todavía no es el día) el neto completo; E y G ya están liquidadas');
