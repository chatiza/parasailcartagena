-- Pruebas de «Liquidar esta reserva»: en la revisión del parasail, cada reserva se puede liquidar sola (y pagar en el mismo paso). Si el
-- cliente le pagó a Parasail Cartagena, se le transfiere a Marine Parasail su valor neto; si le pagó a Marine Parasail, el cruce dice cuánto
-- nos devuelve. Contra Postgres real.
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

\set adm 'c9300000-0000-0000-0000-000000000001'
\set ana 'c9300000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'so-admin@x.co'), (:'ana', 'so-ana@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Jefe SO'), (:'ana', 'advisor', 'Ana SO');
-- Marine Parasail: el proveedor que siembra la base.
select id as disc from providers where name = 'Marine Parasail' \gset
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values (:'disc', 'parasail', 'fixed_per_pax', 100000, current_date - 90);
select pg_temp.q(:'adm', format($$select set_experience_provider('parasail', %L)::text$$, :'disc')) as _ \gset

-- V1 le pagó todo a Parasail Cartagena; V2 le pagó todo a Marine Parasail; V3 tiene un pago por verificar; V4 todavía no es el día; V5 cancelada;
-- V6 le pagó a Parasail Cartagena (se deja en borrador); V7 abonó a Marine Parasail y el resto a Parasail Cartagena.
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vera', 'Uno', '3003000001', null, 'Parasail', current_date - 10, null, current_date - 15, null, 2, 400000, 0, 400000, 'nequi', null, 'us')::text$$) as v1 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vico', 'Dos', '3003000002', null, 'Parasail', current_date - 9, null, current_date - 15, null, 1, 200000, 0, 200000, 'efectivo', null, 'provider')::text$$) as v2 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vane', 'Tres', '3003000003', null, 'Parasail', current_date - 8, null, current_date - 15, null, 1, 200000, 0, 0, null)::text$$) as v3 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vilma', 'Cuatro', '3003000004', null, 'Parasail', current_date + 3, null, current_date - 1, null, 1, 200000, 0, 200000, 'nequi', null, 'us')::text$$) as v4 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vicky', 'Cinco', '3003000005', null, 'Parasail', current_date - 6, null, current_date - 15, null, 1, 200000, 0, 0, null)::text$$) as v5 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vito', 'Seis', '3003000006', null, 'Parasail', current_date - 5, null, current_date - 15, null, 1, 200000, 0, 200000, 'transferencia', null, 'us')::text$$) as v6 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vale', 'Siete', '3003000007', null, 'Parasail', current_date - 4, null, current_date - 15, null, 3, 600000, 0, 250000, 'nequi', null, 'provider')::text$$) as v7 \gset
insert into payments (booking_id, kind, status, amount_cop, method, occurred_at, source, received_by, reported_by, verified_by)
  values (:'v7', 'manual', 'approved', 350000, 'transferencia', now(), 'staff', 'us', :'adm', :'adm');
insert into payments (booking_id, kind, status, amount_cop, method, occurred_at, source, received_by, reported_by)
  values (:'v3', 'manual', 'pending_verification', 200000, 'transferencia', now(), 'staff', 'us', :'ana');
select pg_temp.q(:'adm', format($$select set_attendance(%L, 'attended')::text$$, id)) from unnest(array[:'v1', :'v2', :'v3', :'v6', :'v7']::uuid[]) id;
select pg_temp.q(:'adm', format($$select cancel_activity(%L, 'client', null, 'Ya no viaja')::text$$, :'v5')) as _ \gset
select pg_temp.ok((select commission_cop from bookings where id = :'v1') = 200000 and (select commission_status from bookings where id = :'v1') = 'pending',
  'S1. el parasail de Vera vale $200.000 para Marine Parasail y está por liquidar');

-- ---------- Liquidar y pagar una reserva sola ----------
select pg_temp.ok(pg_temp.err(:'ana', format($$select settle_booking(%L, true, 'transferencia', 'TR-1')$$, :'v1')) like '%forbidden%', 'U1. solo el administrador liquida');
select pg_temp.q(:'adm', format($$select settle_booking(%L, true, 'Transferencia', ' TR-1 ')::text$$, :'v1')) as r1 \gset
select pg_temp.ok(:'r1'::jsonb @> '{"status": "paid", "commission_cop": 200000, "collected_cop": 0, "net_cop": 200000, "payment_method": "transferencia", "payment_reference": "TR-1"}'::jsonb
  and :'r1'::jsonb ->> 'paid_at' is not null,
  'U2. le pagó a Parasail Cartagena → se le transfieren a Marine Parasail $200.000 y queda pagada con el medio y la referencia');
select pg_temp.ok((select commission_status = 'paid' and settlement_id = (:'r1'::jsonb ->> 'settlement_id')::uuid from bookings where id = :'v1'),
  'U3. la reserva queda pagada y en su liquidación');
select pg_temp.ok((select s.provider_id = :'disc' and s.period_from = b.date and s.period_to = b.date and s.experience_id = 'parasail' and s.only_attended and s.notes = 'Una reserva: Vera Uno'
                     from provider_settlements s join bookings b on b.settlement_id = s.id where b.id = :'v1'),
  'U4. la liquidación es de esa sola reserva: su día, el parasail, «asistió» y su nombre en la nota');
select pg_temp.ok((select count(*) from bookings where settlement_id = (:'r1'::jsonb ->> 'settlement_id')::uuid) = 1, 'U5. solo esa reserva entra');
select pg_temp.ok(exists (select 1 from booking_payment_reviews where booking_id = :'v1' and reviewed_by = :'adm'), 'U6. liquidarla la deja marcada «Revisada»');
select pg_temp.ok(pg_temp.err(:'adm', format($$select settle_booking(%L, true, 'transferencia')$$, :'v1')) like '%already_settled%', 'U7. no se liquida dos veces');

select pg_temp.q(:'adm', format($$select settle_booking(%L, true, 'efectivo', null)::text$$, :'v2')) as r2 \gset
select pg_temp.ok(:'r2'::jsonb @> '{"status": "paid", "commission_cop": 100000, "collected_cop": 200000, "net_cop": -100000}'::jsonb,
  'U8. le pagó $200.000 a Marine Parasail y su neto es $100.000 → Marine Parasail nos devuelve $100.000');

select pg_temp.q(:'adm', format($$select settle_booking(%L, true, 'transferencia', 'TR-7')::text$$, :'v7')) as r7 \gset
select pg_temp.ok(:'r7'::jsonb @> '{"commission_cop": 300000, "collected_cop": 250000, "net_cop": 50000}'::jsonb,
  'U9. abonó $250.000 a Marine Parasail y el resto a Parasail Cartagena → a Marine Parasail se le transfieren $50.000');

-- ---------- Lo que no se puede ----------
select count(*) as before_n from provider_settlements \gset
select pg_temp.ok(pg_temp.err(:'adm', format($$select settle_booking(%L, true, 'transferencia')$$, :'v3')) like '%payment_pending_verification%', 'N1. con un pago por verificar, primero se aprueba o se rechaza');
select pg_temp.ok(pg_temp.err(:'adm', format($$select settle_booking(%L, true, 'transferencia')$$, :'v4')) like '%activity_not_started%', 'N2. si todavía no es el día, no se liquida');
select pg_temp.ok(pg_temp.err(:'adm', format($$select settle_booking(%L, true, 'transferencia')$$, :'v5')) like '%booking_cancelled%', 'N3. una cancelada no se liquida');
select pg_temp.ok(pg_temp.err(:'adm', $$select settle_booking('00000000-0000-0000-0000-0000000000ff', true, 'transferencia')$$) like '%not_found%', 'N4. una reserva que no existe');
select pg_temp.ok((select count(*) from provider_settlements) = :before_n, 'N5. lo rechazado no deja liquidaciones a medias');
select pg_temp.ok((select commission_status from bookings where id = :'v3') = 'pending' and (select settlement_id from bookings where id = :'v3') is null, 'N6. la del pago por verificar sigue por liquidar');

-- ---------- En borrador: se paga o se anula después ----------
select pg_temp.q(:'adm', format($$select settle_booking(%L, false)::text$$, :'v6')) as r6 \gset
select pg_temp.ok(:'r6'::jsonb @> '{"status": "draft", "net_cop": 100000}'::jsonb and :'r6'::jsonb -> 'paid_at' = 'null'::jsonb, 'D1. sin «pagada» queda en borrador');
select pg_temp.ok((select commission_status from bookings where id = :'v6') = 'in_settlement', 'D2. la reserva queda en liquidación');
select pg_temp.q(:'adm', format($$select void_settlement(%L, 'Me equivoqué de reserva')::text$$, :'r6'::jsonb ->> 'settlement_id')) as _ \gset
select pg_temp.ok((select commission_status = 'pending' and settlement_id is null from bookings where id = :'v6'), 'D3. anulada, la reserva vuelve a estar por liquidar');
select pg_temp.q(:'adm', format($$select settle_booking(%L, false)::text$$, :'v6')) as r6b \gset
select pg_temp.q(:'adm', format($$select pay_settlement(%L, 'nequi', 'NQ-6')::text$$, :'r6b'::jsonb ->> 'settlement_id')) as _ \gset
select pg_temp.ok((select status = 'paid' and payment_reference = 'NQ-6' from provider_settlements where id = (:'r6b'::jsonb ->> 'settlement_id')::uuid)
                  and (select commission_status from bookings where id = :'v6') = 'paid', 'D4. después se marca pagada como cualquier liquidación');

-- ---------- La revisión: las liquidadas salen aparte, con su estado ----------
select pg_temp.q(:'adm', format($$select settlement_review(%L, current_date - 30, current_date + 10, 'parasail', true)::text$$, :'disc')) as rv \gset
select pg_temp.ok((select array_agg(x->>'holder_name') from jsonb_array_elements(:'rv'::jsonb -> 'rows') x) = array['Vane Tres'], 'R1. por liquidar solo queda la del pago por verificar');
select pg_temp.ok((select array_agg(x->>'holder_name' order by x->>'date') from jsonb_array_elements(:'rv'::jsonb -> 'settled_rows') x) = array['Vera Uno', 'Vico Dos', 'Vito Seis', 'Vale Siete'],
  'R2. las ya liquidadas salen aparte (la anulada y vuelta a liquidar también)');
select pg_temp.ok((select x from jsonb_array_elements(:'rv'::jsonb -> 'settled_rows') x where x->>'holder_name' = 'Vera Uno')
                  @> '{"settlement_status": "paid", "payment_method": "transferencia", "payment_reference": "TR-1", "settlement_n": 1, "net_cop": 200000, "commission_cop": 200000}'::jsonb,
  'R3. cada liquidada dice si está pagada, con qué, la referencia, si fue sola y su neto');
select pg_temp.ok((select (x->>'net_cop')::int from jsonb_array_elements(:'rv'::jsonb -> 'settled_rows') x where x->>'holder_name' = 'Vico Dos') = -100000,
  'R4. la que cobró Marine Parasail: neto negativo (nos devuelve)');
select pg_temp.ok((:'rv'::jsonb -> 'left_out' ->> 'already_settled')::int = 4, 'R5. el conteo de «ya en una liquidación» sigue igual');

-- ---------- Liquidar el resto del mes junto sigue funcionando ----------
select pg_temp.q(:'adm', format($$select verify_payment(%L, true, null)::text$$, id)) from payments where booking_id = :'v3' and status = 'pending_verification';
select pg_temp.q(:'adm', format($$select create_settlement(%L, current_date - 30, current_date + 10, null, 'parasail', true)::text$$, :'disc')) as sm \gset
select pg_temp.ok((select array_agg(b.holder_name) from bookings b where b.settlement_id = :'sm'::uuid) = array['Vane Tres'], 'M1. la liquidación del mes solo toma lo que falta');
