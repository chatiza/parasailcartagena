-- Pruebas de «Vender desde un potencial» (Reservas → Potenciales → Vender): la venta manual o la cotización hecha desde la tarjeta queda
-- enlazada al potencial por su id (link_prospect) y la cotización vendida lo cierra sola. Contra Postgres real (supabase/tests/run.sh).
-- Autónomo: crea sus propias cuentas y datos. Falla (ON_ERROR_STOP) en la primera aserción rota.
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

\set adm 'd0000000-0000-0000-0000-000000000001'
\set asesor 'd0000000-0000-0000-0000-000000000002'
\set otro 'd0000000-0000-0000-0000-000000000003'
\set prov 'd0000000-0000-0000-0000-0000000000a1'
\set provuser 'd0000000-0000-0000-0000-000000000004'
insert into auth.users (id, email) values (:'adm', 'ps-admin@x.co'), (:'asesor', 'ps-asesor@x.co'), (:'otro', 'ps-otro@x.co'), (:'provuser', 'ps-prov@x.co');
insert into providers (id, name) values (:'prov', 'Proveedor PS');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin PS'), (:'asesor', 'advisor', 'Laura Asesora'), (:'otro', 'advisor', 'Otro Asesor');
insert into staff (user_id, role, full_name, provider_id) values (:'provuser', 'provider', 'Prov PS', :'prov');
-- El producto Parasail lo siembra la base inactivo y sin precio (la tarifa real la pone el administrador): para la prueba se activa con un precio.
select id as cab from sale_products where experience_id = 'parasail' limit 1 \gset
update sale_products set active = true, price_cop = 130000, times = '{05:00,17:00}' where id = :'cab';

-- Potenciales de Superchat. Luis no tiene celular (solo usuario de WhatsApp): el cierre por celular de siempre nunca lo encontraría.
select (upsert_superchat_prospect('ct_ps1', 'Luis Gómez', '', '@luisg', 'Parasail', current_date + 20, 3, null, null)->>'id') as p1 \gset
select (upsert_superchat_prospect('ct_ps2', 'Ana Pérez', '+573001112233', null, 'Parasail', current_date + 15, 2, null, null)->>'id') as p2 \gset
select (upsert_superchat_prospect('ct_ps3', 'Eva Ruiz', '+573004445566', null, 'Parasail', current_date + 15, 2, null, null)->>'id') as p3 \gset
select (upsert_superchat_prospect('ct_ps4', 'Mia Toro', '+573007778899', null, 'Parasail', current_date + 15, 2, null, null)->>'id') as p4 \gset
-- (Superchat se los asignó a la asesora: el asesor solo atiende los suyos.)
update prospects set owner_id = :'asesor' where id in (:'p1', :'p2', :'p3', :'p4');

-- ---------- Venta manual desde el potencial ----------
-- El asesor registra la venta con el celular que el cliente le dio por WhatsApp (el potencial no lo tenía).
select pg_temp.q(:'asesor', format($$select create_manual_sale('whatsapp', 'Luis', 'Gómez', '3118889900', %L, null, current_date + 20, '17:00', null, null, 3, 390000, 0, 0, null, null, 'us', 3, 0)$$, :'cab')) as s1 \gset
select pg_temp.ok((select status from prospects where id = :'p1') = 'open', 'V1. sin enlace, el cierre por celular no encuentra a Luis (no tenía celular)');

select pg_temp.ok(pg_temp.err(:'otro', format('select link_prospect(%L, null, %L)', :'p1', :'s1')) = 'forbidden', 'V2. otro asesor no enlaza una venta que no es suya');
select pg_temp.ok(pg_temp.err(:'provuser', format('select link_prospect(%L, null, %L)', :'p1', :'s1')) = 'forbidden', 'V3. el proveedor no enlaza');
select pg_temp.ok(pg_temp.err(:'asesor', format('select link_prospect(%L)', :'p1')) = 'invalid_data', 'V4. hace falta la venta o la cotización');
select pg_temp.ok(pg_temp.err(:'asesor', format('select link_prospect(%L, %L, %L)', :'p1', :'s1', :'s1')) = 'invalid_data', 'V5. no las dos a la vez');
select pg_temp.ok(pg_temp.err(:'asesor', format('select link_prospect(%L, null, %L)', gen_random_uuid(), :'s1')) = 'not_found', 'V6. potencial que no existe');
select pg_temp.ok(pg_temp.err(:'asesor', format('select link_prospect(%L, null, %L)', :'p1', gen_random_uuid())) = 'not_found', 'V7. venta que no existe');

select pg_temp.q(:'asesor', format('select link_prospect(%L, null, %L)::text', :'p1', :'s1'));
select pg_temp.ok((select status = 'won' and booking_id = :'s1'::uuid and closed_at is not null from prospects where id = :'p1'), 'V8. el potencial pasa a Vendido con esa reserva');
-- Enlazar otra vez no cambia la fecha de cierre.
select closed_at as c1 from prospects where id = :'p1' \gset
select pg_temp.q(:'asesor', format('select link_prospect(%L, null, %L)::text', :'p1', :'s1'));
select pg_temp.ok((select closed_at from prospects where id = :'p1') = :'c1'::timestamptz, 'V9. repetir el enlace no mueve la fecha de cierre');

-- Una venta anulada no cierra un potencial.
select pg_temp.q(:'asesor', format($$select create_manual_sale('call', 'Ana', 'Pérez', '3001112233', %L, null, current_date + 15, '17:00', null, null, 2, 260000, 0, 0, null, null, 'us', 2, 0)$$, :'cab')) as s2 \gset
update bookings set booking_status = 'cancelled' where id = :'s2';
select pg_temp.q(:'adm', format($$select set_prospect_status(%L, 'open')::text$$, :'p2'));
select pg_temp.ok(pg_temp.err(:'asesor', format('select link_prospect(%L, null, %L)', :'p2', :'s2')) = 'not_a_sale', 'V10. una venta anulada no cuenta');
-- El administrador sí enlaza la venta de un asesor; y un potencial «Perdido» que termina comprando pasa a Vendido.
select pg_temp.q(:'asesor', format($$select create_manual_sale('call', 'Ana', 'Pérez', '3001112233', %L, null, current_date + 16, '17:00', null, null, 2, 260000, 0, 0, null, null, 'us', 2, 0)$$, :'cab')) as s3 \gset
select pg_temp.q(:'adm', format($$select set_prospect_status(%L, 'lost')::text$$, :'p2'));
select pg_temp.q(:'adm', format('select link_prospect(%L, null, %L)::text', :'p2', :'s3'));
select pg_temp.ok((select status = 'won' and booking_id = :'s3'::uuid from prospects where id = :'p2'), 'V11. el administrador enlaza; un perdido que compra pasa a Vendido');

-- ---------- Cotización desde el potencial ----------
-- Eva da otro celular al cotizar: el enlace es por id, no por celular.
select pg_temp.q(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object(
  'channel', 'whatsapp', 'first_name', 'Eva', 'last_name', 'Ruiz', 'phone', '3116667788', 'valid_until', (current_date + 7)::text,
  'items', jsonb_build_array(jsonb_build_object('product_id', :'cab', 'date', (current_date + 15)::text, 'start_time', '17:00', 'adults', 2, 'unit_price_cop', 130000))))) as q1 \gset
select pg_temp.ok(pg_temp.err(:'otro', format('select link_prospect(%L, %L)', :'p3', :'q1')) = 'forbidden', 'C1. otro asesor no enlaza una cotización que no es suya');
select pg_temp.q(:'asesor', format('select link_prospect(%L, %L)::text', :'p3', :'q1'));
select pg_temp.ok((select prospect_id from quotes where id = :'q1') = :'p3'::uuid, 'C2. la cotización queda enlazada al potencial');
select pg_temp.ok((select status from prospects where id = :'p3') = 'open', 'C3. cotizar no cierra el potencial: sigue en la agenda');
select pg_temp.ok(pg_temp.q(:'asesor', format('select count(*)::text from quotes where prospect_id = %L', :'p3')) = '1', 'C4. el asesor ve la cotización del potencial (la tarjeta la muestra)');

-- El cliente paga: al convertirse en venta, el potencial pasa solo a Vendido con la primera reserva.
select pg_temp.q(:'asesor', format('select convert_quote(%L, 0, null)::text', :'q1')) as b1 \gset
select pg_temp.ok((select status = 'won' and booking_id = :'b1'::uuid from prospects where id = :'p3'), 'C5. cotización vendida → potencial Vendido con su reserva');
select pg_temp.ok((select booking_id from prospects where id = :'p3') = (select group_id from quotes where id = :'q1'), 'C6. la reserva enlazada es la primera de la venta (group_id)');

-- Enlazar una cotización que ya se vendió: el potencial pasa a Vendido de una vez.
select pg_temp.q(:'adm', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object(
  'first_name', 'Mia', 'phone', '3125550000', 'valid_until', (current_date + 7)::text,
  'items', jsonb_build_array(jsonb_build_object('product_id', :'cab', 'date', (current_date + 15)::text, 'start_time', '05:00', 'adults', 2, 'unit_price_cop', 130000))))) as q2 \gset
select pg_temp.q(:'adm', format('select convert_quote(%L, 0, null)::text', :'q2')) as b2 \gset
select pg_temp.ok((select status from prospects where id = :'p4') = 'open', 'C7. otra persona (otro celular): Mia sigue abierta');
select pg_temp.q(:'adm', format('select link_prospect(%L, %L)::text', :'p4', :'q2'));
select pg_temp.ok((select status = 'won' and booking_id = :'b2'::uuid from prospects where id = :'p4'), 'C8. enlazar una cotización ya vendida cierra el potencial');

-- Una cotización vendida SIN potencial no toca ningún potencial ni falla.
select pg_temp.q(:'adm', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object(
  'first_name', 'Sin', 'phone', '3139990000', 'valid_until', (current_date + 7)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Traslado', 'per_person', false, 'date', (current_date + 15)::text, 'unit_price_cop', 50000))))) as q3 \gset
select pg_temp.q(:'adm', format('select convert_quote(%L, 0, null)::text', :'q3')) as b3 \gset
select pg_temp.ok((select status from quotes where id = :'q3') = 'sold' and (select count(*) from prospects where booking_id = :'b3'::uuid) = 0, 'C9. venta sin potencial: nada cambia');

\echo '=== prospect_sale_scenarios: OK ==='
