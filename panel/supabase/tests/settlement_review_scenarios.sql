-- Pruebas de «Revisar y liquidar»: liquidar con Marine Parasail solo el Parasail y solo las reservas que asistieron, revisando antes los
-- pagos de cada una. El «Tour en bote» (otro producto, también de Marine Parasail), las que no asistieron o siguen sin marcar y las
-- futuras quedan por fuera.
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

\set adm 'c9000000-0000-0000-0000-000000000001'
\set ana 'c9000000-0000-0000-0000-000000000002'
\set other 'c9100000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'sr-admin@x.co'), (:'ana', 'sr-ana@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Jefe SR'), (:'ana', 'advisor', 'Ana SR');
-- Marine Parasail es el proveedor que siembra la base (y el de toda reserva de parasail). Otro proveedor para un producto ajeno.
select id as disc from providers where name = 'Marine Parasail' \gset
insert into providers (id, name) values (:'other', 'Lanchas SAS');
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values (:'disc', 'parasail', 'fixed_per_pax', 100000, current_date - 90);
select pg_temp.q(:'adm', format($$select set_experience_provider('parasail', %L)::text$$, :'disc')) as _ \gset
-- Productos que no son de la web («Otro»), cada uno con su proveedor y su valor neto: el tour en bote también es de Marine Parasail.
insert into sale_products (name, price_cop, experience_id, active) values ('Tour en bote', 150000, null, true) returning id as bote \gset
insert into sale_products (name, price_cop, experience_id, active) values ('Tour en lancha', 130000, null, true) returning id as lancha \gset
insert into product_provider_net (product_id, provider_id, kind, amount_cop) values (:'bote', :'disc', 'fixed_per_pax', 80000), (:'lancha', :'other', 'fixed_per_pax', 50000);

-- Parasail del mes: V1 asistió (abono a Marine Parasail + un pago por verificar), V2 asistió (pagó todo a Marine Parasail), V3 sin
-- asistencia marcada, V4 no asistió, V5 todavía no es el día, V6 cancelada. Además un tour en bote de Marine Parasail que asistió y un
-- tour en lancha de otro proveedor.
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vera', 'Uno', '3003000001', null, 'Parasail', current_date - 10, null, current_date - 15, null, 2, 400000, 0, 150000, 'nequi', null, 'provider')::text$$) as v1 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vico', 'Dos', '3003000002', null, 'Parasail', current_date - 9, null, current_date - 15, null, 1, 200000, 0, 200000, 'efectivo', null, 'provider')::text$$) as v2 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vane', 'Tres', '3003000003', null, 'Parasail', current_date - 8, null, current_date - 15, null, 1, 200000, 0, 0, null)::text$$) as v3 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vito', 'Cuatro', '3003000004', null, 'Parasail', current_date - 7, null, current_date - 15, null, 2, 400000, 0, 0, null)::text$$) as v4 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vilma', 'Cinco', '3003000005', null, 'Parasail', current_date + 3, null, current_date - 1, null, 1, 200000, 0, 0, null)::text$$) as v5 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vicky', 'Seis', '3003000006', null, 'Parasail', current_date - 6, null, current_date - 15, null, 1, 200000, 0, 0, null)::text$$) as v6 \gset
select pg_temp.q(:'adm', format($$select create_manual_sale('whatsapp', 'Pablo', 'Bote', '3003000007', %L, null, current_date - 5, null, current_date - 15, null, 1, 150000, 0, 0, null)::text$$, :'bote')) as p1 \gset
select pg_temp.q(:'adm', format($$select create_manual_sale('whatsapp', 'Carla', 'Lancha', '3003000008', %L, null, current_date - 5, null, current_date - 15, null, 1, 130000, 0, 0, null)::text$$, :'lancha')) as c1 \gset
-- El dueño ya no recibe pagos aparte (no hay velero): una venta con el dinero en manos de «owner» se rechaza.
select pg_temp.ok(pg_temp.err(:'adm', $$select create_manual_sale('whatsapp', 'Otto', 'Dueño', '3003000009', null, 'Parasail', current_date - 10, null, current_date - 15, null, 1, 200000, 0, 100000, 'nequi', null, 'owner')$$) like '%owner_only_parasail%',
  'S0. «owner» se rechaza: en Parasail no hay un dueño aparte que reciba pagos');
insert into payments (booking_id, kind, status, amount_cop, method, occurred_at, source, received_by, reported_by)
  values (:'v1', 'manual', 'pending_verification', 50000, 'transferencia', now(), 'staff', 'us', :'ana');
select pg_temp.q(:'adm', format($$select set_attendance(%L, 'attended')::text$$, id)) from unnest(array[:'v1', :'v2', :'p1', :'c1']::uuid[]) id;
select pg_temp.q(:'adm', format($$select set_attendance(%L, 'no_show')::text$$, :'v4')) as _ \gset
select pg_temp.q(:'adm', format($$select cancel_activity(%L, 'client', null, 'Ya no viaja')::text$$, :'v6')) as _ \gset
select pg_temp.ok((select count(*) from bookings where provider_id = :'disc' and commission_status = 'pending') = 6, 'S1. Marine Parasail tiene 6 reservas por liquidar (5 de parasail vigentes + el tour en bote)');

-- ---------- La revisión: solo el Parasail, solo las que asistieron ----------
select pg_temp.ok(pg_temp.err(:'ana', format($$select settlement_review(%L, current_date - 30, current_date + 10, 'parasail', true)$$, :'disc')) like '%forbidden%', 'R1. solo el administrador revisa la liquidación');
select pg_temp.ok(pg_temp.err(:'adm', format($$select settlement_review(%L, current_date - 30, current_date + 10, 'velero', true)$$, :'disc')) like '%invalid_experience%', 'R2. una experiencia que no existe (o que ya no existe, como el velero) se rechaza');
select pg_temp.q(:'adm', format($$select settlement_review(%L, current_date - 30, current_date + 10, 'parasail', true)::text$$, :'disc')) as rv \gset
select pg_temp.ok((select array_agg(x->>'holder_name' order by x->>'date') from jsonb_array_elements(:'rv'::jsonb -> 'rows') x) = array['Vera Uno', 'Vico Dos'],
  'R3. entran solo las dos de parasail que asistieron');
select pg_temp.ok(:'rv'::jsonb -> 'left_out' = '{"attendance_pending": 1, "no_show": 1, "future": 1}'::jsonb, 'R4. por fuera: una sin asistencia marcada, una que no asistió y una que aún no es el día (la cancelada ni aparece)');
select pg_temp.ok((:'rv'::jsonb ->> 'other_experiences_n')::int = 1, 'R5. avisa que el tour en bote de Marine Parasail no entra (otro producto)');
select pg_temp.ok((select array_agg(x->>'holder_name' || ':' || (x->>'bucket') order by x->>'date') from jsonb_array_elements(:'rv'::jsonb -> 'left_out_rows') x) = array['Vane Tres:attendance_pending', 'Vito Cuatro:no_show'],
  'R6. con nombre, las que no entran por la asistencia (para marcarla)');
-- Vera: total $400.000, abonó $150.000 a Marine Parasail y $50.000 (por verificar) a Parasail Cartagena → el saldo de $200.000 se da por
-- cobrado por Marine Parasail.
select pg_temp.ok(:'rv'::jsonb -> 'totals' @> '{"n": 2, "pax": 3, "commission_cop": 300000, "collected_cop": 350000, "unpaid_cop": 200000, "net_cop": -250000, "reviewed_n": 0, "unverified_n": 1}'::jsonb,
  'R7. totales: neto $300.000, ya cobrado por Marine Parasail $350.000, saldo de clientes $200.000 → Marine Parasail nos debe $250.000; un pago por verificar');
select pg_temp.q(:'adm', format($$select x::text from jsonb_array_elements(%L::jsonb -> 'rows') x where x->>'id' = %L$$, :'rv', :'v1')) as r1 \gset
select pg_temp.ok(:'r1'::jsonb @> '{"net_paid_cop": 150000, "balance_cop": 250000, "provider_collected_cop": 150000, "owner_cop": 0, "unverified_n": 1, "attendance_status": "attended", "holder_phone": "3003000001"}'::jsonb,
  'R8. V1: pagado $150.000 (a Marine Parasail), saldo $250.000, un pago por verificar');
select pg_temp.ok((select array_agg((p->>'received_by') || ':' || (p->>'status') || ':' || (p->>'amount_cop') order by (p->>'amount_cop')::int desc) from jsonb_array_elements(:'r1'::jsonb -> 'payments') p)
  = array['provider:approved:150000', 'us:pending_verification:50000'], 'R9. V1 trae sus pagos uno por uno: quién recibió, estado y monto');
select pg_temp.ok((select p->>'reported_by_name' from jsonb_array_elements(:'r1'::jsonb -> 'payments') p where p->>'status' = 'pending_verification') = 'Ana SR', 'R10. y quién reportó el pago');

-- ---------- Marcar «Revisada» ----------
select pg_temp.ok(pg_temp.err(:'ana', format($$select set_payment_review(%L, true)$$, :'v1')) like '%forbidden%', 'M1. solo el administrador marca');
select pg_temp.q(:'adm', format($$select set_payment_review(%L, true, '  Abono a Marine Parasail confirmado  ')::text$$, :'v1')) as m \gset
select pg_temp.ok(:'m'::jsonb @> '{"reviewed": true, "note": "Abono a Marine Parasail confirmado"}'::jsonb, 'M2. queda revisada con su nota');
select pg_temp.q(:'adm', format($$select set_payment_review(%L, true)::text$$, :'v1')) as _ \gset
select pg_temp.ok((select count(*) from booking_payment_reviews where booking_id = :'v1') = 1, 'M3. marcarla otra vez no duplica');
select pg_temp.q(:'adm', format($$select settlement_review(%L, current_date - 30, current_date + 10, 'parasail', true)::text$$, :'disc')) as rv \gset
select pg_temp.ok((:'rv'::jsonb #>> '{totals,reviewed_n}')::int = 1
  and (select x->>'reviewed_by_name' from jsonb_array_elements(:'rv'::jsonb -> 'rows') x where x->>'id' = :'v1') = 'Jefe SR', 'M4. la revisión muestra quién la revisó');
select pg_temp.q(:'adm', format($$select set_payment_review(%L, false)::text$$, :'v1')) as _ \gset
select pg_temp.ok(not exists (select 1 from booking_payment_reviews where booking_id = :'v1'), 'M5. se puede desmarcar');
select pg_temp.ok(pg_temp.err(:'adm', format($$select set_payment_review(%L, true)$$, gen_random_uuid())) like '%not_found%', 'M6. una reserva que no existe');
select pg_temp.ok(pg_temp.err(:'ana', $$select * from booking_payment_reviews$$) like '%permission denied%', 'M7. la tabla no se lee directo');

-- ---------- Crear la liquidación con los filtros ----------
select pg_temp.ok((select count(*) from pg_proc where proname = 'create_settlement' and pronamespace = 'public'::regnamespace) = 1, 'L1. queda una sola versión de create_settlement');
select pg_temp.ok(pg_temp.err(:'adm', format($$select create_settlement(%L, current_date - 30, current_date, null, 'paddle', true)$$, :'disc')) like '%invalid_experience%', 'L2. experiencia inválida');
select pg_temp.q(:'adm', format($$select create_settlement(p_provider => %L, p_from => current_date - 30, p_to => current_date + 10, p_experience => 'parasail', p_only_attended => true)::text$$, :'disc')) as sid \gset
select pg_temp.ok((select array_agg(holder_name order by date) from bookings where settlement_id = :'sid') = array['Vera Uno', 'Vico Dos'], 'L3. la liquidación toma solo las dos de parasail que asistieron');
select pg_temp.ok((select commission_total_cop || '|' || collected_cop || '|' || net_cop || '|' || experience_id || '|' || only_attended from provider_settlements where id = :'sid') = '300000|550000|-250000|parasail|true',
  'L4. mismas cifras que la revisión (cobrado $350.000 + saldo de clientes $200.000), y guarda los filtros');
select pg_temp.ok((select count(*) from bookings where id in (:'v3', :'v4', :'p1') and commission_status = 'pending' and settlement_id is null) = 3, 'L5. la sin marcar, la que no asistió y el tour en bote siguen por liquidar');
select pg_temp.q(:'adm', format($$select settlement_review(%L, current_date - 30, current_date + 10, 'parasail', true)::text$$, :'disc')) as rv \gset
select pg_temp.ok(jsonb_array_length(:'rv'::jsonb -> 'rows') = 0 and (:'rv'::jsonb #>> '{left_out,already_settled}')::int = 2, 'L6. la revisión ya no las ofrece: están liquidadas');
select pg_temp.ok(pg_temp.err(:'adm', format($$select create_settlement(%L, current_date - 30, current_date + 10, null, 'parasail', true)$$, :'disc')) like '%nothing_to_settle%', 'L7. no se duplica');

-- ---------- Sin filtros: igual que siempre (llamada de antes, con nombres y notas) ----------
select pg_temp.q(:'adm', format($$select create_settlement(p_provider => %L, p_from => current_date - 30, p_to => current_date + 10, p_notes => 'Resto del mes')::text$$, :'disc')) as sid2 \gset
select pg_temp.ok((select array_agg(holder_name order by date) from bookings where settlement_id = :'sid2') = array['Vane Tres', 'Vito Cuatro', 'Pablo Bote'],
  'C1. sin filtros toma todo lo realizado por liquidar (también el tour en bote y la que no asistió), no la futura');
select pg_temp.ok((select coalesce(experience_id, '-') || '|' || only_attended || '|' || notes from provider_settlements where id = :'sid2') = '-|false|Resto del mes', 'C2. sin filtros guardados');
select pg_temp.ok(pg_temp.err(:'ana', format($$select create_settlement(%L, current_date - 30, current_date)$$, :'other')) like '%forbidden%', 'C3. el asesor sigue sin poder liquidar');
select pg_temp.q(:'adm', format($$select pay_settlement(%L, 'transferencia', 'REF-PAR')::text$$, :'sid')) as _ \gset
select pg_temp.ok((select status from provider_settlements where id = :'sid') = 'paid' and (select count(*) from bookings where settlement_id = :'sid' and commission_status = 'paid') = 2,
  'C4. pagar la liquidación filtrada funciona igual');
