-- Horarios de salida de Parasail (9:00 a. m., 11:00 a. m., 2:00 p. m. y 4:00 p. m.) contra Postgres real: qué horarios acepta la base,
-- a qué hora cuenta cada uno para los cupos, lo que trae el producto y las salidas de Cupos, y que volver a aplicar la migración no
-- pisa lo que el administrador ya cambió. Ejecutar con supabase/tests/run.sh.
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
$$ begin if cond is not true then raise exception 'FALLÓ: %', msg; end if; raise notice 'ok  %', msg; end $$;

create or replace function pg_temp.err(sql text) returns text language plpgsql as
$$ declare m text; begin begin execute sql; exception when others then m := sqlerrm; end; return m; end $$;

-- ---------- Horarios válidos ----------
select pg_temp.ok(public.valid_slot('parasail', 'morning_0900') and public.valid_slot('parasail', 'morning_1100')
                  and public.valid_slot('parasail', 'afternoon_1400') and public.valid_slot('parasail', 'afternoon_1600'), 'T1. la base acepta las 4 salidas de Parasail');
select pg_temp.ok(not public.valid_slot('parasail', 'morning') and not public.valid_slot('parasail', 'manual') and not public.valid_slot('parasail', 'afternoon_1730')
                  and not public.valid_slot('otro', 'morning_0900'), 'T2. ningún otro horario ni otra experiencia');

-- ---------- Hora de cada salida para los cupos ----------
select pg_temp.ok(public.inventory_slot_time('parasail', 'morning_0900', null) = '09:00' and public.inventory_slot_time('parasail', 'morning_1100', null) = '11:00'
                  and public.inventory_slot_time('parasail', 'afternoon_1400', null) = '14:00' and public.inventory_slot_time('parasail', 'afternoon_1600', null) = '16:00',
                  'T3. cada salida de la web cuenta a su hora');
select pg_temp.ok(public.inventory_slot_time('parasail', 'manual', '15:00') = '15:00' and public.inventory_slot_time('parasail', 'morning', null) is null
                  and public.inventory_slot_time('otro', 'morning_0900', null) is null, 'T4. una venta manual conserva su hora escrita; un horario desconocido no tiene hora');

-- ---------- Producto y salidas de Cupos ----------
select pg_temp.ok((select times from public.sale_products where experience_id = 'parasail') = array['09:00', '11:00', '14:00', '16:00']
                  and (select not active and price_cop = 0 from public.sale_products where experience_id = 'parasail'),
                  'T5. el producto Parasail ofrece las 4 horas y sigue inactivo con precio 0 (la tarifa la pone el administrador)');
select pg_temp.ok((select string_agg(turn || '=' || coalesce(capacity::text, 'sin cupo') || '/' || active, ' ' order by turn) from public.inventory_turns where experience_id = 'parasail')
                  = '09:00=sin cupo/true 11:00=sin cupo/true 14:00=sin cupo/true 16:00=sin cupo/true', 'T6. Cupos trae las 4 salidas activas y SIN cupo (no se inventa la capacidad)');
select pg_temp.ok(not public.inventory_controlled('parasail', current_date + 3), 'T7. sin cupo configurado no se controla nada');

-- ---------- Con cupo: cada reserva de la web ocupa su salida ----------
update public.inventory_turns set capacity = 2 where experience_id = 'parasail' and turn = '14:00';
insert into public.bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('parasail', current_date + 3, 'afternoon_1400', 'vuelo', 2, 0, 400000, 80000, 'Pareja Tarde', 'p@x.co', '+573001110001', 'Hotel', 'pending_payment');
select pg_temp.ok(public.inventory_turn('parasail', 'afternoon_1400', null) = '14:00', 'T8. la reserva de las 2:00 p. m. cae en la salida de las 14:00');
select pg_temp.ok(pg_temp.err($$insert into public.bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
  values ('parasail', current_date + 3, 'afternoon_1400', 'vuelo', 1, 0, 200000, 40000, 'Uno Más', 'u@x.co', '+573001110002', 'Hotel', 'pending_payment')$$) like '%sold_out%',
  'T9. llena la salida de las 2:00 p. m., la siguiente reserva se rechaza');
insert into public.bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('parasail', current_date + 3, 'afternoon_1600', 'vuelo', 3, 0, 600000, 120000, 'Grupo Cuatro', 'g@x.co', '+573001110003', 'Hotel', 'pending_payment');
select pg_temp.ok((select count(*) from public.bookings where slot_id = 'afternoon_1600') = 1, 'T10. la salida de las 4:00 p. m. (sin cupo) no se bloquea');

-- ---------- Volver a aplicar la migración no pisa lo que el administrador cambió ----------
update public.sale_products set times = array['10:00'] where experience_id = 'parasail';
update public.inventory_turns set active = false where experience_id = 'parasail' and turn = '09:00';
\i migrations/20270312000000_parasail_horarios.sql
select pg_temp.ok((select times from public.sale_products where experience_id = 'parasail') = array['10:00'], 'T11. no cambia las horas que el administrador ya puso en Productos');
select pg_temp.ok((select capacity from public.inventory_turns where experience_id = 'parasail' and turn = '14:00') = 2
                  and (select not active from public.inventory_turns where experience_id = 'parasail' and turn = '09:00')
                  and (select count(*) from public.inventory_turns where experience_id = 'parasail') = 4, 'T12. ni el cupo ni las salidas retiradas, y no duplica');
