-- Pruebas de los ACCESOS NUEVOS: el asesor es vendedor (solo lo suyo) y el proveedor es la operación (todas las reservas, con toda la
-- información, asistencia, novedades y abonos). Contra Postgres real (supabase/tests/run.sh). Autónomo.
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

create or replace function pg_temp.quote(contact jsonb) returns jsonb language sql as
$$ select jsonb_build_object('first_name', 'Cliente', 'valid_until', (current_date + 5)::text,
     'items', jsonb_build_array(jsonb_build_object('name', 'Traslado', 'per_person', false, 'unit_price_cop', 80000, 'date', (current_date + 3)::text))) || contact $$;

\set adm 'f1000000-0000-0000-0000-000000000001'
\set laura 'f1000000-0000-0000-0000-000000000002'
\set pedro 'f1000000-0000-0000-0000-000000000003'
\set oper 'f1000000-0000-0000-0000-000000000004'
\set provx 'f2000000-0000-0000-0000-000000000001'
\set provy 'f2000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'ro-admin@x.co'), (:'laura', 'ro-laura@x.co'), (:'pedro', 'ro-pedro@x.co'), (:'oper', 'ro-oper@x.co');
insert into providers (id, name) values (:'provx', 'Operador X'), (:'provy', 'Operador Y');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin RO'), (:'laura', 'advisor', 'Laura Vende'), (:'pedro', 'advisor', 'Pedro Vende');
insert into staff (user_id, role, full_name, provider_id) values (:'oper', 'provider', 'Operación RO', :'provx');

-- ---------- Ventas: del administrador, de Laura, de Pedro y una de la web (cada una con su empresa) ----------
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Ada', 'Admin', '3001000001', null, 'Tour Admin', current_date, '07:00', null, 'Hotel A', 2, 400000, 0, 100000, 'nequi')::text$$) as s_adm \gset
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Lia', 'Laura', '3001000002', null, 'Tour Laura', current_date, '08:00', null, 'Hotel L', 2, 300000, 0, 50000, 'efectivo')::text$$) as s_lau \gset
select pg_temp.q(:'pedro', $$select create_manual_sale('call', 'Pía', 'Pedro', '3001000003', null, 'Tour Pedro', current_date + 2, null, null, null, 1, 200000, 0, 0, null)::text$$) as s_ped \gset
update bookings set provider_id = :'provx' where id in (:'s_adm', :'s_lau');
update bookings set provider_id = :'provy' where id = :'s_ped';
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status, provider_id)
values ('f3000000-0000-0000-0000-000000000001', 'cabalgata', current_date + 1, 'morning', 'h1', 2, 0, 260000, 52000, 'Web Uno', 'w@x.co', '+573001000004', 'Hotel W', 'pending_payment', :'provy');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-RO-1' where id = 'f3000000-0000-0000-0000-000000000001';
\set s_web 'f3000000-0000-0000-0000-000000000001'

-- ---------- Asesor (vendedor): solo sus ventas ----------
select pg_temp.ok(pg_temp.q(:'laura', 'select string_agg(holder_name, '','') from ops_bookings') = 'Lia Laura', 'A1. Laura solo ve su venta (ni la del administrador, ni la de Pedro, ni la de la web)');
select pg_temp.ok(pg_temp.err(:'laura', format($$select set_attendance(%L, 'attended')$$, :'s_adm')) = 'forbidden', 'A2. no marca asistencia de una venta ajena');
select pg_temp.ok(pg_temp.err(:'laura', format($$select report_change(%L, 'other', 'no es mía')$$, :'s_adm')) = 'forbidden', 'A3. ni reporta novedades de ella');
select pg_temp.ok(pg_temp.err(:'laura', format($$select report_manual_payment(%L, 1000, 'efectivo')$$, :'s_web')) = 'forbidden', 'A4. ni le registra abonos');
select pg_temp.ok(pg_temp.err(:'laura', format($$select set_attendance(%L, 'attended')$$, :'s_lau')) is null, 'A5. en la suya sí');
select pg_temp.ok((pg_temp.q(:'laura', 'select ops_summary()::text')::json ->> 'today_n')::int = 1, 'A6. su resumen cuenta solo lo suyo');

-- ---------- Proveedor (la operación): todas las reservas, con toda la información ----------
select pg_temp.ok(pg_temp.q(:'oper', 'select count(*)::text from ops_bookings') = '4', 'O1. ve todas las reservas confirmadas, de cualquier empresa y de cualquier vendedor');
select pg_temp.ok(pg_temp.q(:'oper', format($$select holder_phone || '|' || payable_cop || '|' || paid_cop || '|' || balance_due_cop || '|' || advisor_name || '|' || provider_name || '|' || payment_status from ops_bookings where id = %L$$, :'s_adm'))
                  = '3001000001|400000|100000|300000|Admin RO|Operador X|partial', 'O2. con celular, valor, abonado, saldo, quién vendió, la empresa y el estado de pago');
select pg_temp.ok(pg_temp.q(:'oper', format($$select coalesce(hotel_name, lodging) from ops_bookings where id = %L$$, :'s_lau')) = 'Hotel L', 'O3. y el hotel de recogida');
select pg_temp.ok((pg_temp.q(:'oper', 'select ops_summary()::text')::json ->> 'to_collect_cop')::int = (pg_temp.q(:'adm', 'select ops_summary()::text')::json ->> 'to_collect_cop')::int
                  and (pg_temp.q(:'oper', 'select ops_summary()::text')::json ->> 'to_collect_cop')::int > 0, 'O4. su resumen trae lo mismo por cobrar que el del administrador');
select pg_temp.q(:'oper', format($$select report_manual_payment(%L, 100000, 'efectivo', now(), 'recibo 9')::text$$, :'s_ped')) as pay \gset
select pg_temp.ok((select status = 'pending_verification' and reported_by = :'oper' and amount_cop = 100000 from payments where id = :'pay'), 'O5. registra un abono en una reserva de otra empresa: queda por verificar');
select pg_temp.ok(pg_temp.q(:'oper', format($$select count(*)::text from ops_payments where booking_id = %L$$, :'s_ped')) = '1', 'O6. y ve los abonos');
select pg_temp.ok(pg_temp.err(:'oper', format($$select verify_payment(%L, true)$$, :'pay')) = 'forbidden', 'O7. pero no los verifica (eso es del administrador)');
select pg_temp.ok(pg_temp.err(:'oper', format($$select set_attendance(%L, 'attended')$$, :'s_adm')) is null, 'O8. marca la asistencia de cualquier reserva');
select pg_temp.q(:'oper', format($$select report_change(%L, 'other', 'Llegaron tarde')::text$$, :'s_lau')) as chg \gset
select pg_temp.ok(pg_temp.q(:'oper', 'select count(*)::text from my_changes') = '1' and pg_temp.q(:'oper', 'select reported_by_name from my_changes') = 'Operación RO', 'O9. reporta novedades y las ve');
select pg_temp.ok(pg_temp.q(:'laura', format($$select count(*)::text from my_changes where id = %L$$, :'chg')) = '1', 'O10. la asesora ve la novedad de SU venta aunque la haya reportado la operación');
select pg_temp.ok(pg_temp.q(:'pedro', 'select count(*)::text from my_changes') = '0', 'O11. otro asesor no');
select pg_temp.ok(pg_temp.err(:'oper', $$select create_manual_sale('call', 'X', 'Y', '3001000099', null, 'Tour', current_date, null, null, null, 1, 100000, 0, 0, null)$$) = 'forbidden', 'O12. no vende');
select pg_temp.ok(pg_temp.err(:'oper', format($$select admin_update_booking(%L, '{"discount_cop":1000}', 'no puedo cambiar')$$, :'s_adm')) like '%forbidden%', 'O13. ni cambia valores');

-- ---------- Potenciales: el asesor, solo los suyos ----------
select (upsert_superchat_prospect('ct_ro1', 'Pot Admin', '+573002000001', null, 'Velero', current_date + 10, 2, null, null)->>'id') as p_adm \gset
select (upsert_superchat_prospect('ct_ro2', 'Pot Laura', '+573002000002', null, 'Velero', current_date + 10, 2, null, null)->>'id') as p_lau \gset
select (upsert_superchat_prospect('ct_ro3', 'Pot Libre', '+573002000003', null, 'Velero', current_date + 10, 2, null, null)->>'id') as p_free \gset
update prospects set owner_id = :'adm' where id = :'p_adm';
update prospects set owner_id = :'laura' where id = :'p_lau';
select pg_temp.ok(pg_temp.q(:'laura', 'select string_agg(holder_name, '','') from prospects') = 'Pot Laura', 'P1. Laura solo ve el potencial que tiene asignado');
select pg_temp.ok(pg_temp.q(:'adm', 'select count(*)::text from prospects') = '3', 'P2. el administrador ve todos (también los sin dueño)');
select pg_temp.ok(pg_temp.q(:'oper', 'select count(*)::text from prospects') = '0', 'P3. el proveedor no ve potenciales');
select pg_temp.ok(pg_temp.err(:'laura', format($$select prospect_followup(%L, current_date + 1, 'x')$$, :'p_adm')) = 'prospect_not_yours', 'P4. no atiende uno del administrador');
select pg_temp.ok(pg_temp.err(:'laura', format($$select mark_prospect_lost(%L, 'precio')$$, :'p_adm')) = 'prospect_not_yours', 'P5. ni lo marca perdido');
select pg_temp.ok(pg_temp.err(:'laura', format('select take_prospect(%L)', :'p_free')) = 'prospect_not_yours', 'P6. ni toma uno sin dueño');
select pg_temp.ok(pg_temp.err(:'pedro', format($$select update_prospect(%L, '{"plan":"Otro"}'::jsonb)$$, :'p_lau')) = 'prospect_not_yours', 'P7. ni otro asesor toca el de Laura');
select pg_temp.ok(pg_temp.err(:'laura', format($$select prospect_followup(%L, current_date + 1, 'le escribí')$$, :'p_lau')) is null, 'P8. el suyo sí');

-- ---------- Cotizaciones: el asesor, solo las que creó ----------
select pg_temp.q(:'adm', format('select save_quote(null, %L::jsonb)::text', pg_temp.quote('{"phone": "3003000001", "first_name": "Coti Admin"}'))) as q_adm \gset
select pg_temp.q(:'laura', format('select save_quote(null, %L::jsonb)::text', pg_temp.quote('{"phone": "3003000002", "first_name": "Coti Laura"}'))) as q_lau \gset
select pg_temp.ok(pg_temp.q(:'laura', 'select string_agg(first_name, '','') from quotes') = 'Coti Laura'
                  and pg_temp.q(:'laura', 'select count(distinct quote_id)::text from quote_items') = '1', 'Q1. Laura solo ve su cotización (y sus productos)');
select pg_temp.ok(pg_temp.q(:'adm', 'select count(*)::text from quotes') = '2', 'Q2. el administrador ve todas');
select pg_temp.ok(pg_temp.err(:'laura', format($$select cancel_quote(%L, 'no es mía')$$, :'q_adm')) = 'quote_not_yours', 'Q3. no anula una del administrador');
select pg_temp.ok(pg_temp.err(:'laura', format($$select mark_quote_sent(%L)$$, :'q_adm')) = 'quote_not_yours', 'Q4. ni la marca enviada');
select pg_temp.ok(pg_temp.err(:'laura', format('select save_quote(%L, %L::jsonb)', :'q_adm', pg_temp.quote('{"phone": "3003000001", "first_name": "Cambiada"}'))) = 'quote_not_yours', 'Q5. ni la edita');
select pg_temp.ok((select first_name from quotes where id = :'q_adm') = 'Coti Admin', 'Q5b. (sigue igual)');
select pg_temp.ok(pg_temp.err(:'laura', format('select link_prospect(%L, %L)', :'p_adm', :'q_lau')) = 'prospect_not_yours', 'Q6. ni cuelga la suya de un potencial ajeno');
select pg_temp.ok(pg_temp.err(:'laura', format('select link_prospect(%L, %L)', :'p_lau', :'q_lau')) is null, 'Q7. del suyo sí');
select coalesce(pg_temp.err(:'laura', format($$select delete_quote(%L, 'ya no la necesita')$$, :'q_lau')), 'sin error') as q8 \gset
select pg_temp.ok(:'q8' = 'sin error' and (select count(*) from quotes where id = :'q_lau') = 0 and (select count(*) from quote_items where quote_id = :'q_lau') = 0, 'Q8. borra la suya (con sus productos)');
select pg_temp.ok(pg_temp.q(:'oper', 'select count(*)::text from quotes') = '0', 'Q9. el proveedor no ve cotizaciones');

-- ---------- «Sin pagar» de la web: solo el administrador ----------
insert into booking_leads (id, items, holder_name, holder_email, holder_phone, summary, total_cop)
values ('f4000000-0000-0000-0000-000000000001', '[{"x":1}]', 'Web Sin Pagar', 'sp@x.co', '3004000001', 'Cabalgata', 130000);
select pg_temp.ok(pg_temp.q(:'laura', 'select count(*)::text from booking_leads') = '0' and pg_temp.q(:'adm', 'select count(*)::text from booking_leads') = '1', 'L1. el asesor no ve «Sin pagar»; el administrador sí');
select pg_temp.ok(pg_temp.err(:'laura', $$select set_lead_status('f4000000-0000-0000-0000-000000000001', 'contacted')$$) = 'forbidden', 'L2. ni lo atiende');

-- ---------- Clientes y «Hoy» ----------
select pg_temp.ok(pg_temp.q(:'laura', 'select string_agg(phone_key, '','' order by phone_key) from customers_panel') = '3001000002,3002000002', 'C1. Laura ve solo sus clientes: su venta y su potencial');
select pg_temp.ok(pg_temp.q(:'laura', 'select (crm_today() -> ''counts'')::text')::jsonb @> '{"fresh": 0, "leads": 0}'::jsonb, 'C2. en «Hoy» no le salen los sin dueño ni «Sin pagar»');
select pg_temp.ok((pg_temp.q(:'adm', 'select (crm_today() -> ''counts'')::text')::jsonb ->> 'fresh')::int = 1, 'C3. al administrador sí');

-- ---------- Lo que hace el sistema por su cuenta sigue funcionando ----------
-- Pedro le vende a un celular que tenía un potencial del administrador: la venta sale y el potencial se cierra solo (sigue del administrador).
select pg_temp.q(:'pedro', $$select create_manual_sale('whatsapp', 'Pot', 'Admin', '3002000001', null, 'Velero', current_date + 10, null, null, null, 2, 300000, 0, 0, null)::text$$) as s_close \gset
select pg_temp.ok((select status = 'won' and owner_id = :'adm' from prospects where id = :'p_adm') and :'s_close' is not null, 'S1. la venta de un asesor cierra el potencial de ese celular aunque no sea suyo (lo hace el sistema)');

\echo '=== roles_seller_operations_scenarios: OK ==='
