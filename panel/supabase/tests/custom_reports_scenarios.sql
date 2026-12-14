-- «Avisos WhatsApp → Reportes a la medida» (custom_reports, custom_report_recipients, custom_report_data) contra Postgres real: qué
-- cuenta cada reporte según sus productos, qué valores muestra, las próximas salidas con y sin cupos de aliados, que nunca salgan datos
-- personales ni el origen de una venta, las reglas de las tablas y los permisos. Ejecutar con supabase/tests/run.sh.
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

\set adm 'c0000000-0000-0000-0000-000000000001'
\set asesor 'c0000000-0000-0000-0000-000000000002'
\set aliado 'c0000000-0000-0000-0000-000000000003'
\set prov 'c0000000-0000-0000-0000-0000000000aa'
insert into auth.users (id, email) values (:'adm', 'cr-admin@x.co'), (:'asesor', 'cr-asesor@x.co'), (:'aliado', 'cr-aliado@x.co');
insert into staff (user_id, role, full_name, provider_id) values (:'adm', 'admin', 'Admin CR', null), (:'asesor', 'advisor', 'Asesora CR', null), (:'aliado', 'availability', 'Sara CR', null);

select public.bogota_date(now()) as hoy \gset

-- El operador del parasail cobra 20.000 por pasajero; el otro plan (experiencia «otro») no tiene proveedor (sin valor a pagar).
insert into providers (id, name) values (:'prov', 'Marine CR');
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values (:'prov', 'parasail', 'fixed_per_pax', 20000, current_date - 60);
update experience_providers set provider_id = :'prov' where experience_id = 'parasail';
-- La base trae las 4 salidas reales de Parasail (9:00, 11:00, 14:00 y 16:00, sin cupo); este escenario arma las suyas.
delete from inventory_turns where experience_id = 'parasail';
-- El parasail controla cupo: una salida a las 05:30 con 10 cupos (las reservas web sin hora caen en la única salida activa).
insert into inventory_turns (experience_id, turn, capacity) values ('parasail', '05:30', 10);

-- Una venta de HOY (fecha de venta) para una actividad dentro de `dias` días.
create or replace function pg_temp.venta(n int, exp text, slot text, dias int, adultos int, ninos int, total int, name text, status text default 'confirmed') returns void language plpgsql as
$$
declare bid uuid := ('c0b00000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
  values (bid, exp, current_date + dias, slot, 'h1', adultos, ninos, total, total / 5, name, 'cr@x.co', '+5730011199' || lpad(n::text, 2, '0'), 'Hotel Secreto CR', 'pending_payment');
  update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-CR-' || n, sale_channel = 'whatsapp' where bookings.id = bid;
  if status = 'cancelled' then update bookings set booking_status = 'cancelled' where bookings.id = bid; end if;
end $$;

select pg_temp.venta(1, 'parasail', 'morning',  2, 2, 0, 300000, 'Cliente Privado Uno');   -- sale en 2 días
select pg_temp.venta(2, 'parasail', 'morning',  2, 2, 1, 450000, 'Cliente Privado Dos');   -- misma salida: 3 pasajeros
select pg_temp.venta(3, 'otro',     'manual',   3, 2, 0, 260000, 'Cliente Privado Tres');  -- otro plan (no es una experiencia de la web)
select pg_temp.venta(4, 'parasail', 'morning', 20, 4, 0, 600000, 'Cliente Privado Cuatro'); -- se vendió hoy, pero sale en 20 días (fuera de «próximas»)
select pg_temp.venta(5, 'parasail', 'morning',  2, 5, 0, 999000, 'Cancelada CR', 'cancelled'); -- cancelada: no cuenta ni ocupa
update bookings set discount_cop = 50000 where id = 'c0b00000-0000-0000-0000-000000000001';

-- Cupos que registró el aliado (sin precio): 3 en la salida de las ventas 1 y 2, y 2 en otra salida donde Parasail Cartagena no vendió.
insert into inventory_movements (created_by, experience_id, activity_date, turn, units, kind, customer_name) values
  (:'aliado', 'parasail', current_date + 2, '05:30', 3, 'sale', 'Pasajero del Aliado'),
  (:'aliado', 'parasail', current_date + 4, '05:30', 2, 'sale', 'Otro del Aliado');

-- ============================================================================================================
-- A. El reporte del operador del parasail: solo parasail, sin valores
-- ============================================================================================================
select pg_temp.q(:'adm', $$insert into custom_reports (name, products) values ('Ventas de Parasail · Marine', '{parasail}') returning id$$) as rv \gset
select pg_temp.q(:'adm', format($$select custom_report_data(%L, %L)::text$$, :'rv', :'hoy'))::jsonb as a \gset

select pg_temp.ok((:'a'::jsonb #>> '{yesterday,sales}')::int = 3 and (:'a'::jsonb #>> '{yesterday,people}')::int = 9, 'A1. cuenta solo las ventas de parasail del día (3 ventas, 9 pasajeros): ni el otro plan ni la cancelada');
select pg_temp.ok(:'a'::jsonb #> '{yesterday,value}' = 'null'::jsonb and :'a'::jsonb #> '{month,value}' = 'null'::jsonb, 'A2. sin valores: la plata ni siquiera sale de la base');
select pg_temp.ok((select bool_and(d -> 'value' = 'null'::jsonb) from jsonb_array_elements(:'a'::jsonb -> 'by_day') d), 'A3. tampoco hay valores día por día');
select pg_temp.ok(jsonb_array_length(:'a'::jsonb -> 'by_product') = 1 and :'a'::jsonb #>> '{by_product,0,product}' = 'parasail', 'A4. por producto solo aparece el parasail');
select pg_temp.ok((:'a'::jsonb #>> '{month,sales}')::int = 3 and jsonb_array_length(:'a'::jsonb -> 'by_day') = (:'a'::jsonb ->> 'day_n')::int, 'A5. el mes va del día 1 al día informado');
select pg_temp.ok(:'a'::jsonb #>> '{report,name}' = 'Ventas de Parasail · Marine' and :'a'::jsonb #>> '{report,money}' = 'none', 'A6. el reporte trae su receta');

-- Próximas salidas: sin el bloque de ocupación solo se ve lo que vendió Parasail Cartagena.
select pg_temp.ok(jsonb_array_length(:'a'::jsonb -> 'upcoming') = 1, 'A7. próximas salidas: una (la de 20 días queda fuera de los 7 días y la del aliado no cuenta)');
select pg_temp.ok(:'a'::jsonb #>> '{upcoming,0,turn}' = '05:30' and (:'a'::jsonb #>> '{upcoming,0,sales}')::int = 2 and (:'a'::jsonb #>> '{upcoming,0,people}')::int = 5, 'A8. la salida junta sus 2 ventas: 5 pasajeros (4 adultos y 1 niño)');
select pg_temp.ok(:'a'::jsonb #> '{upcoming,0,partner_units}' = 'null'::jsonb and :'a'::jsonb #> '{upcoming,0,capacity}' = 'null'::jsonb and :'a'::jsonb #> '{upcoming,0,free}' = 'null'::jsonb, 'A9. sin ocupación no salen cupos de aliados, capacidad ni libres');

-- Nunca datos personales ni de dónde salió la venta.
select pg_temp.ok(:'a' !~* 'privado|secreto|cr@x|3001119|aliado|whatsapp|web|channel|origin|code|PC-', 'A10. sin nombres, hoteles, correos, celulares ni origen de la venta');

-- ============================================================================================================
-- B. Qué plata se muestra: precio de venta o valor a pagar al proveedor
-- ============================================================================================================
select pg_temp.q(:'adm', format($$update custom_reports set money = 'sale' where id = %L returning id$$, :'rv')) as _ \gset
select pg_temp.q(:'adm', format($$select custom_report_data(%L, %L)::text$$, :'rv', :'hoy'))::jsonb as b \gset
select pg_temp.ok((:'b'::jsonb #>> '{yesterday,value}')::int = 1300000, 'B1. precio de venta: lo que pagó el cliente, neto de descuentos (250.000 + 450.000 + 600.000)');
select pg_temp.ok((:'b'::jsonb #>> '{value_missing}')::int = 0, 'B2. con precio de venta no falta ningún valor');

select pg_temp.q(:'adm', format($$update custom_reports set money = 'payout' where id = %L returning id$$, :'rv')) as _ \gset
select pg_temp.q(:'adm', format($$select custom_report_data(%L, %L)::text$$, :'rv', :'hoy'))::jsonb as p \gset
select pg_temp.ok((:'p'::jsonb #>> '{yesterday,value}')::int = 180000, 'B3. valor a pagar: 20.000 por pasajero (adultos y niños) de las 3 ventas = 9 × 20.000');
select pg_temp.ok((:'p'::jsonb #>> '{value_missing}')::int = 0, 'B4. todas las ventas de parasail tienen su valor a pagar');

select pg_temp.q(:'adm', $$insert into custom_reports (name, products, money) values ('Otros planes sin tarifa', '{otro}', 'payout') returning id$$) as rc \gset
select pg_temp.q(:'adm', format($$select custom_report_data(%L, %L)::text$$, :'rc', :'hoy'))::jsonb as c \gset
select pg_temp.ok((:'c'::jsonb #>> '{value_missing}')::int = 1 and (:'c'::jsonb #>> '{month,value}')::int = 0, 'B5. un producto sin tarifa de proveedor lo avisa (1 venta sin valor a pagar) y suma 0, no inventa');

-- ============================================================================================================
-- C. Otros productos y «todos»
-- ============================================================================================================
select pg_temp.q(:'adm', $$insert into custom_reports (name, money, blocks) values ('Todo', 'sale', '{yesterday,month,by_day,by_product,upcoming,occupancy}') returning id$$) as rt \gset
select pg_temp.q(:'adm', format($$select custom_report_data(%L, %L)::text$$, :'rt', :'hoy'))::jsonb as t \gset
select pg_temp.ok((:'t'::jsonb #>> '{yesterday,sales}')::int = 4 and (:'t'::jsonb #>> '{yesterday,value}')::int = 1560000, 'C1. sin productos elegidos son todos: 4 ventas por 1.560.000');
select pg_temp.ok((select string_agg(x ->> 'product', ',' order by x ->> 'product') from jsonb_array_elements(:'t'::jsonb -> 'by_product') x) = 'otro,parasail', 'C2. por producto: parasail y otro');

-- Con ocupación: cupos del aliado, capacidad y libres por salida; y la salida donde solo vendió el aliado.
select pg_temp.ok(jsonb_array_length(:'t'::jsonb -> 'upcoming') = 3, 'C3. con ocupación: la salida de parasail, la del otro plan y la que solo tiene cupos del aliado');
select x as v from jsonb_array_elements(:'t'::jsonb -> 'upcoming') x where x ->> 'product' = 'parasail' and (x ->> 'sales')::int > 0 \gset
select pg_temp.ok((:'v'::jsonb ->> 'partner_units')::int = 3 and (:'v'::jsonb ->> 'capacity')::int = 10 and (:'v'::jsonb ->> 'free')::int = 2, 'C4. parasail en 2 días: 5 cupos de Parasail Cartagena (adultos y niños) + 3 del aliado de 10 → quedan 2');
select x as s from jsonb_array_elements(:'t'::jsonb -> 'upcoming') x where x ->> 'product' = 'parasail' and (x ->> 'sales')::int = 0 \gset
select pg_temp.ok((:'s'::jsonb ->> 'partner_units')::int = 2 and (:'s'::jsonb ->> 'people')::int = 0 and (:'s'::jsonb ->> 'free')::int = 8, 'C5. salida solo del aliado: 0 pasajeros de Parasail Cartagena, 2 cupos suyos, 8 libres');
select x as k from jsonb_array_elements(:'t'::jsonb -> 'upcoming') x where x ->> 'product' = 'otro' \gset
select pg_temp.ok(:'k'::jsonb -> 'capacity' = 'null'::jsonb and :'k'::jsonb -> 'free' = 'null'::jsonb, 'C6. un plan sin control de cupo no inventa capacidad ni libres');
select pg_temp.ok(:'t' !~* 'pasajero del aliado|otro del aliado', 'C7. de los cupos del aliado sale la cantidad, nunca el nombre de su cliente');

-- Todo lo que no es parasail va al grupo «otro».
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('c0b00000-0000-0000-0000-000000000009', 'tour-cabo', current_date + 1, 'manual', 'manual', 2, 0, 400000, 400000, 'Cliente Privado Nueve', 'cr@x.co', '+573001119909', 'Hotel Secreto CR', 'pending_payment');
update bookings set status = 'paid', paid_at = now(), sale_channel = 'call' where id = 'c0b00000-0000-0000-0000-000000000009';
select pg_temp.q(:'adm', $$insert into custom_reports (name, products) values ('Otros planes', '{otro}') returning id$$) as ro \gset
select pg_temp.q(:'adm', format($$select custom_report_data(%L, %L)::text$$, :'ro', :'hoy'))::jsonb as o \gset
select pg_temp.ok((:'o'::jsonb #>> '{yesterday,sales}')::int = 2
  and (select count(*) from bookings where id in ('c0b00000-0000-0000-0000-000000000003', 'c0b00000-0000-0000-0000-000000000009') and booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')) = 2,
  'C8. «otro» junta todo lo que no es parasail (el otro plan y el tour)');

-- ============================================================================================================
-- D. Contactos de cada reporte
-- ============================================================================================================
select pg_temp.q(:'adm', format($$insert into custom_report_recipients (report_id, name, phone) values (%L, 'Sara', '+573001112233') returning id$$, :'rv')) as c1 \gset
select pg_temp.ok(pg_temp.err(:'adm', format($$insert into custom_report_recipients (report_id, name, phone) values (%L, 'Sara otra vez', '+573001112233')$$, :'rv')) like '%duplicate%', 'D1. el mismo número no entra dos veces al mismo reporte');
select pg_temp.ok(pg_temp.err(:'adm', format($$insert into custom_report_recipients (report_id, name, phone) values (%L, 'Sara', '+573001112233')$$, :'rt')) is null, 'D2. pero sí puede estar en otro reporte');
select pg_temp.ok(pg_temp.err(:'adm', format($$insert into custom_report_recipients (report_id, name, phone) values (%L, 'Mal', '3001112233')$$, :'rv')) like '%check%', 'D3. el número va en formato internacional');
select pg_temp.q(:'adm', format($$delete from custom_reports where id = %L returning id$$, :'rt')) as _ \gset
select pg_temp.ok((select count(*) from custom_report_recipients where report_id = :'rt') = 0, 'D4. al borrar un reporte se van sus contactos (y solo los suyos)');
select pg_temp.ok((select count(*) from custom_report_recipients where report_id = :'rv') = 1, 'D5. los contactos de los demás reportes siguen');

-- ============================================================================================================
-- E. Reglas de la receta
-- ============================================================================================================
select pg_temp.ok(pg_temp.err(:'adm', $$insert into custom_reports (name, products) values ('X1', '{kayak}')$$) like '%check%', 'E1. solo productos conocidos');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into custom_reports (name, blocks) values ('X2', '{}')$$) like '%check%', 'E2. un reporte lleva al menos un bloque');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into custom_reports (name, blocks) values ('X3', '{yesterday,leads}')$$) like '%check%', 'E3. no existen bloques de leads, orígenes ni anuncios');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into custom_reports (name, money) values ('X4', 'profit')$$) like '%check%', 'E4. los valores son: ninguno, precio de venta o valor a pagar');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into custom_reports (name, weekdays) values ('X5', '{0,8}')$$) like '%check%', 'E5. los días van de 1 (lunes) a 7 (domingo)');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into custom_reports (name, weekdays) values ('X6', '{}')$$) like '%check%', 'E6. sale al menos un día a la semana');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into custom_reports (name, template_id) values ('X7', 'no vale')$$) like '%check%', 'E7. la plantilla, si se escribe, tiene forma de ID');
select pg_temp.ok((select not enabled and template_id = '' and money = 'none' and not live_link from custom_reports where id = :'ro'), 'E8. un reporte nuevo nace apagado, sin plantilla, sin valores y sin enlace en vivo');

-- ============================================================================================================
-- F. Permisos
-- ============================================================================================================
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*) from custom_reports$$)::int = 0 and pg_temp.q(:'asesor', $$select count(*) from custom_report_recipients$$)::int = 0, 'F1. un asesor no ve reportes ni contactos');
select pg_temp.ok(pg_temp.q(:'aliado', $$select count(*) from custom_reports$$)::int = 0, 'F2. un aliado (usuario de disponibilidad) tampoco');
select pg_temp.ok(pg_temp.err(:'asesor', $$insert into custom_reports (name) values ('Intruso')$$) like '%row-level security%', 'F3. ni puede crearlos');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select custom_report_data(%L, %L)$$, :'rv', :'hoy')) like '%forbidden%', 'F4. ni pedir los datos de un reporte');
select pg_temp.ok(pg_temp.err(:'aliado', format($$select custom_report_data(%L, %L)$$, :'rv', :'hoy')) like '%forbidden%', 'F5. el aliado tampoco: su reporte le llega, no lo consulta');
select pg_temp.ok(not has_function_privilege('anon', 'public.custom_report_data(uuid, date)', 'execute'), 'F6. sin sesión no se puede llamar la función');
select pg_temp.ok(not has_table_privilege('anon', 'public.custom_reports', 'select') and not has_table_privilege('anon', 'public.custom_report_recipients', 'select'), 'F7. sin sesión no se leen las tablas');

select pg_temp.ok(pg_temp.err(:'adm', format($$select custom_report_data(%L, %L)$$, :'rv', (:'hoy'::date + 1)::text)) like '%invalid_date%', 'F8. no hay reporte de un día que no ha llegado');
select pg_temp.ok(pg_temp.err(:'adm', format($$select custom_report_data(%L, %L)$$, '00000000-0000-0000-0000-000000000000', :'hoy')) like '%not_found%', 'F9. un reporte que no existe lo dice');
-- El servidor (tarea programada, sin usuario) sí puede.
select pg_temp.ok((custom_report_data(:'rv', :'hoy') #>> '{yesterday,sales}')::int = 3, 'F10. el servidor (llave de servicio) arma el reporte para enviarlo');

select pg_temp.ok((select count(*) from audit_log where table_name = 'custom_reports') >= 4, 'G1. crear, cambiar y borrar reportes queda en la auditoría');

\echo '=== custom_reports: TODO OK ==='
