-- Pruebas de COTIZACIONES (crear, editar, enviar, anular, convertir en venta y pago en línea) contra Postgres real.
-- Ejecutar con supabase/tests/run.sh (después de las migraciones). Autónomo: crea sus propias cuentas y datos.
-- Falla (ON_ERROR_STOP) en la primera aserción rota.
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
\set prov 'c0000000-0000-0000-0000-0000000000a1'
\set provuser 'c0000000-0000-0000-0000-000000000003'
insert into auth.users (id, email) values (:'adm', 'q-admin@x.co'), (:'asesor', 'q-asesor@x.co'), (:'provuser', 'q-prov@x.co');
insert into providers (id, name) values (:'prov', 'Proveedor Q');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin Q'), (:'asesor', 'advisor', 'Laura Asesora');
insert into staff (user_id, role, full_name, provider_id) values (:'provuser', 'provider', 'Prov Q', :'prov');
-- Dos productos del catálogo: Parasail (lo siembra la base inactivo y sin precio; para la prueba se activa con un precio) y un producto
-- «Otro» que no es de la web (tour en bote), con una foto que subió el administrador.
select id as cab from sale_products where experience_id = 'parasail' limit 1 \gset
update sale_products set active = true, price_cop = 130000, times = '{17:00}' where id = :'cab';
insert into sale_products (name, price_cop, experience_id, active, photo_url) values ('Tour en bote', 150000, null, true, '/fotos/bote-0a1b2c3d4e5f.jpg') returning id as vel \gset

-- ---------- Crear ----------
-- Cotización del asesor: parasail del catálogo (2 adultos + 1 niño, con descuento) + un producto LIBRE a precio fijo (hotel).
select pg_temp.q(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object(
  'channel', 'whatsapp', 'first_name', 'Ana', 'last_name', 'Cotiza', 'phone', '+57 300 111 2233', 'document', '1.020.304',
  'email', 'Ana@Correo.co', 'hotel', 'Hotel Sol', 'message', 'Incluye recogida en el hotel', 'notes', 'Cliente de pauta',
  'valid_until', (current_date + 7)::text,
  'items', jsonb_build_array(
    jsonb_build_object('product_id', :'cab', 'date', (current_date + 10)::text, 'start_time', '17:00', 'adults', 2, 'children', 1, 'infants', 1, 'unit_price_cop', 130000, 'discount_cop', 20000),
    jsonb_build_object('name', 'Hotel Sol 2 noches', 'description', 'Habitación doble con desayuno', 'date', (current_date + 10)::text, 'adults', 2, 'per_person', false, 'unit_price_cop', 600000)
  )))) as q1 \gset
select pg_temp.ok((select total_cop from quotes where id = :'q1') = 130000 * 3 - 20000 + 600000, 'Q1. el total suma los productos: 3 × 130.000 − 20.000 + 600.000 (precio fijo)');
select pg_temp.ok((select deposit_cop from quotes where id = :'q1') = (select total_cop from quotes where id = :'q1'), 'Q2. sin «abono para confirmar», el cliente paga el total');
select pg_temp.ok((select count(*) from quote_items where quote_id = :'q1') = 2, 'Q3. guarda los 2 productos');
select pg_temp.ok((select name from quote_items where quote_id = :'q1' and position = 1) = (select name from sale_products where id = :'cab'), 'Q4. un producto del catálogo toma su nombre');
select pg_temp.ok((select experience_id from quote_items where quote_id = :'q1' and position = 1) = 'parasail' and (select experience_id from quote_items where quote_id = :'q1' and position = 2) is null, 'Q5. el del catálogo lleva su experiencia; el libre no');
select pg_temp.ok((select created_by from quotes where id = :'q1') = :'asesor'::uuid and (select status from quotes where id = :'q1') = 'open', 'Q6. queda abierta y a nombre del asesor');
select pg_temp.ok((select document from quotes where id = :'q1') = '1020304' and (select email from quotes where id = :'q1') = 'ana@correo.co' and (select phone from quotes where id = :'q1') = '+573001112233', 'Q7. documento, correo y celular normalizados');
select pg_temp.ok((select token from quotes where id = :'q1') ~ '^[0-9a-f]{64}$', 'Q8. enlace privado de 64 caracteres al azar');
select pg_temp.ok(quote_code((select number from quotes where id = :'q1')) ~ '^COT-[0-9]{4,}$', 'Q9. código COT-0001');

-- ---------- Validaciones ----------
select pg_temp.ok(pg_temp.err(:'asesor', $$select save_quote(null, '{"first_name":"A","phone":"300","valid_until":"2099-01-01","items":[]}')$$) = 'invalid_phone', 'V1. celular inválido');
select pg_temp.ok(pg_temp.err(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'A', 'phone', '3001112233', 'valid_until', (current_date + 3)::text, 'items', '[]'::jsonb))) = 'quote_items_required', 'V2. sin productos no se guarda');
select pg_temp.ok(pg_temp.err(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'A', 'phone', '3001112233', 'valid_until', (current_date - 1)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Plan', 'unit_price_cop', 1000))))) = 'invalid_valid_until', 'V3. la vigencia no puede estar en el pasado');
select pg_temp.ok(pg_temp.err(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'A', 'phone', '3001112233', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Plan', 'unit_price_cop', 1000, 'date', (current_date - 1)::text))))) = 'past_date', 'V4. la fecha de un producto no puede estar en el pasado');
select pg_temp.ok(pg_temp.err(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'A', 'phone', '3001112233', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Plan', 'unit_price_cop', 1000, 'discount_cop', 1000))))) = 'invalid_discount', 'V5. el descuento no puede igualar el valor');
select pg_temp.ok(pg_temp.err(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'A', 'phone', '3001112233', 'valid_until', (current_date + 3)::text, 'deposit_cop', 5000,
  'items', jsonb_build_array(jsonb_build_object('name', 'Plan', 'unit_price_cop', 1000))))) = 'invalid_deposit', 'V6. el abono para confirmar no supera el total');
select pg_temp.ok(pg_temp.err(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'A', 'phone', '3001112233', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Plan', 'unit_price_cop', 1000, 'adults', 0, 'children', 2))))) = 'invalid_pax', 'V7. al menos 1 adulto por producto (como en la venta manual)');
select pg_temp.ok(pg_temp.err(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'A', 'phone', '3001112233', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('product_id', 'c0000000-0000-0000-0000-00000000dead', 'unit_price_cop', 1000))))) = 'product_not_found', 'V8. producto del catálogo inexistente');
select pg_temp.ok(pg_temp.err(:'provuser', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'A', 'phone', '3001112233', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Plan', 'unit_price_cop', 1000))))) is not null, 'V9. un proveedor no cotiza');
select pg_temp.ok(pg_temp.err(:'provuser', 'select count(*) from quotes') is null and pg_temp.q(:'provuser', 'select count(*) from quotes') = '0', 'V10. un proveedor no ve cotizaciones');
select pg_temp.ok(pg_temp.err(:'asesor', format('insert into quotes (first_name, phone, valid_until) values (%L, %L, current_date)', 'X', '3001')) is not null, 'V11. nadie escribe directo en la tabla: solo por las funciones');
select pg_temp.ok(pg_temp.err(:'asesor', format('select quote_by_token(%L)', (select token from quotes where id = :'q1'))) is not null, 'V12. el enlace del cliente solo lo lee el servidor');
select pg_temp.ok(pg_temp.err(:'asesor', format('select quote_paid_online(%L, 1000, %L)', :'q1', 'X')) is not null, 'V13. solo el servidor registra un pago en línea');
select pg_temp.ok(pg_temp.err(:'asesor', format('select quote_make_sale(%L, 0, null, null, false, null, null, false, null)', :'q1')) is not null, 'V14. nadie llama directo la conversión interna');

-- ---------- Editar ----------
select pg_temp.q(:'adm', format($q$select save_quote(%L, %L::jsonb)$q$, :'q1', jsonb_build_object(
  'first_name', 'Ana', 'last_name', 'Cotiza', 'phone', '3001112233', 'document', '1020304', 'valid_until', (current_date + 7)::text, 'deposit_cop', 200000, 'hotel', 'Hotel Sol', 'notes', 'Cliente de pauta',
  'items', jsonb_build_array(
    jsonb_build_object('product_id', :'cab', 'date', (current_date + 10)::text, 'start_time', '17:00', 'adults', 2, 'children', 1, 'infants', 1, 'unit_price_cop', 130000, 'discount_cop', 20000),
    jsonb_build_object('name', 'Hotel Sol 2 noches', 'description', 'Habitación doble con desayuno', 'date', (current_date + 10)::text, 'adults', 2, 'per_person', false, 'unit_price_cop', 600000),
    jsonb_build_object('product_id', :'vel', 'date', (current_date + 11)::text, 'start_time', '05:00', 'adults', 2, 'unit_price_cop', 150000)
  )))) \gset
select pg_temp.ok((select count(*) from quote_items where quote_id = :'q1') = 3 and (select total_cop from quotes where id = :'q1') = 970000 + 300000, 'E1. al editar se agrega otro producto (tour en bote) y el total se recalcula');
select pg_temp.ok((select deposit_cop from quotes where id = :'q1') = 200000, 'E2. abono para confirmar: 200.000');
select pg_temp.ok((select created_by from quotes where id = :'q1') = :'asesor'::uuid, 'E3. editar no cambia quién la creó');

-- ---------- Enviada / anular / reabrir ----------
select pg_temp.q(:'asesor', format('select mark_quote_sent(%L)::text', :'q1')) \gset
select pg_temp.ok((select sent_at from quotes where id = :'q1') is not null, 'S1. queda la hora en que se envió');
select pg_temp.ok(pg_temp.err(:'asesor', format('select cancel_quote(%L, %L)', :'q1', 'x')) = 'reason_required', 'S2. anular pide motivo');
select pg_temp.q(:'asesor', format('select cancel_quote(%L, %L)::text', :'q1', 'El cliente lo pensará')) \gset
select pg_temp.ok((select status from quotes where id = :'q1') = 'cancelled', 'S3. anulada');
select pg_temp.ok(pg_temp.err(:'asesor', format('select convert_quote(%L, 0, null)', :'q1')) = 'quote_closed', 'S4. una anulada no se convierte en venta');
select pg_temp.q(:'asesor', format('select reopen_quote(%L)::text', :'q1')) \gset
select pg_temp.ok((select status from quotes where id = :'q1') = 'open' and (select cancel_reason from quotes where id = :'q1') is null, 'S5. reabierta');

-- ---------- Lo que ve el cliente ----------
select quote_by_token((select token from quotes where id = :'q1'), true) as pub \gset
select pg_temp.ok((:'pub'::jsonb->>'state') = 'open' and (:'pub'::jsonb->>'seller') = 'Laura Asesora' and jsonb_array_length(:'pub'::jsonb->'items') = 3, 'P1. el cliente ve su cotización abierta, sus 3 productos y quién lo atiende');
select pg_temp.ok(not (:'pub'::jsonb ? 'notes') and not (:'pub'::jsonb ? 'phone') and not (:'pub'::jsonb ? 'created_by') and not (:'pub'::jsonb ? 'token'), 'P2. sin notas internas, celular, id de usuario ni el enlace');
select pg_temp.ok((select views from quotes where id = :'q1') = 1 and (select first_viewed_at from quotes where id = :'q1') is not null, 'P3. se cuenta la visita');
select quote_by_token((select token from quotes where id = :'q1'), false) \gset
select pg_temp.ok((select views from quotes where id = :'q1') = 1, 'P4. el PDF del panel no cuenta como visita del cliente');
select pg_temp.ok(quote_by_token('abc', true) is null and quote_by_token(repeat('0', 64), true) is null, 'P5. un enlace inventado no devuelve nada');

-- ---------- Convertir en venta (el cliente pagó por transferencia; lo registra el asesor) ----------
select pg_temp.ok(pg_temp.err(:'asesor', format('select convert_quote(%L, 2000000, %L)', :'q1', 'transferencia')) = 'amount_exceeds_balance', 'C1. el pago no supera el total');
select pg_temp.ok(pg_temp.err(:'asesor', format('select convert_quote(%L, 1000, %L)', :'q1', 'bitcoin')) = 'invalid_method', 'C2. medio de pago válido');
select pg_temp.q(:'asesor', format('select convert_quote(%L, 500000, %L)', :'q1', 'transferencia')) as b1 \gset
select pg_temp.ok((select status from quotes where id = :'q1') = 'sold' and (select group_id from quotes where id = :'q1') = :'b1'::uuid, 'C3. la cotización queda vendida y apunta a la venta');
select pg_temp.ok((select count(*) from bookings where group_id = :'b1') = 3, 'C4. se crea una reserva por producto, todas con el mismo group_id');
select pg_temp.ok((select count(*) from quote_items where quote_id = :'q1' and booking_id is not null) = 3, 'C5. cada producto apunta a su reserva');
select pg_temp.ok((select sum(amount_cop) from payments p join bookings b on b.id = p.booking_id where b.group_id = :'b1') = 500000, 'C6. el pago se reparte entre las reservas y suma exacto 500.000');
select pg_temp.ok((select bool_and(p.status = 'pending_verification') from payments p join bookings b on b.id = p.booking_id where b.group_id = :'b1'), 'C7. el abono del asesor queda por verificar');
select pg_temp.ok((select bool_and(source = 'manual' and booking_status = 'confirmed' and advisor_id = :'asesor'::uuid and sale_channel = 'whatsapp' and holder_name = 'Ana Cotiza' and lodging = 'Hotel Sol' and holder_document = '1020304') from bookings where group_id = :'b1'), 'C8. reservas confirmadas, del asesor que cotizó, con los datos del cliente');
select pg_temp.ok((select b.total_cop - b.discount_cop from bookings b join quote_items i on i.booking_id = b.id where i.quote_id = :'q1' and i.position = 1) = 370000
              and (select b.adults || '/' || b.children || '/' || b.infants from bookings b join quote_items i on i.booking_id = b.id where i.quote_id = :'q1' and i.position = 1) = '2/1/1'
              and (select b.experience_id from bookings b join quote_items i on i.booking_id = b.id where i.quote_id = :'q1' and i.position = 1) = 'parasail', 'C9. el parasail: valor 370.000, 2 adultos, 1 niño, 1 infante');
select pg_temp.ok((select b.experience_id || '|' || b.plan_name || '|' || (b.total_cop - b.discount_cop) from bookings b join quote_items i on i.booking_id = b.id where i.quote_id = :'q1' and i.position = 2) = 'otro|Hotel Sol 2 noches|600000', 'C10. el producto libre queda como «otro», con su nombre y su precio fijo');
select pg_temp.ok((select b.notes from bookings b join quote_items i on i.booking_id = b.id where i.quote_id = :'q1' and i.position = 2) like 'COT-%Habitación doble con desayuno%', 'C11. la reserva dice de qué cotización viene');
select pg_temp.ok((select count(*) from admin_bookings where id in (select booking_id from quote_items where quote_id = :'q1') and is_sale) = 3, 'C12. las 3 reservas cuentan como venta en el panel');
select pg_temp.ok(pg_temp.err(:'asesor', format('select convert_quote(%L, 0, null)', :'q1')) = 'quote_closed', 'C13. no se convierte dos veces');
select pg_temp.ok(pg_temp.err(:'asesor', format($q$select save_quote(%L, '{}'::jsonb)$q$, :'q1')) = 'quote_closed', 'C14. una vendida ya no se edita');

-- El administrador convierte con 0 de abono (venta sin pago aún) y una cotización sin fecha no se convierte.
select pg_temp.q(:'adm', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'Beto', 'phone', '3002223344', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Traslado aeropuerto', 'unit_price_cop', 40000, 'adults', 3))))) as q2 \gset
select pg_temp.ok(pg_temp.err(:'adm', format('select convert_quote(%L, 0, null)', :'q2')) = 'quote_item_date_required', 'C15. para venderse, cada producto necesita su fecha');
select pg_temp.q(:'adm', format($q$select save_quote(%L, %L::jsonb)$q$, :'q2', jsonb_build_object('first_name', 'Beto', 'phone', '3002223344', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Traslado aeropuerto', 'unit_price_cop', 40000, 'adults', 3, 'date', (current_date + 2)::text))))) \gset
select pg_temp.q(:'adm', format('select convert_quote(%L, 120000, %L)', :'q2', 'nequi')) as b2 \gset
select pg_temp.ok((select group_id from bookings where id = :'b2') is null, 'C16. una sola reserva: sin group_id (como hasta ahora)');
select pg_temp.ok((select status from payments where booking_id = :'b2') = 'approved' and (select payment_status from admin_bookings where id = :'b2') = 'paid', 'C17. el abono del administrador queda aprobado y la venta pagada');

-- ---------- Pago en línea (webhook de Bold) ----------
select pg_temp.q(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'Caro', 'phone', '3003334455', 'valid_until', (current_date + 3)::text, 'deposit_cop', 100000,
  'items', jsonb_build_array(jsonb_build_object('product_id', :'vel', 'unit_price_cop', 150000, 'adults', 2, 'date', (current_date + 4)::text, 'start_time', '05:00'))))) as q3 \gset
select quote_paid_online(:'q3', 100000, 'PAY-Q3') as r3 \gset
select pg_temp.ok((:'r3'::jsonb->>'status') = 'sold', 'O1. el pago en línea convierte sola la cotización');
select pg_temp.ok((select kind || '|' || status || '|' || method || '|' || provider_txn_id || '|' || amount_cop from payments p join quote_items i on i.booking_id = p.booking_id where i.quote_id = :'q3') = 'online|approved|bold|PAY-Q3|100000', 'O2. queda el pago de Bold aprobado en el ledger');
select pg_temp.ok((select b.advisor_id from bookings b join quote_items i on i.booking_id = b.id where i.quote_id = :'q3') = :'asesor'::uuid, 'O3. la venta queda a nombre del asesor que cotizó');
select quote_paid_online(:'q3', 100000, 'PAY-Q3') as r3b \gset
select pg_temp.ok((:'r3b'::jsonb->>'status') = 'already_sold' and (select count(*) from payments p join quote_items i on i.booking_id = p.booking_id where i.quote_id = :'q3') = 1, 'O4. un aviso repetido no crea otra venta ni otro pago');

-- Pago en línea que NO se puede convertir (no hay cupo): el pago queda guardado y el asesor la convierte después.
insert into inventory_turns (experience_id, turn, capacity) values ('parasail', '17:00', 2) on conflict (experience_id, turn) do update set capacity = 2, active = true;
select pg_temp.q(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'Dani', 'phone', '3004445566', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('product_id', :'cab', 'unit_price_cop', 130000, 'adults', 4, 'date', (current_date + 20)::text, 'start_time', '17:00'))))) as q4 \gset
select quote_paid_online(:'q4', 520000, 'PAY-Q4') as r4 \gset
select pg_temp.ok((:'r4'::jsonb->>'status') = 'paid_not_converted' and (select status from quotes where id = :'q4') = 'open', 'O5. sin cupo: no se crea la venta, la cotización sigue abierta');
select pg_temp.ok((select online_paid_cop from quotes where id = :'q4') = 520000 and (select convert_error from quotes where id = :'q4') is not null, 'O6. el pago queda guardado con el motivo');
select pg_temp.ok((quote_by_token((select token from quotes where id = :'q4'), false)->>'state') = 'paid', 'O7. el cliente ve que su pago llegó');
select pg_temp.ok(pg_temp.err(:'asesor', format('select cancel_quote(%L, %L)', :'q4', 'ya no hay cupo')) = 'quote_paid_online', 'O8. una cotización pagada no se anula');
select pg_temp.ok(pg_temp.err(:'asesor', format($q$select save_quote(%L, '{}'::jsonb)$q$, :'q4')) = 'quote_paid_online', 'O9. ni se edita: primero se resuelve el pago');
update inventory_turns set capacity = 10 where experience_id = 'parasail' and turn = '17:00';
select pg_temp.q(:'asesor', format('select convert_quote(%L, 1, %L)', :'q4', 'efectivo')) as b4 \gset
select pg_temp.ok((select status from quotes where id = :'q4') = 'sold' and (select convert_error from quotes where id = :'q4') is null, 'O10. con cupo, el asesor la convierte');
select pg_temp.ok((select kind || '|' || status || '|' || amount_cop || '|' || provider_txn_id from payments where booking_id = :'b4') = 'online|approved|520000|PAY-Q4', 'O11. usa el pago en línea (no el que escribió el asesor)');

-- Pago en línea de una cotización anulada: el pago se guarda, no se vende sola.
select pg_temp.q(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'Eva', 'phone', '3005556677', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Plan especial', 'unit_price_cop', 50000, 'date', (current_date + 2)::text))))) as q5 \gset
select pg_temp.q(:'asesor', format('select cancel_quote(%L, %L)::text', :'q5', 'cambió de planes')) \gset
select quote_paid_online(:'q5', 50000, 'PAY-Q5') as r5 \gset
select pg_temp.ok((:'r5'::jsonb->>'status') = 'paid_not_converted' and (select online_paid_cop from quotes where id = :'q5') = 50000, 'O12. anulada pero pagada: el pago queda guardado para que el equipo decida');

-- ---------- Enlaces cortos (migración 20270103000000_quote_short_links.sql) ----------
select pg_temp.ok((select bool_and(slug ~ '^[2-9A-HJ-NP-Z]{8}$') from quotes), 'L1. cada cotización tiene un código corto de 8 caracteres (sin 0/O ni 1/I)');
select pg_temp.ok((select count(distinct slug) = count(*) from quotes), 'L2. los códigos no se repiten');
select pg_temp.ok((quote_by_token((select slug from quotes where id = :'q3'), false)->>'code') = quote_code((select number from quotes where id = :'q3')), 'L3. el código corto abre la cotización');
select pg_temp.ok((quote_by_token(lower((select slug from quotes where id = :'q3')), false)->>'slug') = (select slug from quotes where id = :'q3'), 'L4. también en minúsculas, y devuelve su código');
select pg_temp.ok((quote_by_token((select token from quotes where id = :'q3'), false)->>'slug') = (select slug from quotes where id = :'q3'), 'L5. el enlace largo de antes sigue funcionando');
select pg_temp.ok(quote_by_token('ABCDEFGH0K', false) is null and quote_by_token('ZZZZZZZZZZ', false) is null, 'L6. un código inventado o con caracteres que no se usan no abre nada');
select pg_temp.ok(pg_temp.err(:'asesor', 'select quote_new_slug()') is not null, 'L7. nadie llama directo al generador de códigos');
-- Código de 8 (migración 20270114000000_quote_short_code_8.sql): los enlaces de 10 que ya se enviaron siguen abriendo.
update quotes set slug = 'K7P2QX9MHT' where id = :'q3';
select pg_temp.ok((quote_by_token('K7P2QX9MHT', false)->>'id') = :'q3' and (quote_by_token('k7p2qx9mht', false)->>'slug') = 'K7P2QX9MHT', 'L8. un código de 10 de antes sigue abriendo su cotización');
select pg_temp.ok(quote_by_token('K7P2QX9', false) is null and quote_by_token('K7P2QX9MH', false) is null and quote_by_token('K7P2QX9MHTX', false) is null, 'L9. 7, 9 u 11 caracteres no abren nada');
select pg_temp.ok((select bool_and(quote_new_slug() ~ '^[2-9A-HJ-NP-Z]{8}$') from generate_series(1, 2000)), 'L10. el generador saca siempre 8 caracteres del alfabeto');
select pg_temp.ok((select count(distinct c) from (select regexp_split_to_table(string_agg(quote_new_slug(), ''), '') c from generate_series(1, 2000)) x) = 32, 'L11. y usa las 32 letras (no se queda en unas pocas)');
update quotes set slug = quote_new_slug() where id = :'q3';

-- ---------- Fotos de los productos (migración 20270104000000_product_photos.sql) ----------
select pg_temp.ok((select photo_url from sale_products where id = :'cab') = '/photos/parasail-700.jpg' and (select photo_url from sale_products where id = :'vel') = '/fotos/bote-0a1b2c3d4e5f.jpg', 'F1. el parasail arranca con la foto de la web (JPG); el producto «Otro», con la que se subió');
select pg_temp.ok((select (quote_by_token(token, false)->'items'->0->>'photo') from quotes where id = :'q3') = '/fotos/bote-0a1b2c3d4e5f.jpg', 'F2. el cliente ve la foto del producto del catálogo');
select pg_temp.ok((select (quote_by_token(token, false)->'items'->0->'photo') from quotes where id = :'q5') = 'null'::jsonb, 'F3. un producto libre no trae foto');
select pg_temp.ok(pg_temp.err(:'asesor', format('select admin_set_product_photo(%L, %L)', :'vel', '/fotos/x.jpg')) is not null, 'F4. el asesor no cambia fotos');
select pg_temp.ok(pg_temp.err(:'adm', format('select admin_set_product_photo(%L, %L)', :'vel', 'https://otro-sitio.com/x.jpg')) = 'invalid_photo', 'F5. no se guardan fotos de otros sitios');
select pg_temp.ok(pg_temp.err(:'adm', format('select admin_set_product_photo(%L, %L)', :'vel', '/fotos/../../secreto.jpg')) = 'invalid_photo', 'F6. ni rutas raras');
select pg_temp.q(:'adm', format('select admin_set_product_photo(%L, %L)::text', :'vel', '/fotos/abcd1234-0a1b2c3d4e5f.jpg')) \gset
select pg_temp.ok((select (quote_by_token(token, false)->'items'->0->>'photo') from quotes where id = :'q3') = '/fotos/abcd1234-0a1b2c3d4e5f.jpg', 'F7. el administrador la cambia y la cotización muestra la nueva');
select pg_temp.q(:'adm', format('select admin_set_product_photo(%L, null)::text', :'vel')) \gset
select pg_temp.ok((select photo_url from sale_products where id = :'vel') is null, 'F8. y la puede quitar');

-- ---------- Foto propia de cada producto (migración 20270106000000_quote_item_photos.sql) ----------
select pg_temp.q(:'adm', format('select admin_set_product_photo(%L, %L)::text', :'vel', '/fotos/bote-0a1b2c3d4e5f.jpg')) \gset
select pg_temp.q(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'Gina', 'phone', '3006667788', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(
    jsonb_build_object('name', 'Hotel Decameron 3 noches', 'per_person', false, 'unit_price_cop', 900000, 'photo_url', '/fotos/q-0a1b2c3d4e5f.jpg'),
    jsonb_build_object('product_id', :'vel', 'unit_price_cop', 150000, 'photo_url', '/fotos/q-ffffeeee0000.jpg'),
    jsonb_build_object('product_id', :'vel', 'unit_price_cop', 150000),
    jsonb_build_object('name', 'Traslado aeropuerto', 'unit_price_cop', 40000))))) as q6 \gset
select quote_by_token((select slug from quotes where id = :'q6'), false) as pub6 \gset
select pg_temp.ok((:'pub6'::jsonb->'items'->0->>'photo') = '/fotos/q-0a1b2c3d4e5f.jpg', 'P6a. un producto LIBRE muestra su foto propia');
select pg_temp.ok((:'pub6'::jsonb->'items'->1->>'photo') = '/fotos/q-ffffeeee0000.jpg', 'P6b. uno del catálogo con foto propia muestra la suya, no la del catálogo');
select pg_temp.ok((:'pub6'::jsonb->'items'->2->>'photo') = '/fotos/bote-0a1b2c3d4e5f.jpg', 'P6c. uno del catálogo sin foto propia usa la del catálogo');
select pg_temp.ok((:'pub6'::jsonb->'items'->3->'photo') = 'null'::jsonb, 'P6d. uno libre sin foto, sin foto');
select pg_temp.ok(pg_temp.err(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'Gina', 'phone', '3006667788', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Hotel', 'unit_price_cop', 1000, 'photo_url', 'https://otro-sitio.com/x.jpg'))))) = 'invalid_photo', 'P6e. no se aceptan fotos de otros sitios');
select pg_temp.ok(pg_temp.err(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'Gina', 'phone', '3006667788', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Hotel', 'unit_price_cop', 1000, 'photo_url', '/photos/parasail-700.jpg'))))) = 'invalid_photo', 'P6f. la foto propia es una subida (/fotos/), no una de la web');
-- Editar sin mandar la foto la quita (el panel siempre manda la que quiere conservar).
select pg_temp.q(:'asesor', format($q$select save_quote(%L, %L::jsonb)$q$, :'q6', jsonb_build_object('first_name', 'Gina', 'phone', '3006667788', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Hotel Decameron 3 noches', 'per_person', false, 'unit_price_cop', 900000))))) \gset
select pg_temp.ok((select photo_url from quote_items where quote_id = :'q6') is null, 'P6g. al editar se puede quitar la foto propia');

-- ---------- Abonado y saldo en el PDF / enlace (migración 20270107000000_quote_paid_balance.sql) ----------
-- q1: vendida con 500.000 de abono (asesor, por verificar) sobre 1.270.000.
select quote_by_token((select slug from quotes where id = :'q1'), false) as pub1 \gset
select pg_temp.ok((:'pub1'::jsonb->>'paid_cop')::int = 500000 and (:'pub1'::jsonb->>'balance_cop')::int = 770000, 'A1. vendida: muestra lo abonado (aunque esté por verificar) y el saldo');
-- Se registra otro abono después de la venta: el PDF lo refleja solo.
select pg_temp.q(:'adm', format('select report_manual_payment(%L, 300000, %L)::text', (select booking_id from quote_items where quote_id = :'q1' and position = 2), 'efectivo')) \gset
select quote_by_token((select slug from quotes where id = :'q1'), false) as pub1b \gset
select pg_temp.ok((:'pub1b'::jsonb->>'paid_cop')::int = 800000 and (:'pub1b'::jsonb->>'balance_cop')::int = 470000, 'A2. un abono posterior actualiza lo abonado y el saldo');
-- q3: vendida por pago en línea (100.000 de 300.000).
select pg_temp.ok((quote_by_token((select slug from quotes where id = :'q3'), false)->>'paid_cop')::int = 100000 and (quote_by_token((select slug from quotes where id = :'q3'), false)->>'balance_cop')::int = 200000, 'A3. pagada en línea: abonado 100.000, saldo 200.000');
-- q2 (vendida con el total por el admin): saldo 0.
select pg_temp.ok((quote_by_token((select slug from quotes where id = :'q2'), false)->>'balance_cop')::int = 0, 'A4. pagada completa: saldo 0');
-- Abierta sin pagar: abonado 0 y saldo = total.
select pg_temp.ok((quote_by_token((select slug from quotes where id = :'q6'), false)->>'paid_cop')::int = 0 and (quote_by_token((select slug from quotes where id = :'q6'), false)->>'balance_cop')::int = (select total_cop from quotes where id = :'q6'), 'A5. abierta: abonado 0, saldo = total');

-- ---------- Ningún pago de Bold se pierde (migración 20270112000000_quote_safe_payments_send_delete.sql) ----------
-- q5 (O12): anulada mientras el cliente pagaba.
select pg_temp.ok((select status from quotes where id = :'q5') = 'open' and (select convert_error from quotes where id = :'q5') = 'quote_cancelled'
  and (select cancel_reason from quotes where id = :'q5') = 'cambió de planes', 'G1. anulada mientras el cliente pagaba: vuelve a abierta como «Pagó en línea · por convertir», con el motivo a la vista');
select pg_temp.ok((quote_by_token((select slug from quotes where id = :'q5'), false)->>'state') = 'paid', 'G2. y el cliente ve que su pago llegó (no «ya no está activa»)');
select quote_paid_online(:'q5', 50000, 'PAY-Q5') as g3 \gset
select pg_temp.ok((:'g3'::jsonb->>'status') = 'duplicate', 'G3. el mismo pago repetido no hace nada');
select quote_paid_online(:'q5', 50000, 'TXN-ESCRITO-DISTINTO') as g3b \gset
select pg_temp.ok((:'g3b'::jsonb->>'status') = 'duplicate', 'G3b. el mismo pago visto por la conciliación (mismo valor, id escrito distinto) tampoco cuenta doble');
select quote_paid_online(:'q5', 20000, 'PAY-Q5-B') as g4 \gset
select pg_temp.ok((:'g4'::jsonb->>'status') = 'extra_payment' and (select online_paid_cop from quotes where id = :'q5') = 50000, 'G4. un segundo pago distinto no se suma: se avisa para revisarlo a mano');

-- q2: vendida a mano por el administrador (3 × 40.000, pagado con Nequi) y llega un pago de Bold.
select quote_paid_online(:'q2', 24000, 'PAY-LATE') as g5 \gset
select pg_temp.ok((:'g5'::jsonb->>'status') = 'paid_after_sale', 'G5. pago de Bold con la cotización ya vendida: no se ignora');
select pg_temp.ok((select kind || '|' || status || '|' || method || '|' || amount_cop || '|' || provider_txn_id from payments where booking_id = :'b2' and source = 'webhook')
  = 'manual|pending_verification|bold|24000|PAY-LATE', 'G6. queda en la reserva como pago de Bold «por verificar» (el administrador lo aprueba o lo rechaza)');
select quote_paid_online(:'q2', 24000, 'PAY-LATE') as g7 \gset
select pg_temp.ok((:'g7'::jsonb->>'status') = 'already_sold' and (select count(*) from payments where booking_id = :'b2' and source = 'webhook') = 1, 'G7. el mismo aviso repetido no lo registra dos veces');
select pg_temp.ok(pg_temp.err(:'adm', format('select verify_payment(%L, true, null)', (select id from payments where booking_id = :'b2' and source = 'webhook'))) = 'amount_exceeds_balance',
  'G8. si era un pago doble (ya estaba pagada), no se puede aprobar: se rechaza y se reembolsa');

-- q1: vendida a mano con 2 productos: el pago tardío se reparte entre sus reservas.
select quote_paid_online(:'q1', 100000, 'PAY-LATE-2') as g9 \gset
select pg_temp.ok((:'g9'::jsonb->>'status') = 'paid_after_sale'
  and (select count(*) from payments p join quote_items i on i.booking_id = p.booking_id where i.quote_id = :'q1' and p.provider_txn_id = 'PAY-LATE-2') = (select count(*) from quote_items where quote_id = :'q1')
  and (select sum(amount_cop) from payments p join quote_items i on i.booking_id = p.booking_id where i.quote_id = :'q1' and p.provider_txn_id = 'PAY-LATE-2') = 100000,
  'G9. con varios productos se reparte entre sus reservas y la suma da exacto');

-- Pago por un valor distinto al del link vigente (el asesor cambió el abono y el cliente pagó el link viejo).
select pg_temp.q(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'Hugo', 'phone', '3007778899', 'valid_until', (current_date + 3)::text, 'deposit_cop', 60000,
  'items', jsonb_build_array(jsonb_build_object('name', 'Tour en lancha', 'unit_price_cop', 100000, 'adults', 2, 'date', (current_date + 5)::text))))) as q7 \gset
select quote_paid_online(:'q7', 40000, 'PAY-Q7', false) as g10 \gset
select pg_temp.ok((:'g10'::jsonb->>'status') = 'paid_not_converted' and (select status from quotes where id = :'q7') = 'open'
  and (select online_paid_cop from quotes where id = :'q7') = 40000 and (select convert_error from quotes where id = :'q7') = 'amount_mismatch',
  'G10. otro valor: el pago queda guardado en la cotización («Pagó en línea»), sin venderse sola');
select pg_temp.q(:'asesor', format('select convert_quote(%L, 0, null)', :'q7')) as b7 \gset
select pg_temp.ok((select status from quotes where id = :'q7') = 'sold' and (select kind || '|' || status || '|' || amount_cop from payments where booking_id = :'b7') = 'online|approved|40000',
  'G11. el asesor la convierte con ese pago');
select pg_temp.ok(pg_temp.err(:'asesor', format('select quote_paid_online(%L, 1000, %L, true)', :'q7', 'X')) is not null, 'G12. solo el servidor registra un pago en línea (firma nueva)');

-- ---------- Eliminar una cotización ----------
\set asesor2 'c0000000-0000-0000-0000-000000000004'
insert into auth.users (id, email) values (:'asesor2', 'q-asesor2@x.co');
insert into staff (user_id, role, full_name) values (:'asesor2', 'advisor', 'Pedro Asesor');
select pg_temp.q(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'Iris', 'phone', '3008889900', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('product_id', :'cab', 'unit_price_cop', 130000, 'adults', 2, 'date', (current_date + 6)::text))))) as q8 \gset
select pg_temp.ok(pg_temp.err(:'asesor', format('select delete_quote(%L, %L)', :'q8', 'x')) = 'reason_required', 'D1. eliminar pide motivo');
select pg_temp.ok(pg_temp.err(:'asesor2', format('select delete_quote(%L, %L)', :'q8', 'pagó por la web')) = 'quote_not_yours', 'D2. un asesor no elimina la cotización de otro');
select pg_temp.ok(pg_temp.err(:'provuser', format('select delete_quote(%L, %L)', :'q8', 'pagó por la web')) is not null, 'D3. un proveedor no elimina cotizaciones');
update quotes set bold_link_id = 'LNK_X', bold_link_at = now() - interval '5 minutes' where id = :'q8';
select pg_temp.ok(pg_temp.err(:'asesor', format('select delete_quote(%L, %L)', :'q8', 'pagó por la web')) = 'quote_payment_in_progress', 'D4. con un link de Bold de hace poco no se elimina (el cliente podría estar pagando)');
update quotes set bold_link_at = now() - interval '2 hours' where id = :'q8';
select pg_temp.q(:'asesor', format('select delete_quote(%L, %L)::text', :'q8', 'El cliente pagó por la web')) \gset
select pg_temp.ok(not exists (select 1 from quotes where id = :'q8') and not exists (select 1 from quote_items where quote_id = :'q8'), 'D5. el asesor que la creó la elimina (con sus productos)');
select pg_temp.ok((select reason from audit_log where table_name = 'quotes' and action = 'delete' and record_id = :'q8') like '%El cliente pagó por la web%', 'D6. queda en Auditoría con el motivo');
select pg_temp.ok(pg_temp.err(:'adm', format('select delete_quote(%L, %L)', :'q1', 'ya no sirve')) = 'quote_sold', 'D7. una vendida no se elimina');
select pg_temp.ok(pg_temp.err(:'adm', format('select delete_quote(%L, %L)', :'q5', 'ya no sirve')) = 'quote_paid_online', 'D8. una con pago en línea tampoco');
select pg_temp.q(:'asesor', format($q$select save_quote(null, %L::jsonb)$q$, jsonb_build_object('first_name', 'Juan', 'phone', '3009990011', 'valid_until', (current_date + 3)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Plan', 'unit_price_cop', 50000))))) as q9 \gset
select pg_temp.q(:'adm', format('select delete_quote(%L, %L)::text', :'q9', 'Duplicada')) \gset
select pg_temp.ok(not exists (select 1 from quotes where id = :'q9'), 'D9. el administrador elimina la de cualquier asesor');

-- ---------- Constancia del envío por WhatsApp (Superchat) ----------
select pg_temp.ok(pg_temp.err(:'asesor', format('select quote_sent_whatsapp(%L)', :'q6')) is not null, 'W1. solo el servidor marca el envío por WhatsApp');
select quote_sent_whatsapp(:'q6');
select quote_sent_whatsapp(:'q6');
select pg_temp.ok((select wa_sends from quotes where id = :'q6') = 2 and (select wa_sent_at from quotes where id = :'q6') is not null and (select sent_at from quotes where id = :'q6') is not null,
  'W2. cuenta los envíos y la deja como enviada');

-- ---------- Envío en 4 pasos (migración 20270113000000_quote_wa_send_steps.sql): cada paso sale una sola vez ----------
select gen_random_uuid() as run1, gen_random_uuid() as run2, gen_random_uuid() as run3 \gset
select wa_sends as sends0 from quotes where id = :'q6' \gset
select pg_temp.ok(pg_temp.err(:'asesor', format('select quote_wa_step(%L, %L, 1, %L)', :'q6', :'run1', 'begin')) is not null, 'M1. solo el servidor mueve el envío por pasos');
select quote_wa_step(:'q6', :'run1', 1, 'begin', :'asesor') as r \gset
select pg_temp.ok(:'r'::jsonb = '{"action": "send"}' and (select claim_step from quote_wa_sends where id = :'run1') = 1, 'M2. el paso 1 de un envío nuevo se puede mandar');
select pg_temp.ok(quote_wa_step(:'q6', :'run1', 2, 'begin')->>'error' = 'send_out_of_order', 'M3. el PDF no sale antes que la presentación');
select pg_temp.ok(quote_wa_step(:'q6', :'run1', 1, 'begin')->>'error' = 'send_in_progress', 'M4. el mismo paso pedido dos veces a la vez: solo uno lo manda');
select pg_temp.ok(quote_wa_step(:'q6', :'run2', 1, 'begin')->>'error' = 'send_in_progress', 'M5. otro envío de la misma cotización espera a que termine el que va');
select quote_wa_step(:'q6', :'run1', 1, 'accepted', null, 'mr_1');
update quote_wa_sends set claim_at = now() - interval '5 minutes' where id = :'run1';
select pg_temp.ok(quote_wa_step(:'q6', :'run1', 1, 'begin') = '{"action": "check", "message_id": "mr_1"}', 'M6. si Superchat ya lo aceptó, se revisa su estado: no se reenvía');
select quote_wa_step(:'q6', :'run1', 1, 'ok');
select pg_temp.ok(quote_wa_step(:'q6', :'run1', 1, 'begin') = '{"action": "done", "message_id": "mr_1"}', 'M7. un paso que ya salió no se repite al reintentar');
select quote_wa_step(:'q6', :'run1', 2, 'begin'); select quote_wa_step(:'q6', :'run1', 2, 'accepted', null, 'mr_2'); select quote_wa_step(:'q6', :'run1', 2, 'unconfirmed');
select quote_wa_step(:'q6', :'run1', 3, 'begin'); select quote_wa_step(:'q6', :'run1', 3, 'accepted', null, 'mr_3'); select quote_wa_step(:'q6', :'run1', 3, 'ok');
select quote_wa_step(:'q6', :'run1', 4, 'begin'); select quote_wa_step(:'q6', :'run1', 4, 'accepted', null, 'mr_4'); select quote_wa_step(:'q6', :'run1', 4, 'failed', null, null, 'not_delivered');
select pg_temp.ok((select failed_step = 4 and failed_reason = 'not_delivered' and not steps ? '4' and (steps->'2'->>'confirmed')::boolean = false and done_at is null from quote_wa_sends where id = :'run1')
  and (select wa_sends from quotes where id = :'q6') = :sends0, 'M8. si falla el paso 4 queda dicho cuál y por qué, y la cotización NO cuenta como enviada');
select quote_wa_step(:'q6', :'run1', 4, 'begin') as r \gset
select pg_temp.ok(:'r'::jsonb = '{"action": "send"}' and (select failed_step from quote_wa_sends where id = :'run1') is null, 'M9. reintentar retoma solo el paso que faltaba');
select quote_wa_step(:'q6', :'run1', 4, 'accepted', null, 'mr_4b');
select quote_wa_step(:'q6', :'run1', 4, 'ok') as r \gset
select pg_temp.ok(:'r'::jsonb = '{"ok": true, "done": true}' and (select done_at from quote_wa_sends where id = :'run1') is not null
  and (select wa_sends from quotes where id = :'q6') = :sends0 + 1 and (select wa_sent_at > now() - interval '1 minute' from quotes where id = :'q6'), 'M10. con los 4 pasos la cotización queda enviada (una vez)');
select quote_wa_step(:'q6', :'run1', 4, 'ok') as r \gset
select pg_temp.ok(:'r'::jsonb->>'done' = 'true' and (select wa_sends from quotes where id = :'q6') = :sends0 + 1, 'M11. confirmar el último paso otra vez no la cuenta dos veces');
select pg_temp.ok(quote_wa_step(:'q6', :'run1', 2, 'begin')->>'action' = 'done' and quote_wa_step(:'q6', :'run1', 4, 'begin')->>'action' = 'done', 'M12. un envío completo no repite ningún mensaje');
select pg_temp.ok(quote_wa_step(:'q6', :'run2', 1, 'begin')->>'error' = 'quote_just_sent', 'M13. un doble clic justo después de enviarla no la manda otra vez');
update quote_wa_sends set done_at = now() - interval '2 minutes', started_at = now() - interval '3 minutes' where id = :'run1';
select pg_temp.ok(quote_wa_step(:'q6', :'run2', 1, 'begin')->>'action' = 'send', 'M14. pasado el minuto se puede volver a enviar (envío nuevo)');
select pg_temp.ok(quote_wa_step(:'q6', :'run1', 3, 'begin')->>'error' = 'send_replaced', 'M15. un envío viejo no se mezcla con el nuevo');
select quote_wa_step(:'q6', :'run2', 1, 'accepted', null, 'mr_5'); select quote_wa_step(:'q6', :'run2', 1, 'ok');
update quote_wa_sends set updated_at = now() - interval '3 minutes', started_at = now() - interval '3 minutes' where id = :'run2';
select pg_temp.ok(quote_wa_step(:'q6', :'run3', 1, 'begin')->>'action' = 'send', 'M16. un envío que quedó a medias (se cerró la pestaña) no bloquea uno nuevo');
select pg_temp.ok(quote_wa_step(:'q6', :'run2', 2, 'begin')->>'error' = 'send_replaced', 'M17. y el viejo ya no puede seguir: no se mezclan mensajes de dos envíos');
select pg_temp.ok(quote_wa_step(:'q1', :'run3', 2, 'begin')->>'error' = 'send_not_found' and quote_wa_step(:'q6', gen_random_uuid(), 3, 'begin')->>'error' = 'send_not_found', 'M18. un envío de otra cotización o inexistente no se mueve');
create or replace function pg_temp.fails(sql text) returns text language plpgsql as
$$ declare m text; begin begin execute sql; exception when others then m := sqlerrm; end; return m; end $$;
select pg_temp.ok(pg_temp.fails(format('select quote_wa_step(%L, %L, 5, %L)', :'q6', :'run3', 'begin')) = 'invalid_input'
  and pg_temp.fails(format('select quote_wa_step(%L, %L, 1, %L)', :'q6', :'run3', 'otro')) = 'invalid_input'
  and pg_temp.fails(format('select quote_wa_step(%L, %L, 1, %L)', :'q6', :'run3', 'accepted')) = 'invalid_input', 'M19. solo pasos del 1 al 4, eventos conocidos y un mensaje aceptado lleva su id');
select pg_temp.ok(pg_temp.q(:'asesor', format('select count(*)::text from quote_wa_sends where quote_id = %L', :'q6'))::int = 3, 'M20. el asesor ve los envíos de la cotización (para mostrar el progreso)');
select pg_temp.ok(pg_temp.q(:'provuser', format('select count(*)::text from quote_wa_sends where quote_id = %L', :'q6'))::int = 0, 'M21. un proveedor no los ve');
select pg_temp.ok(pg_temp.err(:'asesor', format('update quote_wa_sends set done_at = now() where id = %L', :'run3')) is not null
  and pg_temp.err(:'asesor', format('insert into quote_wa_sends (id, quote_id) values (gen_random_uuid(), %L)', :'q6')) is not null, 'M22. nadie escribe el registro directo');
