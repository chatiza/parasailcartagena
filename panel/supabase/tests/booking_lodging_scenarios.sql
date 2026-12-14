-- Pruebas de CAMBIAR EL HOTEL de una reserva (directo, y en las otras reservas del mismo cliente) contra Postgres real.
-- Ejecutar con supabase/tests/run.sh.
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

-- ---------- Datos base ----------
\set adm '9c000000-0000-0000-0000-000000000001'
\set laura '9c000000-0000-0000-0000-000000000002'
\set pedro '9c000000-0000-0000-0000-000000000003'
\set oper '9c000000-0000-0000-0000-000000000004'
\set prov '9c000000-0000-0000-0000-0000000000a1'
insert into auth.users (id, email) values (:'adm', 'hl-admin@x.co'), (:'laura', 'hl-laura@x.co'), (:'pedro', 'hl-pedro@x.co'), (:'oper', 'hl-oper@x.co');
insert into providers (id, name) values (:'prov', 'Operador HL');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin HL'), (:'laura', 'advisor', 'Laura HL'), (:'pedro', 'advisor', 'Pedro HL');
insert into staff (user_id, role, full_name, provider_id) values (:'oper', 'provider', 'Operación HL', :'prov');

-- Laura le vende dos productos a Ana (mismo celular, escrito distinto); Pedro le vende un tercero. Otra clienta con otro celular.
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Ana', 'HL', '+57 300 111 2233', null, 'Cabalgata', current_date + 3, '17:00', null, null, 2, 260000, 0, 0, null)$$) as a1 \gset
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Ana', 'HL', '3001112233', null, 'Velero', current_date + 4, '09:00', null, null, 2, 400000, 0, 0, null)$$) as a2 \gset
select pg_temp.q(:'pedro', $$select create_manual_sale('whatsapp', 'Ana', 'HL', '573001112233', null, 'Paddle', current_date + 5, '18:00', null, null, 2, 300000, 0, 0, null)$$) as a3 \gset
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Bea', 'HL', '3109998877', null, 'Cabalgata', current_date + 3, '17:00', null, null, 1, 130000, 0, 0, null)$$) as b1 \gset
-- De Ana también: una que ya pasó y una cancelada (esas no se tocan).
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Ana', 'HL', '3001112233', null, 'Tour', current_date + 6, '08:00', null, null, 2, 200000, 0, 0, null)$$) as a4 \gset
update bookings set date = current_date - 2 where id = :'a4';
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Ana', 'HL', '3001112233', null, 'Kayak', current_date + 7, '08:00', null, null, 2, 200000, 0, 0, null)$$) as a5 \gset
update bookings set booking_status = 'cancelled', cancel_reason = 'prueba' where id = :'a5';
update bookings set lodging = 'Hotel Viejo' where id in (:'a1', :'a2', :'a3', :'a4', :'a5', :'b1');

-- ---------- Qué otras reservas se cambiarían ----------
select pg_temp.ok(pg_temp.q(:'adm', format($$select jsonb_array_length(booking_lodging_siblings(%L))$$, :'a1')) = '2', 'S1. administrador: las otras dos próximas de Ana (la pasada, la cancelada y la de Bea no)');
select pg_temp.ok(pg_temp.q(:'laura', format($$select jsonb_array_length(booking_lodging_siblings(%L))$$, :'a1')) = '1', 'S2. la asesora solo ve su otra venta a Ana (no la de Pedro)');
select pg_temp.ok(pg_temp.q(:'oper', format($$select jsonb_array_length(booking_lodging_siblings(%L))$$, :'a1')) = '2', 'S3. la operación ve todas las de Ana');
select pg_temp.ok(pg_temp.err(:'pedro', format($$select booking_lodging_siblings(%L)$$, :'a1')) like '%forbidden%', 'S4. Pedro no consulta una venta de Laura');

-- ---------- Cambiar ----------
select pg_temp.ok(pg_temp.err(:'laura', format($$select set_booking_lodging(%L, ' x ')$$, :'a1')) like '%invalid_lodging%', 'C1. un hotel de menos de 2 letras se rechaza');
select pg_temp.ok(pg_temp.err(:'pedro', format($$select set_booking_lodging(%L, 'Hotel Nuevo')$$, :'a1')) like '%forbidden%', 'C2. un asesor no cambia la venta de otro');
select pg_temp.ok((select count(*) from bookings where lodging = 'Hotel Viejo') = 6, 'C2b. los intentos rechazados no cambiaron nada');

select pg_temp.ok(pg_temp.q(:'laura', format($$select cardinality(set_booking_lodging(%L, '  Hotel   Decameron  ', false))$$, :'a1')) = '1', 'C3. solo esta reserva: cambia una');
select pg_temp.ok((select lodging from bookings where id = :'a1') = 'Hotel Decameron', 'C3b. queda sin espacios de más');
select pg_temp.ok((select lodging from bookings where id = :'a2') = 'Hotel Viejo', 'C3c. la otra reserva de Ana no se tocó');

select pg_temp.ok(pg_temp.q(:'laura', format($$select cardinality(set_booking_lodging(%L, 'Hotel Sunrise'))$$, :'a1')) = '2', 'C4. la asesora con «también las otras»: cambia la suya y su otra venta a Ana');
select pg_temp.ok((select lodging from bookings where id = :'a2') = 'Hotel Sunrise' and (select lodging from bookings where id = :'a3') = 'Hotel Viejo', 'C4b. la venta de Pedro quedó igual');

select pg_temp.ok(pg_temp.q(:'adm', format($$select cardinality(set_booking_lodging(%L, 'Hotel Casablanca'))$$, :'a2')) = '3', 'C5. el administrador cambia las tres próximas de Ana de una vez');
select pg_temp.ok((select count(*) from bookings where id in (:'a1', :'a2', :'a3') and lodging = 'Hotel Casablanca') = 3, 'C5b. las tres quedaron con el hotel nuevo');
select pg_temp.ok((select lodging from bookings where id = :'a4') = 'Hotel Viejo' and (select lodging from bookings where id = :'a5') = 'Hotel Viejo' and (select lodging from bookings where id = :'b1') = 'Hotel Viejo', 'C5c. la pasada, la cancelada y la de otra clienta no se tocan');
select pg_temp.ok(pg_temp.q(:'oper', format($$select cardinality(set_booking_lodging(%L, 'Hotel Casablanca'))$$, :'a3')) = '0', 'C6. si ya tenían ese hotel no cambia nada (devuelve vacío)');
select pg_temp.ok(pg_temp.q(:'oper', format($$select cardinality(set_booking_lodging(%L, 'Posada Miss Trinie'))$$, :'a3')) = '3', 'C7. la operación también lo cambia');

select pg_temp.ok(pg_temp.err(:'adm', format($$select set_booking_lodging(%L, 'Hotel Nuevo')$$, :'a5')) like '%booking_cancelled%', 'C8. una reserva cancelada no se cambia');

-- ---------- Misma compra (cotización de varios productos) con celulares distintos: también se arrastra ----------
update bookings set group_id = :'b1', holder_phone = '3205550000' where id = :'b1';
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Bea', 'HL', '3205551111', null, 'Velero', current_date + 4, '09:00', null, null, 1, 200000, 0, 0, null)$$) as b2 \gset
update bookings set group_id = :'b1' where id = :'b2';
select pg_temp.ok(pg_temp.q(:'laura', format($$select cardinality(set_booking_lodging(%L, 'Hotel Bahía'))$$, :'b1')) = '2', 'G1. las reservas de la misma compra cambian juntas aunque el celular sea otro');

-- ---------- Auditoría ----------
select pg_temp.ok(exists (select 1 from audit_log where table_name = 'bookings' and record_id = :'a2' and new_values ? 'lodging' and reason = 'Cambio de hotel / recogida'), 'A1. queda en el historial de la reserva con su motivo');

-- ---------- Nadie más ----------
select pg_temp.ok(pg_temp.err(null, format($$select set_booking_lodging(%L, 'Hotel X')$$, :'a1')) is not null, 'N1. sin sesión no se puede');

select 'BOOKING_LODGING OK';
