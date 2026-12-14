-- Pruebas del PASO 9 del CRM (RECOMPRA AUTOMÁTICA): quiénes califican cada día (viajaron hace un año, a `lead_days` del aniversario,
-- no volvieron ni tienen algo a futuro, uno al año), el código de referido que se les crea al armar la campaña, permisos y ajustes.
-- Contra Postgres real (supabase/tests/run.sh). Autónomo.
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

-- Una venta registrada directo en la base.
create or replace function pg_temp.sale(name text, phone text, d date, plan text default 'Cabalgata', st text default 'confirmed', att text default 'pending') returns uuid language sql as
$$ insert into bookings (experience_id, date, slot_id, duration_id, adults, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging,
                         status, booking_status, attendance_status, plan_name, source)
   values ('otro', d, 'manual', 'manual', 2, 200000, 0, name, '', phone, '', 'paid', st, att, plan, 'manual') returning id $$;
create or replace function pg_temp.cands(d int default 45) returns text language sql as $$
  select coalesce(string_agg(phone_key, ',' order by phone_key), '') from auto_rebuy_candidates(d)
$$;

\set adm 'a9000000-0000-0000-0000-000000000001'
\set asesor 'a9000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'rb-admin@x.co'), (:'asesor', 'rb-asesor@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin RB'), (:'asesor', 'advisor', 'Laura Asesora');
-- El aniversario que toca hoy con 45 días de anticipación: hace un año + 45 días.
select (bogota_date(now()) + 45 - interval '1 year')::date as hi \gset

-- sí
select pg_temp.sale('Ana Ruiz', '+573200000001', :'hi'::date) is not null as _ \gset
-- sí (se recupera un día no armado)
select pg_temp.sale('Beto Gil', '+573200000002', :'hi'::date - 3) is not null as _ \gset
-- no: ya pasó su ventana
select pg_temp.sale('Caro Paz', '+573200000003', :'hi'::date - 7) is not null as _ \gset
select pg_temp.sale('Dani Sol', '+573200000004', :'hi'::date) is not null as _ \gset
-- no: volvió después
select pg_temp.sale('Dani Sol', '+573200000004', :'hi'::date + 60) is not null as _ \gset
select pg_temp.sale('Eli Mar', '+573200000005', :'hi'::date) is not null as _ \gset
-- no: ya tiene algo comprado
select pg_temp.sale('Eli Mar', '+573200000005', bogota_date(now()) + 10) is not null as _ \gset
-- no todavía (mañana)
select pg_temp.sale('Fer Luz', '+573200000006', :'hi'::date + 1) is not null as _ \gset
-- no: no asistió
select pg_temp.sale('Gabi Rio', '+573200000007', :'hi'::date, 'Cabalgata', 'completed', 'no_show') is not null as _ \gset
-- no: anulada
select pg_temp.sale('Hugo Cal', '+573200000008', :'hi'::date, 'Cabalgata', 'cancelled') is not null as _ \gset
select pg_temp.sale('Iván Paz', '+573200000009', :'hi'::date - 1, 'Velero al amanecer') is not null as _ \gset
-- sí: un mismo viaje, dos planes
select pg_temp.sale('Iván Paz', '+573200000009', :'hi'::date + 2, 'Paddle nocturno') is not null as _ \gset
-- no: ya se le escribió hace 100 días
select pg_temp.sale('Jose Ruiz', '+573200000010', :'hi'::date) is not null as _ \gset
insert into auto_rebuy_sent (phone_key, sent_on, trip_from) values ('3200000010', bogota_date(now()) - 100, :'hi'::date - 365);
-- sí: se le escribió hace 310 días
select pg_temp.sale('Kim Lee', '+573200000011', :'hi'::date) is not null as _ \gset
insert into auto_rebuy_sent (phone_key, sent_on, trip_from) values ('3200000011', bogota_date(now()) - 310, :'hi'::date - 365);

-- ---------- Quiénes ----------
select pg_temp.ok(pg_temp.cands() = '3200000001,3200000002,3200000009,3200000011',
  'C1. viajaron hace un año (a 45 días del aniversario) y no han vuelto: ' || pg_temp.cands());
select pg_temp.ok((select plan = 'Cabalgata' and phone = '+573200000001' and name = 'Ana Ruiz' and trip_from = :'hi'::date and referral_code is null
                     and trip_month = (array['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'])[extract(month from :'hi'::date)::int]
                     from auto_rebuy_candidates(45) where phone_key = '3200000001'), 'C2. con su experiencia, el mes del viaje y su celular para WhatsApp');
select pg_temp.ok((select plan from auto_rebuy_candidates(45) where phone_key = '3200000009') = 'Paddle nocturno, Velero al amanecer'
  and (select trip_from from auto_rebuy_candidates(45) where phone_key = '3200000009') = :'hi'::date - 1, 'C3. un viaje con dos planes: los dos, desde el primer día');
select pg_temp.ok(pg_temp.cands(30) = '' and pg_temp.cands(200) = pg_temp.cands(90), 'C4. otra anticipación, otra ventana (y no pasa de 90 días)');
select pg_temp.ok(pg_temp.q(:'asesor', 'select count(*)::text from auto_rebuy_candidates(45)') = '0'
  and pg_temp.q(:'adm', 'select count(*)::text from auto_rebuy_candidates(45)') = '4', 'C5. la lista es del administrador (y del servidor)');

-- ---------- El código de referido de cada uno ----------
select pg_temp.ok(pg_temp.err(:'adm', 'select auto_rebuy_prepare_codes(45)') like 'permission denied%', 'R1. crear los códigos es solo del servidor');
select pg_temp.ok(auto_rebuy_prepare_codes(45) = 0 and not exists (select 1 from referral_codes), 'R2. con Referidos apagado no crea nada');
update referral_settings set enabled = true;
insert into referral_codes (code, phone_key, phone, name, source) values ('BETOXY2', '3200000002', '+573200000002', 'Beto Gil', 'staff');
select pg_temp.ok(auto_rebuy_prepare_codes(45) = 3, 'R3. encendido: crea el de los que no tienen (Beto ya tenía)');
select pg_temp.ok((select string_agg(phone_key || ':' || source, ',' order by phone_key) from referral_codes)
  = '3200000001:rebuy,3200000002:staff,3200000009:rebuy,3200000011:rebuy', 'R4. quedan marcados como de la recompra');
select pg_temp.ok((select bool_and(referral_code is not null) from auto_rebuy_candidates(45))
  and (select referral_code from auto_rebuy_candidates(45) where phone_key = '3200000001') ~ '^ANA[2-9A-HJ-NP-Z]{3}$'
  and (select referral_code from auto_rebuy_candidates(45) where phone_key = '3200000002') = 'BETOXY2', 'R5. la lista ya trae el código de cada uno');
select pg_temp.ok(auto_rebuy_prepare_codes(45) = 0, 'R6. otra vez: nada nuevo');
update referral_codes set active = false where phone_key = '3200000009';
select pg_temp.ok((select referral_code from auto_rebuy_candidates(45) where phone_key = '3200000009') is null and auto_rebuy_prepare_codes(45) = 1
  and (select count(*) from referral_codes where phone_key = '3200000009') = 1, 'R7. un código desactivado no se usa ni se reemplaza');

-- ---------- Uno al año ----------
insert into auto_rebuy_sent (phone_key, sent_on, trip_from) values ('3200000001', bogota_date(now()), :'hi'::date);
select pg_temp.ok(pg_temp.cands() = '3200000002,3200000009,3200000011', 'U1. a quien ya se le escribió hoy no vuelve a salir');

-- ---------- Ajustes ----------
select pg_temp.ok((select not enabled and lead_days = 45 and send_hour = 10 and consent = 'yes' from auto_rebuy), 'A1. nace apagada: 45 días antes, 10 a. m., solo quien autorizó');
select pg_temp.ok(pg_temp.err(:'adm', 'update auto_rebuy set enabled = true') like '%auto_rebuy_ready%', 'A2. no se enciende sin plantilla');
select pg_temp.ok(pg_temp.err(:'adm', 'update auto_rebuy set lead_days = 10') like '%lead_days%', 'A3. la anticipación va de 15 a 90 días');
select coalesce(pg_temp.err(:'adm', $$update auto_rebuy set template_id = 'tn_vuelve', enabled = true, lead_days = 60$$), 'sin error') as a4 \gset
select pg_temp.ok(:'a4' = 'sin error' and (select enabled and lead_days = 60 from auto_rebuy), 'A4. el administrador la configura');
select pg_temp.ok(exists (select 1 from audit_log where table_name = 'auto_rebuy'), 'A5. queda en Auditoría');
update auto_rebuy set enabled = false, template_id = null, lead_days = 45;
select coalesce(pg_temp.err(:'asesor', $$update auto_rebuy set lead_days = 30$$), 'sin error') as a6 \gset
select pg_temp.ok(:'a6' = 'sin error' and (select lead_days from auto_rebuy) = 45, 'A6. el asesor no la cambia (no ve la fila)');
select pg_temp.ok(pg_temp.q(:'asesor', 'select count(*)::text from auto_rebuy_sent') = '0' and pg_temp.q(:'adm', 'select count(*)::text from auto_rebuy_sent') = '3',
  'A7. el registro de envíos es del administrador');
create or replace function pg_temp.anon(sql text) returns text language plpgsql as
$$ declare m text; begin set local role anon; begin execute sql; exception when others then m := sqlerrm; end; reset role; return m; end $$;
select pg_temp.ok(pg_temp.anon('select * from auto_rebuy_candidates(45)') like 'permission denied%' and pg_temp.anon('select * from auto_rebuy') like 'permission denied%',
  'A8. la web pública no ve nada');
