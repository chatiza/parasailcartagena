-- Pruebas del CAMBIO DE HORARIO de una reserva contra Postgres real. Ejecutar con supabase/tests/run.sh (después de las migraciones).
-- Autónomo: crea sus propias cuentas y reservas. Falla (ON_ERROR_STOP) en la primera aserción rota.
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
$$ begin if cond is not true then raise exception 'FALLÓ: %', msg; end if; raise notice 'ok  %', msg; end $$;

-- Como usuario autenticado: mensaje de error (o null si no falló).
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

-- Como usuario autenticado: primer valor como texto (falla si la consulta falla).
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
\set adm '7a000000-0000-0000-0000-000000000001'
\set asesor '7a000000-0000-0000-0000-000000000002'
\set prov '7a000000-0000-0000-0000-000000000003'
\set otroprov '7a000000-0000-0000-0000-000000000004'

insert into auth.users (id, email) values (:'adm', 'ht-admin@x.co'), (:'asesor', 'ht-asesor@x.co'), (:'prov', 'ht-prov@x.co'), (:'otroprov', 'ht-otro@x.co');
insert into providers (id, name) values ('7c000001-0000-0000-0000-000000000001', 'Marine HT'), ('7c000002-0000-0000-0000-000000000002', 'Otro HT');
insert into staff (user_id, role, full_name, provider_id) values
  (:'adm', 'admin', 'Admin Horario', null), (:'asesor', 'advisor', 'Asesor Horario', null),
  (:'prov', 'provider', 'Proveedor Horario', '7c000001-0000-0000-0000-000000000001'),
  (:'otroprov', 'provider', 'Otro Proveedor', '7c000002-0000-0000-0000-000000000002');

-- Reservas de la web de parasail, ya pagadas → confirmadas. W1 para el camino directo, W2 para solicitud y W3 para rechazo.
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status, provider_id)
values
 ('7b000001-0000-0000-0000-000000000001', 'parasail', current_date + 5, 'morning', 'h1', 2, 0, 260000, 52000, 'Ana HT', 'a@x.co', '+573001', 'Hotel Sol', 'pending_payment', '7c000001-0000-0000-0000-000000000001'),
 ('7b000002-0000-0000-0000-000000000002', 'parasail', current_date + 6, 'morning', 'h1', 2, 0, 260000, 52000, 'Beto HT', 'b@x.co', '+573002', 'Hostal Mar', 'pending_payment', '7c000001-0000-0000-0000-000000000001'),
 ('7b000003-0000-0000-0000-000000000003', 'parasail', current_date + 7, 'afternoon', 'h1', 2, 0, 260000, 52000, 'Cata HT', 'c@x.co', '+573003', 'Casa', 'pending_payment', '7c000001-0000-0000-0000-000000000001'),
 ('7b000004-0000-0000-0000-000000000004', 'parasail', current_date + 8, 'night', 'h2', 2, 0, 420000, 84000, 'Dani HT', 'd@x.co', '+573004', 'Casa', 'pending_payment', null),
 ('7b000005-0000-0000-0000-000000000005', 'parasail', current_date + 9, 'morning', 'h1', 2, 0, 260000, 52000, 'Eli HT', 'e@x.co', '+573005', 'Casa', 'pending_payment', null);
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-HT-' || id where id::text like '7b00000%';
-- (Las web las atiende el asesor como suyas: el asesor ahora solo ve y atiende sus propias ventas.)
update bookings set advisor_id = '7a000000-0000-0000-0000-000000000002' where id::text like '7b00000%';

-- Venta manual (WhatsApp) con hora de inicio 9:00, creada por el administrador.
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Mario', 'HT', '+57 300 555 0001', null, 'Tour Cabo de la Vela', current_date + 6, '09:00', null, null, 2, 300000, 0, 100000, 'nequi')$$) as m1 \gset

\set w1 '7b000001-0000-0000-0000-000000000001'
\set w2 '7b000002-0000-0000-0000-000000000002'
\set w3 '7b000003-0000-0000-0000-000000000003'
\set w4 '7b000004-0000-0000-0000-000000000004'
\set w5 '7b000005-0000-0000-0000-000000000005'

select pg_temp.ok((select booking_status from bookings where id = :'w1') = 'confirmed' and (select source from bookings where id = :'m1') = 'manual', 'H0. fixtures: reservas web confirmadas y una venta manual');

-- ---------- La lista de horarios válidos de la base coincide con la de la web: lo comprueba una prueba de la aplicación (src/config/experiences) ----------
-- Horarios web de Parasail: 9:00 a. m., 11:00 a. m., 2:00 p. m. y 4:00 p. m. (src/config/experiences.ts). Ningún otro se acepta.
select pg_temp.ok(public.valid_slot('parasail', 'morning_0900') and public.valid_slot('parasail', 'morning_1100') and public.valid_slot('parasail', 'afternoon_1400')
                  and public.valid_slot('parasail', 'afternoon_1600'), 'H29. horarios válidos de Parasail: 9:00, 11:00, 14:00 y 16:00');
select pg_temp.ok(not public.valid_slot('parasail', 'morning') and not public.valid_slot('parasail', 'afternoon_1730') and not public.valid_slot('parasail', 'night')
                  and not public.valid_slot('otro', 'morning_0900'), 'H29a. ningún otro horario (ni otra experiencia) es válido');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"slot_id":"afternoon_1730"}'::jsonb, 'Horario que no existe')::text$$, :'w1')) like '%invalid_slot%', 'H29b. cambiar una reserva de la web a un horario que no es de Parasail se rechaza');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select report_change(%L, 'client_reschedule', 'Horario que no existe', null, null, null, null, 'afternoon_1730', null)::text$$, :'w2')) like '%invalid_slot%', 'H29c. tampoco por solicitud');
select pg_temp.ok((select slot_id from bookings where id = :'w1') = 'morning' and (select reschedule_count from bookings where id = :'w1') = 0
                  and (select booking_status from bookings where id = :'w2') = 'confirmed' and (select count(*) from booking_changes where booking_id in (:'w1', :'w2')) = 0, 'H29d. los rechazos no dejan cambios ni historial');

-- Catálogo de PRUEBA (como el catálogo simulado de las pruebas de la aplicación), para no depender de las salidas reales de Parasail.
-- Con estos horarios de ejemplo se prueba el camino completo del cambio de horario de una reserva de la web (la lógica real de
-- check_booking_time, admin_update_booking, report_change y decide_change). «night» NO es un horario de Parasail.
create or replace function public.valid_slot(p_experience text, p_slot text) returns boolean
language sql immutable as
$$
  select case p_experience
    when 'parasail' then p_slot in ('morning', 'morning_0630', 'afternoon', 'afternoon_1600', 'afternoon_1730')
    else false
  end
$$;

-- ---------- Administrador, directo: cambia SOLO el horario de una reserva de la web ----------
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"slot_id":"afternoon_1730"}'::jsonb, 'El cliente prefiere la tarde')::text$$, :'w1')) as _x \gset
select pg_temp.ok((select slot_id from bookings where id = :'w1') = 'afternoon_1730', 'H1. el administrador cambia el horario (mañana → 5:30 p. m.)');
select pg_temp.ok((select date from bookings where id = :'w1') = current_date + 5, 'H1b. la fecha no cambia');
select pg_temp.ok((select reschedule_count from bookings where id = :'w1') = 1 and (select booking_status from bookings where id = :'w1') = 'confirmed', 'H2. un cambio solo de horario cuenta como reprogramación y la reserva SIGUE «confirmada»');
select pg_temp.ok((select original_date from bookings where id = :'w1') is null, 'H2b. no se inventa una «fecha original»: la fecha no cambió');
select pg_temp.ok((select count(*) from booking_changes where booking_id = :'w1' and kind = 'admin_reschedule' and original_slot_id = 'morning' and new_slot_id = 'afternoon_1730'
                    and new_date is null and approval_status = 'approved' and applied_at is not null) = 1, 'H3. queda en el historial: horario original y nuevo, sin fecha nueva');
select pg_temp.ok((select count(*) from audit_log where table_name = 'bookings' and record_id = :'w1' and new_values ? 'slot_id') >= 1, 'H3b. el cambio queda en la auditoría con valores anterior y nuevo');

-- ---------- Mismo horario: no hay cambio, no se cuenta ni se registra ----------
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"slot_id":"afternoon_1730","notes":"nota HT"}'::jsonb, 'Solo una nota')::text$$, :'w1')) as _x \gset
select pg_temp.ok((select reschedule_count from bookings where id = :'w1') = 1 and (select count(*) from booking_changes where booking_id = :'w1') = 1, 'H4. pedir el mismo horario no suma reprogramaciones ni historial');

-- ---------- Fecha y horario a la vez: se cuenta UNA sola vez ----------
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, jsonb_build_object('date', (current_date + 12)::text, 'slot_id', 'morning_0630'), 'Cambia de día y de hora')::text$$, :'w1')) as _x \gset
select pg_temp.ok((select reschedule_count from bookings where id = :'w1') = 2 and (select slot_id from bookings where id = :'w1') = 'morning_0630' and (select date from bookings where id = :'w1') = current_date + 12, 'H5. fecha y horario juntos: los dos cambian y cuenta una sola reprogramación más');
select pg_temp.ok((select original_date from bookings where id = :'w1') = current_date + 5, 'H5b. la fecha original se conserva');
select pg_temp.ok((select count(*) from booking_changes where booking_id = :'w1' and kind = 'admin_reschedule' and new_date = current_date + 12 and original_slot_id = 'afternoon_1730' and new_slot_id = 'morning_0630') = 1, 'H5c. un solo renglón del historial con fecha y horario');

-- ---------- Validaciones del horario ----------
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"slot_id":"night"}'::jsonb, 'Horario que no existe')::text$$, :'w5')) like '%invalid_slot%', 'H6. un horario que no es de esa experiencia se rechaza (Parasail no tiene «night»)');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"slot_id":"sunset"}'::jsonb, 'Horario inventado')::text$$, :'w4')) like '%invalid_slot%', 'H6b. un horario inventado tampoco');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"slot_id":""}'::jsonb, 'Vacío')::text$$, :'w5')) like '%invalid_slot%', 'H6c. un horario vacío se rechaza');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"start_time":"09:00"}'::jsonb, 'La web no usa hora libre')::text$$, :'w5')) like '%start_time_not_for_web%', 'H7. una reserva de la web no lleva hora libre (usa su horario)');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"slot_id":"afternoon"}'::jsonb, 'La manual no usa horario')::text$$, :'m1')) like '%slot_not_for_manual_sale%', 'H7b. una venta manual no lleva horario de la web');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"start_time":"25:00"}'::jsonb, 'Hora imposible')::text$$, :'m1')) like '%invalid_start_time%', 'H8. la hora debe ser HH:MM válida');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"start_time":"9:00"}'::jsonb, 'Sin cero')::text$$, :'m1')) like '%invalid_start_time%', 'H8b. la hora debe venir con dos dígitos (09:00)');
select pg_temp.ok((select slot_id from bookings where id = :'w5') = 'morning', 'H8c. los rechazos no dejan cambios a medias');

-- ---------- Venta manual: cambia la hora ----------
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"start_time":"15:30"}'::jsonb, 'El cliente prefiere la tarde')::text$$, :'m1')) as _x \gset
select pg_temp.ok((select start_time from bookings where id = :'m1') = '15:30' and (select slot_id from bookings where id = :'m1') = 'manual', 'H9. venta manual: cambia start_time y su slot_id sigue siendo «manual»');
select pg_temp.ok((select count(*) from booking_changes where booking_id = :'m1' and original_start_time = '09:00' and new_start_time = '15:30' and original_slot_id is null and new_slot_id is null) = 1, 'H9b. el historial guarda la hora original y la nueva');
select pg_temp.ok((select reschedule_count from bookings where id = :'m1') = 1, 'H9c. cuenta como reprogramación');

-- ---------- Una reserva cancelada no cambia de horario ----------
select pg_temp.q(:'adm', format($$select admin_cancel_booking(%L, 'Cancelada de prueba')::text$$, :'w5')) as _x \gset
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"slot_id":"afternoon"}'::jsonb, 'Ya cancelada')::text$$, :'w5')) like '%booking_cancelled%', 'H10. no se cambia el horario de una reserva cancelada');

-- ---------- Solicitud (asesor / proveedor): queda pendiente hasta que el administrador la apruebe ----------
select pg_temp.q(:'asesor', format($$select report_change(%L, 'client_reschedule', 'El cliente prefiere salir más tarde', null, null, null, null, 'morning_0630', null)::text$$, :'w2')) as c2 \gset
select pg_temp.ok((select slot_id from bookings where id = :'w2') = 'morning' and (select booking_status from bookings where id = :'w2') = 'reschedule_requested', 'H11. la solicitud NO cambia el horario todavía: la reserva queda «cambio solicitado»');
select pg_temp.ok((select count(*) from booking_changes where id = :'c2' and approval_status = 'pending' and original_slot_id = 'morning' and new_slot_id = 'morning_0630' and new_date is null) = 1, 'H11b. la solicitud guarda el horario original y el pedido');

select pg_temp.q(:'adm', format($$select decide_change(%L, true, 'Aprobado por WhatsApp')::text$$, :'c2')) as _x \gset
select pg_temp.ok((select slot_id from bookings where id = :'w2') = 'morning_0630' and (select date from bookings where id = :'w2') = current_date + 6, 'H12. al aprobar cambia el horario y la fecha se queda igual');
select pg_temp.ok((select booking_status from bookings where id = :'w2') = 'confirmed' and (select reschedule_count from bookings where id = :'w2') = 1, 'H12b. al aprobar vuelve a «confirmada» (ya no «cambio solicitado») y cuenta una sola vez');
select pg_temp.ok((select count(*) from booking_changes where id = :'c2' and approval_status = 'approved' and applied_at is not null and original_slot_id = 'morning') = 1, 'H12c. la novedad queda aprobada y aplicada');

-- Solicitud con fecha y horario a la vez (el proveedor de esa reserva).
select pg_temp.q(:'prov', format($$select report_change(%L, 'client_reschedule', 'Otro día y otra hora', (current_date + 20), null, null, null, 'afternoon_1600', null)::text$$, :'w3')) as c3 \gset
select pg_temp.q(:'adm', format($$select decide_change(%L, true, null)::text$$, :'c3')) as _x \gset
select pg_temp.ok((select date from bookings where id = :'w3') = current_date + 20 and (select slot_id from bookings where id = :'w3') = 'afternoon_1600' and (select reschedule_count from bookings where id = :'w3') = 1, 'H13. solicitud de fecha y horario: al aprobar cambian los dos y cuenta una sola reprogramación');

-- ---------- Rechazar: no cambia nada ----------
select pg_temp.ok(pg_temp.err(:'asesor', format($$select report_change(%L, 'client_reschedule', 'Quiere la noche', null, null, null, null, 'night', null)::text$$, :'w4')) like '%invalid_slot%', 'H14. un horario que Parasail no tiene tampoco se admite por solicitud');
select pg_temp.q(:'asesor', format($$select report_change(%L, 'client_reschedule', 'Otro día', (current_date + 15), null, null, null, null, null)::text$$, :'w4')) as c4 \gset
select pg_temp.q(:'adm', format($$select decide_change(%L, false, 'No hay cupo ese día')::text$$, :'c4')) as _x \gset
select pg_temp.ok((select date from bookings where id = :'w4') = current_date + 8 and (select booking_status from bookings where id = :'w4') = 'confirmed' and (select reschedule_count from bookings where id = :'w4') = 0, 'H15. rechazar no cambia la reserva y vuelve a «confirmada»');

-- ---------- Validaciones de la solicitud ----------
select pg_temp.ok(pg_temp.err(:'asesor', format($$select report_change(%L, 'client_reschedule', 'Igual', null, null, null, null, 'morning_0630', null)::text$$, :'w2')) like '%nothing_to_change%', 'H16. pedir el mismo horario que ya tiene → «nada que cambiar»');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select report_change(%L, 'client_reschedule', 'Sin datos', null, null, null, null, null, null)::text$$, :'w2')) like '%invalid_new_date%', 'H17. sin fecha ni horario sigue siendo «fecha nueva inválida» (comportamiento de siempre)');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select report_change(%L, 'client_reschedule', 'Misma fecha', (current_date + 6), null, null, null, null, null)::text$$, :'w2')) like '%invalid_new_date%', 'H17b. solo la fecha, igual a la actual → rechazada como siempre');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select report_change(%L, 'client_reschedule', 'Fecha pasada', (current_date - 1), null, null, null, 'afternoon', null)::text$$, :'w2')) like '%invalid_new_date%', 'H18. con horario, la fecha tampoco puede ser pasada');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select report_change(%L, 'client_reschedule', 'Hora libre en la web', null, null, null, null, null, '10:00')::text$$, :'w2')) like '%start_time_not_for_web%', 'H19. una reserva de la web no admite hora libre por solicitud');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select report_change(%L, 'data_correction', 'No es una reprogramación', null, null, '{"notes":"x"}'::jsonb, null, 'afternoon', null)::text$$, :'w2')) like '%invalid_kind%', 'H20. el horario solo viaja con las reprogramaciones');
select pg_temp.ok(pg_temp.err(:'adm', format($$select report_change(%L, 'client_reschedule', 'Cancelada', null, null, null, null, 'afternoon', null)::text$$, :'w5')) like '%booking_cancelled%', 'H21. una reserva cancelada no se reprograma');

-- Venta manual por solicitud (la pide el administrador: la venta la creó él y el asesor solo ve las suyas): hora libre.
select pg_temp.q(:'adm', format($$select report_change(%L, 'client_reschedule', 'Cambia la hora', null, null, null, null, null, '17:00')::text$$, :'m1')) as c5 \gset
select pg_temp.q(:'adm', format($$select decide_change(%L, true, null)::text$$, :'c5')) as _x \gset
select pg_temp.ok((select start_time from bookings where id = :'m1') = '17:00' and (select reschedule_count from bookings where id = :'m1') = 2, 'H22. venta manual por solicitud: al aprobar cambia la hora y suma una reprogramación');

-- ---------- Permisos ----------
select pg_temp.ok(pg_temp.err(:'asesor', format($$select admin_update_booking(%L, '{"slot_id":"afternoon"}'::jsonb, 'No soy admin')::text$$, :'w1')) is not null, 'H23. el asesor no cambia el horario directo (solo el administrador)');
select pg_temp.ok(pg_temp.err(:'otroprov', format($$select report_change(%L, 'other', 'Lo reporta la operación')::text$$, :'w2')) = 'activity_not_started', 'H24. el proveedor (la operación) puede reportar novedades de cualquier reserva (aquí solo lo frena que aún no es el día, no la empresa)');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select decide_change(%L, true, null)::text$$, :'c3')) is not null, 'H25. el asesor no aprueba cambios');

-- ---------- Vista de novedades ----------
select pg_temp.ok((select count(*) from my_changes where false) = 0, 'H26. la vista my_changes sigue existiendo');
select pg_temp.ok(pg_temp.q(:'adm', format($$select new_slot_id from my_changes where id = %L$$, :'c2')) = 'morning_0630', 'H26b. el administrador ve el horario nuevo en las novedades');
select pg_temp.ok(pg_temp.q(:'asesor', format($$select original_slot_id from my_changes where id = %L$$, :'c2')) = 'morning', 'H26c. quien reportó ve su propia novedad con el horario');
select pg_temp.ok(pg_temp.q(:'prov', format($$select count(*)::text from my_changes where id = %L$$, :'c2')) = '1', 'H26d. el proveedor (la operación) ve todas las novedades');

-- ---------- El precio y la comisión no se tocan ----------
select pg_temp.ok((select total_cop from bookings where id = :'w1') = 260000 and (select discount_cop from bookings where id = :'w1') = 0, 'H27. cambiar horario o fecha no cambia precio ni descuento');

-- ---------- Las funciones internas no se llaman desde la API ----------
select pg_temp.ok(pg_temp.err(:'adm', $$select public.valid_slot('parasail', 'morning')::text$$) like '%permission denied%', 'H28. valid_slot no es invocable por usuarios');

-- ---------- Reprogramada SIGUE «confirmada» (migración 20261122) ----------
-- Rechazar una solicitud sobre una reserva ya reprogramada antes: vuelve a «confirmada» (antes quedaba «reprogramada»).
select pg_temp.q(:'asesor', format($$select report_change(%L, 'client_reschedule', 'Otra vez la tarde', null, null, null, null, 'afternoon_1730', null)::text$$, :'w2')) as c6 \gset
select pg_temp.ok((select booking_status from bookings where id = :'w2') = 'reschedule_requested', 'H30. con un cambio pendiente la reserva dice «cambio solicitado»');
select pg_temp.q(:'adm', format($$select decide_change(%L, false, 'No hay cupo esa tarde')::text$$, :'c6')) as _x \gset
select pg_temp.ok((select booking_status from bookings where id = :'w2') = 'confirmed' and (select slot_id from bookings where id = :'w2') = 'morning_0630' and (select reschedule_count from bookings where id = :'w2') = 1, 'H30b. rechazarla la deja «confirmada» y sin cambios (el conteo anterior se conserva)');

-- Cambio de fecha directo del administrador: tampoco cambia el estado.
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, jsonb_build_object('date', (current_date + 25)::text), 'Nueva fecha')::text$$, :'w3')) as _x \gset
select pg_temp.ok((select booking_status from bookings where id = :'w3') = 'confirmed' and (select reschedule_count from bookings where id = :'w3') = 2, 'H31. un cambio de fecha del administrador deja la reserva «confirmada» y suma una reprogramación');

-- Datos: las que ya estaban «Reprogramada» vuelven a «Confirmada» al aplicar la migración (y aplicarla dos veces no daña nada).
update bookings set booking_status = 'rescheduled' where id = :'w1';
select pg_temp.ok((select booking_status from bookings where id = :'w1') = 'rescheduled', 'H32. (preparación) una reserva con el estado antiguo «reprogramada»');
\i migrations/20261122000000_rescheduled_stays_confirmed.sql
select pg_temp.ok((select booking_status from bookings where id = :'w1') = 'confirmed' and (select reschedule_count from bookings where id = :'w1') = 2, 'H32b. al aplicar la migración vuelve a «confirmada» y conserva su conteo de reprogramaciones');
select pg_temp.ok((select original_date from bookings where id = :'w1') = current_date + 5, 'H32c. la fecha original no se toca');
select pg_temp.ok((select count(*) from audit_log where table_name = 'bookings' and record_id = :'w1' and new_values->>'booking_status' = 'confirmed' and reason like '%sigue «Confirmada»%') = 1, 'H32d. el cambio de estado queda en la auditoría con su motivo');
select pg_temp.ok((select count(*) from bookings where booking_status = 'rescheduled') = 0, 'H32e. ninguna reserva queda en «reprogramada»');

