-- Pruebas del NÚMERO DE DOCUMENTO del cliente (opcional) contra Postgres real. Ejecutar con supabase/tests/run.sh (después de las migraciones).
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

-- Como propietario de la base (sin pasar por la API): mensaje de error o null.
create or replace function pg_temp.err_su(sql text) returns text language plpgsql as
$$
declare m text;
begin
  begin execute sql; exception when others then m := sqlerrm; end;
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
\set adm '9a000000-0000-0000-0000-000000000001'
\set asesor '9a000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'dc-admin@x.co'), (:'asesor', 'dc-asesor@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin Documento'), (:'asesor', 'advisor', 'Asesor Documento');

-- Reserva de la web (sin documento), ya pagada → confirmada.
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('9b000001-0000-0000-0000-000000000001', 'cabalgata', current_date + 5, 'afternoon', 'h1', 2, 0, 260000, 52000, 'Ana DC', 'a@x.co', '+573001', 'Hotel Sol', 'pending_payment');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-DC-1' where id = '9b000001-0000-0000-0000-000000000001';
\set w1 '9b000001-0000-0000-0000-000000000001'

select pg_temp.ok((select holder_document from bookings where id = :'w1') is null, 'D0. fixture: una reserva de la web nace sin documento');

-- ---------- Venta manual con documento ----------
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Mario', 'DC', '+57 300 555 0001', null, 'Cabalgata', current_date + 6, '17:00', null, null, 2, 260000, 0, 0, null, null, 'us', 2, 0, '1.234.567-890')$$) as m1 \gset
select pg_temp.ok((select holder_document from bookings where id = :'m1') = '1234567890', 'D1. el documento se guarda sin puntos ni guiones');
select pg_temp.ok(pg_temp.q(:'adm', format($$select holder_document from admin_bookings where id = %L$$, :'m1')) = '1234567890', 'D1b. el administrador lo lee en su vista de reservas');

select pg_temp.q(:'adm', $$select create_manual_sale('call', 'Eva', 'DC', '3109998877', null, 'Paddle nocturno', current_date + 6, null, null, null, 1, 210000, 0, 0, null, null, 'us', 1, 0, ' ab 123 456 ')$$) as m2 \gset
select pg_temp.ok((select holder_document from bookings where id = :'m2') = 'AB123456', 'D2. un pasaporte con letras y espacios queda en mayúsculas y sin espacios');

-- Sin documento: igual que siempre (también con la llamada de un panel anterior, de 19 argumentos).
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Luis', 'DC', '3115550000', null, 'Tour Cabo de la Vela', current_date + 10, null, null, null, 3, 600000, 0, 0, null, null, 'us', 2, 1)$$) as m3 \gset
select pg_temp.ok((select holder_document from bookings where id = :'m3') is null and (select adults from bookings where id = :'m3') = 2, 'D3. sin p_document la venta se registra normal y el documento queda vacío');
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Rosa', 'DC', '3125550000', null, 'Cabalgata', current_date + 7, null, null, null, 2, 260000, 0, 0, null)$$) as m4 \gset
select pg_temp.ok((select holder_document from bookings where id = :'m4') is null, 'D3b. la llamada más antigua (solo los argumentos de siempre) también funciona');
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Pablo', 'DC', '3135550000', null, 'Cabalgata', current_date + 7, null, null, null, 1, 130000, 0, 0, null, null, 'us', 1, 0, ' . - ')$$) as m5 \gset
select pg_temp.ok((select holder_document from bookings where id = :'m5') is null, 'D3c. un documento que solo tiene separadores cuenta como vacío (no es un error)');

-- Documentos inválidos: se rechazan y no queda nada guardado.
select pg_temp.ok(pg_temp.err(:'adm', $$select create_manual_sale('whatsapp', 'X', 'DC', '3001234567', null, 'X Tour', current_date, null, null, null, 1, 100000, 0, 0, null, null, 'us', 1, 0, '12')$$) like '%invalid_document%', 'D4. un documento demasiado corto se rechaza');
select pg_temp.ok(pg_temp.err(:'adm', $$select create_manual_sale('whatsapp', 'X', 'DC', '3001234567', null, 'X Tour', current_date, null, null, null, 1, 100000, 0, 0, null, null, 'us', 1, 0, '123$456')$$) like '%invalid_document%', 'D4b. un símbolo raro se rechaza');
select pg_temp.ok(pg_temp.err(:'adm', $$select create_manual_sale('whatsapp', 'X', 'DC', '3001234567', null, 'X Tour', current_date, null, null, null, 1, 100000, 0, 0, null, null, 'us', 1, 0, '123456789012345678901')$$) like '%invalid_document%', 'D4c. más de 20 caracteres se rechaza');
select pg_temp.ok((select count(*) from bookings where holder_name = 'X DC') = 0, 'D4d. los intentos inválidos no dejaron ninguna reserva');
select pg_temp.ok(pg_temp.err_su($$insert into bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, holder_document) values ('cabalgata', current_date, 'manual', 'manual', 1, 0, 1, 0, 'Y DC', '', '3001234567', '', 'abc')$$) like '%bookings_holder_document_format%', 'D4e. la tabla misma rechaza un documento mal formado (red de seguridad)');

-- ---------- Quién lo ve: solo el administrador ----------
select pg_temp.q(:'asesor', $$select create_manual_sale('whatsapp', 'Nina', 'DC', '3145550000', null, 'Cabalgata', current_date + 8, null, null, null, 1, 130000, 0, 0, null, null, 'us', 1, 0, '52.111.222')$$) as m6 \gset
select pg_temp.ok((select holder_document from bookings where id = :'m6') = '52111222', 'P1. el asesor puede registrar el documento al vender');
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*) from bookings$$) = '0', 'P2. el asesor no lee la tabla de reservas (y por tanto tampoco el documento)');
select pg_temp.ok(pg_temp.err(:'asesor', $$select holder_document from ops_bookings$$) like '%holder_document%', 'P3. la vista de operación (asesores y proveedores) no trae el documento');
select pg_temp.ok(pg_temp.err(:'asesor', $$select holder_document from admin_bookings$$) is not null or pg_temp.q(:'asesor', $$select count(holder_document) from admin_bookings$$) = '0', 'P4. el asesor tampoco lo lee por la vista del administrador');

-- ---------- Administrador: agrega, cambia y borra el documento de una reserva ----------
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"holder_document":"9.876.543-2"}'::jsonb, 'El cliente envió su cédula')::text$$, :'w1'));
select pg_temp.ok((select holder_document from bookings where id = :'w1') = '98765432', 'E1. el administrador agrega el documento a una reserva de la web');
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"holder_document":"1020304050"}'::jsonb, 'Corrige el número')::text$$, :'w1'));
select pg_temp.ok((select holder_document from bookings where id = :'w1') = '1020304050', 'E2. lo cambia');
select pg_temp.ok((select reschedule_count from bookings where id = :'w1') = 0 and (select booking_status from bookings where id = :'w1') = 'confirmed', 'E2b. cambiar el documento no cuenta como reprogramación ni cambia el estado');
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"holder_document":""}'::jsonb, 'Lo pidió borrar')::text$$, :'w1'));
select pg_temp.ok((select holder_document from bookings where id = :'w1') is null, 'E3. un texto vacío lo borra');
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"holder_document":"7777777"}'::jsonb, 'De nuevo')::text$$, :'w1'));
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"holder_document":null}'::jsonb, 'Borrar con nulo')::text$$, :'w1'));
select pg_temp.ok((select holder_document from bookings where id = :'w1') is null, 'E3b. un nulo también lo borra');
select pg_temp.q(:'adm', format($$select admin_update_booking(%L, '{"notes":"solo una nota"}'::jsonb, 'Nota')::text$$, :'m1'));
select pg_temp.ok((select holder_document from bookings where id = :'m1') = '1234567890', 'E4. editar otro campo no toca el documento');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_update_booking(%L, '{"holder_document":"1"}'::jsonb, 'Muy corto')::text$$, :'m1')) like '%invalid_document%', 'E5. un documento inválido se rechaza al editar');
select pg_temp.ok((select holder_document from bookings where id = :'m1') = '1234567890', 'E5b. y el que había se conserva');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select admin_update_booking(%L, '{"holder_document":"5555555"}'::jsonb, 'No soy admin')::text$$, :'m1')) like '%forbidden%', 'E6. el asesor no cambia el documento de una reserva');

-- ---------- Auditoría: el número NUNCA queda en claro (la auditoría es inmutable) ----------
select pg_temp.ok((select new_values->>'holder_document' from audit_log where table_name = 'bookings' and record_id = :'m1' and action = 'insert') = '[dato personal]', 'A1. al crearse la venta, la auditoría guarda «[dato personal]» y no el número');
select pg_temp.ok((select count(*) from audit_log where table_name = 'bookings' and record_id = :'w1' and old_values ? 'holder_document' and new_values ? 'holder_document') >= 2, 'A2. los cambios de documento sí quedan registrados (que cambió, con quién y por qué)...');
select pg_temp.ok((select count(*) from audit_log where table_name = 'bookings' and record_id = :'w1' and reason = 'Corrige el número') = 1, 'A2b. ...con su motivo');
select pg_temp.ok((select count(*) from audit_log
                    where old_values::text ~ '(1234567890|98765432|1020304050|AB123456|7777777|52111222)' or new_values::text ~ '(1234567890|98765432|1020304050|AB123456|7777777|52111222)') = 0,
                  'A3. ningún número de documento aparece en claro en toda la auditoría');
