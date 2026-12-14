-- Pruebas de la VENTA CRUZADA AUTOMÁTICA (parte B): quiénes califican cada día (en Cartagena, actividad hace N días, sin otra comprada, no se
-- van hoy, una vez por viaje), permisos y ajustes. Contra Postgres real (supabase/tests/run.sh). Autónomo.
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

\set adm 'a1000000-0000-0000-0000-000000000001'
\set asesor 'a1000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'acs-admin@x.co'), (:'asesor', 'acs-asesor@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin ACS'), (:'asesor', 'advisor', 'Laura Asesora');
select current_date as hoy \gset

create or replace function pg_temp.sale(phone text, d date) returns uuid language plpgsql as $$
declare v text;
begin
  v := pg_temp.q('a1000000-0000-0000-0000-000000000002', format($s$select create_manual_sale('whatsapp', 'Cliente', 'Prueba', %L, null, 'Parasail', %L::date, '17:00', null, null, 1, 130000, 0, 0, null, null, 'us', 1, 0)::text$s$, phone, d));
  return v::uuid;
end $$;
create or replace function pg_temp.stay(phone text, d date) returns void language plpgsql as $$
begin perform pg_temp.q('a1000000-0000-0000-0000-000000000002', format($s$select set_customer_stay(%L, null, %L::date)::text$s$, phone, d)); end $$;
create or replace function pg_temp.cands(d int) returns text language sql as $$
  select coalesce(string_agg(phone_key, ',' order by phone_key), '') from auto_cross_sell_candidates(d)
$$;

-- Eva: actividad ayer, se va en 3 días → sí.
select pg_temp.sale('3200000001', :'hoy'::date - 1);
select pg_temp.stay('3200000001', :'hoy'::date + 3);
-- Max: actividad ayer y otra mañana → no (ya tiene plan).
select pg_temp.sale('3200000002', :'hoy'::date - 1);
select pg_temp.sale('3200000002', :'hoy'::date + 1);
-- Leo: actividad ayer, se va HOY → no.
select pg_temp.sale('3200000003', :'hoy'::date - 1);
select pg_temp.stay('3200000003', :'hoy');
-- Sol: actividad antier → no con 1 día, sí con 2.
select pg_temp.sale('3200000004', :'hoy'::date - 2);
-- Rita: actividad ayer y sin fecha de salida (llegó ayer) → sí.
select pg_temp.sale('3200000005', :'hoy'::date - 1);
-- Tom: llegó hace 10 días (potencial), actividad ayer, sin salida → ya no se sabe si sigue en Cartagena → no.
select upsert_superchat_prospect('ct_acs1', 'Tom Ruiz', '+573200000006', null, 'Parasail', :'hoy'::date - 10, 2, null, null) is not null;
select pg_temp.sale('3200000006', :'hoy'::date - 1);
-- Ana: actividad ayer pero su compra se anuló → no.
select pg_temp.sale('3200000007', :'hoy'::date - 1) as anulada \gset
update bookings set booking_status = 'cancelled' where id = :'anulada';

select pg_temp.ok(pg_temp.q(:'adm', 'select pg_temp.cands(1)') = '3200000001,3200000005', 'A1. califican: en Cartagena, actividad ayer, sin otra comprada y no se van hoy');
select pg_temp.ok(pg_temp.q(:'adm', 'select pg_temp.cands(2)') = '3200000004', 'A2. con «2 días después», el de la actividad de antier');
select pg_temp.ok((select phone from auto_cross_sell_candidates(1) where phone_key = '3200000001') = '+573200000001', 'A3. con su celular en E.164 (el de Campañas)');
-- Una vez por viaje.
insert into auto_cross_sell_sent (phone_key, trip_from) select phone_key, stay_from from customers where phone_key = '3200000001';
select pg_temp.ok(pg_temp.q(:'adm', 'select pg_temp.cands(1)') = '3200000005', 'A4. a quien ya le llegó en este viaje no se le repite');

-- ---------- Permisos ----------
select pg_temp.ok(pg_temp.q(:'asesor', 'select pg_temp.cands(1)') = '', 'P1. el asesor no ve candidatos');
select pg_temp.ok(pg_temp.q(:'asesor', 'select count(*)::text from auto_cross_sell') = '0', 'P2. ni los ajustes');
select pg_temp.ok(pg_temp.q(:'adm', 'select count(*)::text from auto_cross_sell') = '1', 'P3. el administrador sí (una sola fila)');
select pg_temp.ok(pg_temp.err(:'asesor', $$insert into auto_cross_sell_sent (phone_key, trip_from) values ('3209999999', current_date)$$) like 'permission denied%', 'P4. nadie del panel escribe el registro');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into auto_cross_sell_sent (phone_key, trip_from) values ('3209999999', current_date)$$) like 'permission denied%', 'P5. ni el administrador (solo el servidor)');

-- ---------- Ajustes ----------
select pg_temp.ok((select not enabled and send_hour = 10 and days_after = 1 and consent = 'yes' from auto_cross_sell), 'S1. viene APAGADA, a las 10 a. m., al día siguiente y solo con autorización');
select pg_temp.ok(pg_temp.err(:'adm', 'update auto_cross_sell set enabled = true') like '%auto_cross_sell_ready%', 'S2. no se enciende sin plantilla');
select pg_temp.q(:'adm', $$update auto_cross_sell set enabled = true, template_id = 'tn_cruzada', send_hour = 11 returning send_hour::text$$);
select pg_temp.ok((select enabled and template_id = 'tn_cruzada' from auto_cross_sell), 'S3. el administrador la enciende con plantilla');
select pg_temp.ok(pg_temp.err(:'adm', 'update auto_cross_sell set send_hour = 23') like '%check%', 'S4. hora entre 6 a. m. y 8 p. m.');
select pg_temp.ok((select count(*) from audit_log where table_name = 'auto_cross_sell') >= 1, 'S5. los cambios quedan en Auditoría');
select pg_temp.q(:'asesor', 'update auto_cross_sell set enabled = false returning 1') as nada \gset
select pg_temp.ok((select enabled from auto_cross_sell), 'S6. el asesor no la apaga');

\echo '=== auto_cross_sell_scenarios: OK ==='
