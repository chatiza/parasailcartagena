-- Pruebas de «trasladar el dinero que cobró el proveedor»: un tour en bote (otro producto de Marine Parasail) pagado a Marine Parasail,
-- no se hizo por clima, el dinero pasa al Parasail (también de Marine Parasail). Lo de otro proveedor no pasa; la liquidación descuenta lo
-- que Marine Parasail ya tiene. Contra Postgres real.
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
\set other 'c8100000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'tp-admin@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Jefe TP');
-- Marine Parasail (lo siembra la base) opera el parasail y un producto «Otro» (tour en bote); un tour en lancha es de otro proveedor.
select id as disc from providers where name = 'Marine Parasail' \gset
insert into providers (id, name) values (:'other', 'Lanchas SAS');
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values (:'disc', 'parasail', 'fixed_per_pax', 100000, current_date - 60);
select pg_temp.q(:'adm', format($$select set_experience_provider('parasail', %L)::text$$, :'disc')) as _ \gset
insert into sale_products (name, price_cop, experience_id, active) values ('Tour en bote', 260000, null, true) returning id as bote \gset
insert into sale_products (name, price_cop, experience_id, active) values ('Tour en lancha', 130000, null, true) returning id as lancha \gset
insert into product_provider_net (product_id, provider_id, kind, amount_cop) values (:'bote', :'disc', 'fixed_per_pax', 80000), (:'lancha', :'other', 'fixed_per_pax', 50000);

-- Joel: tour en bote hoy (2 pax, $520.000) con abono de $104.000 que recibió Marine Parasail; Parasail mañana; tour en lancha (otro proveedor).
select pg_temp.q(:'adm', format($$select create_manual_sale('whatsapp', 'Joel', 'Polo', '3164580262', %L, null, current_date, null, null, null, 2, 520000, 0, 104000, 'efectivo', null, 'provider')::text$$, :'bote')) as pad \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Joel', 'Polo', '3164580262', null, 'Parasail', current_date + 1, null, null, null, 2, 400000, 0, 0, null)::text$$) as vel \gset
select pg_temp.q(:'adm', format($$select create_manual_sale('whatsapp', 'Joel', 'Polo', '+57 316 458 0262', %L, null, current_date + 1, null, null, null, 2, 260000, 0, 0, null)::text$$, :'lancha')) as cab \gset
select pg_temp.ok((select provider_id from bookings where id = :'pad') = :'disc' and (select provider_id from bookings where id = :'vel') = :'disc'
  and (select provider_id from bookings where id = :'cab') = :'other', 'S1. el tour en bote y el Parasail son de Marine Parasail; el tour en lancha de otro proveedor');
select pg_temp.ok((select received_by || '|' || amount_cop from payments where booking_id = :'pad') = 'provider|104000', 'S2. el abono del tour en bote lo recibió Marine Parasail');

select pg_temp.q(:'adm', format($$select cancel_activity(%L, 'weather', null, 'Mar picado')::text$$, :'pad')) as _ \gset

-- ---------- Lo que se puede trasladar ----------
select pg_temp.q(:'adm', format($$select transfer_candidates(%L)::text$$, :'pad')) as cand \gset
select pg_temp.ok((:'cand'::jsonb #>> '{origin,available}')::int = 0 and (:'cand'::jsonb #>> '{origin,provider_held}')::int = 104000
  and :'cand'::jsonb #>> '{origin,provider_name}' = 'Marine Parasail', 'T1. de Parasail Cartagena $0; Marine Parasail tiene $104.000');
select pg_temp.ok((select bool_and((c->>'same_provider')::boolean = (c->>'id' = :'vel')) from jsonb_array_elements(:'cand'::jsonb -> 'candidates') c)
  and jsonb_array_length(:'cand'::jsonb -> 'candidates') = 2, 'T2. el Parasail es del mismo proveedor; el tour en lancha no');

-- ---------- A otro proveedor no ----------
select pg_temp.ok(pg_temp.err(:'adm', format($$select transfer_booking_balance(%L, %L, 104000, 'pay_balance', 'Clima')$$, :'pad', :'cab')) like '%transfer_provider_money%',
  'P1. la plata de Marine Parasail no pasa al tour en lancha de otro proveedor');

-- ---------- Al Parasail sí ----------
select pg_temp.ok(pg_temp.err(:'adm', format($$select transfer_booking_balance(%L, %L, 104001, 'pay_balance', 'Clima')$$, :'pad', :'vel')) like '%transfer_exceeds_paid%',
  'P2. no más de lo pagado');
select pg_temp.q(:'adm', format($$select transfer_booking_balance(%L, %L, 104000, 'pay_balance', 'Clima; pasa al parasail')::text$$, :'pad', :'vel')) as t1 \gset
select pg_temp.ok((select provider_cop from balance_transfers where id = :'t1') = 104000, 'P3. el traslado queda marcado como dinero de Marine Parasail');
select pg_temp.ok((select net_paid_cop || '|' || balance_due_cop || '|' || provider_collected_cop || '|' || provider_net_cop from admin_bookings where id = :'vel') = '104000|296000|104000|96000',
  'P4. Parasail: pagado $104.000, saldo $296.000; Marine Parasail ya tiene $104.000 → le debemos $96.000 (de $200.000)');
select pg_temp.ok((select net_paid_cop || '|' || payment_status || '|' || provider_collected_cop from admin_bookings where id = :'pad') = '0|transferred|0',
  'P5. tour en bote: queda en $0, trasladado; Marine Parasail ya no tiene nada de él');
select pg_temp.ok((select count(*) from payments where booking_id in (:'pad', :'vel')) = 1, 'P6. el ledger de pagos no cambia (no se duplica el recaudo)');
select pg_temp.ok(pg_temp.err(:'adm', format($$select transfer_booking_balance(%L, %L, 1, 'pay_balance', 'Otra vez')$$, :'pad', :'vel')) like '%transfer_exceeds_paid%',
  'P7. no se puede trasladar dos veces');

-- ---------- Liquidación de Marine Parasail ----------
select (pg_temp.q(:'adm', format($$select provider_summary(current_date - 5, current_date + 5)::text$$))::jsonb) as summ \gset
select pg_temp.ok((select (r->>'provider_collected_cop')::int from jsonb_array_elements(:'summ'::jsonb) r where r->>'name' = 'Marine Parasail') = 104000,
  'L1. el resumen del proveedor cuenta los $104.000 que Marine Parasail ya tiene');
update bookings set date = current_date where id = :'vel';
select pg_temp.q(:'adm', format($$select create_settlement(%L, current_date - 5, current_date)::text$$, :'disc')) as sid \gset
-- Marine Parasail ya tiene los $104.000 del traslado y el resto del parasail ($296.000, sin registrar) se da por cobrado por él.
select pg_temp.ok((select commission_total_cop || '|' || collected_cop from provider_settlements where id = :'sid') = '200000|400000',
  'L2. la liquidación del Parasail: $200.000 neto, ya cobrado $104.000 + saldo del cliente $296.000');
select pg_temp.q(:'adm', format($$select pay_settlement(%L, 'transferencia')::text$$, :'sid')) as _ \gset
select pg_temp.ok((select status || '|' || collected_cop from provider_settlements where id = :'sid') = 'paid|400000', 'L3. al pagar la liquidación sigue cruzado');
select pg_temp.ok(pg_temp.err(:'adm', format($$select void_balance_transfer(%L, 'Me equivoqué')$$, :'t1')) like '%commission_locked%',
  'L4. ya liquidado: el traslado con dinero del proveedor no se anula');

-- ---------- Anular antes de liquidar devuelve todo ----------
select pg_temp.q(:'adm', format($$select create_manual_sale('whatsapp', 'Ana', 'Mar', '3001112233', %L, null, current_date, null, null, null, 1, 260000, 0, 100000, 'efectivo', null, 'provider')::text$$, :'bote')) as pad2 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Ana', 'Mar', '3001112233', null, 'Parasail', current_date + 3, null, null, null, 1, 200000, 0, 50000, 'efectivo')::text$$) as vel2 \gset
select pg_temp.q(:'adm', format($$select report_manual_payment(%L, 30000, 'efectivo', now(), null, null, 'us')::text$$, :'pad2')) as p_us \gset
update payments set status = 'approved' where id = :'p_us';
select pg_temp.q(:'adm', format($$select cancel_activity(%L, 'weather', null, null)::text$$, :'pad2')) as _ \gset
select pg_temp.q(:'adm', format($$select transfer_candidates(%L)::text$$, :'pad2')) as cand2 \gset
select pg_temp.ok((:'cand2'::jsonb #>> '{origin,available}')::int = 30000 and (:'cand2'::jsonb #>> '{origin,provider_held}')::int = 100000,
  'A1. mezcla: $30.000 de Parasail Cartagena y $100.000 de Marine Parasail');
select pg_temp.q(:'adm', format($$select transfer_booking_balance(%L, %L, 120000, 'add_value', 'Clima')::text$$, :'pad2', :'vel2')) as t2 \gset
select pg_temp.ok((select provider_cop from balance_transfers where id = :'t2') = 100000, 'A2. primero se usa lo de Marine Parasail ($100.000), luego $20.000 de Parasail Cartagena');
select pg_temp.q(:'adm', format($$select transfer_candidates(%L)::text$$, :'pad2')) as cand3 \gset
select pg_temp.ok((:'cand3'::jsonb #>> '{origin,available}')::int = 10000 and (:'cand3'::jsonb #>> '{origin,provider_held}')::int = 0,
  'A3. quedan $10.000 de Parasail Cartagena en el tour en bote');
select pg_temp.ok((select provider_collected_cop from admin_bookings where id = :'vel2') = 100000, 'A4. el Parasail de Ana: Marine Parasail ya tiene $100.000');
select pg_temp.q(:'adm', format($$select void_balance_transfer(%L, 'Me equivoqué')::text$$, :'t2')) as _ \gset
select pg_temp.ok((select provider_collected_cop from admin_bookings where id = :'vel2') = 0 and (select provider_collected_cop from admin_bookings where id = :'pad2') = 100000
  and (select total_cop from bookings where id = :'vel2') = 200000, 'A5. anulado: la plata de Marine Parasail vuelve al tour en bote y el Parasail a su valor');

