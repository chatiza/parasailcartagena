-- Pruebas de ELIMINAR UN CLIENTE del directorio (Ventas → Clientes → ficha → «Eliminar cliente») contra Postgres real.
-- Ejecutar con supabase/tests/run.sh (después de las migraciones). Autónomo: crea sus propias cuentas, cotizaciones y reservas.
-- Falla (ON_ERROR_STOP) en la primera aserción rota.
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

-- Id del cliente por su celular (llave de 10 dígitos).
create or replace function pg_temp.cid(k text) returns uuid language sql as $$ select id from public.customers where phone_key = k $$;

-- Una cotización suelta (con un producto) de ese celular.
create or replace function pg_temp.quote(ph text, st text, paid int, link_at timestamptz, booking uuid) returns uuid language plpgsql as
$$
declare qid uuid;
begin
  insert into public.quotes (first_name, last_name, phone, valid_until, status, online_paid_cop, bold_link_at)
  values ('Cliente', 'Prueba', ph, current_date + 7, st, paid, link_at) returning id into qid;
  insert into public.quote_items (quote_id, position, name, unit_price_cop, total_cop, booking_id) values (qid, 1, 'Cabalgata', 130000, 130000, booking);
  return qid;
end $$;

-- Una reserva de ese celular con el estado comercial indicado.
create or replace function pg_temp.booking(ph text, bstatus text) returns uuid language plpgsql as
$$
declare bid uuid;
begin
  insert into public.bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging)
  values ('cabalgata', current_date + 10, 'manual', 'manual', 1, 0, 130000, 130000, 'Cliente Prueba', 'c@x.co', ph, '') returning id into bid;
  update public.bookings set booking_status = bstatus where id = bid;
  return bid;
end $$;

\set adm 'dc000000-0000-0000-0000-000000000001'
\set asesor 'dc000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'dc-admin@x.co'), (:'asesor', 'dc-asesor@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin DC'), (:'asesor', 'advisor', 'Asesor DC');

-- ---------- Clientes de prueba ----------
-- A (3001110001): potencial, «Sin pagar», cotización abierta, cotización anulada, cotización vendida, una cotización «abierta» con un
--   producto ya convertido en reserva (anulada) y un intento de pago web sin pagar. Sin ventas reales → se puede eliminar.
select upsert_superchat_prospect('ct_dcA', 'Ana WA', '+573001110001', null, 'Cabalgata', current_date + 10, 2, null, null) \gset
insert into booking_leads (id, items, holder_name, holder_email, holder_phone, lodging, summary, total_cop)
values (gen_random_uuid(), '[{"x":1}]', 'Ana Prueba', 'ana@x.co', '3001110001', 'Hotel Sol', 'Cabalgata', 130000);
select pg_temp.quote('+57 300 111 0001', 'open', null, null, null) as a_open \gset
select pg_temp.quote('3001110001', 'cancelled', null, now() - interval '3 hours', null) as a_cancelled \gset
select pg_temp.quote('3001110001', 'sold', null, null, null) as a_sold \gset
select pg_temp.booking('3001110001', 'cancelled') as a_cancelled_booking \gset
select pg_temp.quote('3001110001', 'open', null, null, :'a_cancelled_booking') as a_converted \gset
select pg_temp.booking('3001110001', 'pending_confirmation') as a_web_try \gset
-- B (3001110002): con una venta confirmada.
select pg_temp.quote('3001110002', 'open', null, null, null) as b_open \gset
select pg_temp.booking('3001110002', 'confirmed') as b_sale \gset
-- C (3001110003): cotización abierta con un pago de Bold ya registrado. D (3001110004): lo mismo, pero la cotización está anulada.
select pg_temp.quote('3001110003', 'open', 130000, now() - interval '2 hours', null) as c_paid \gset
select pg_temp.quote('3001110004', 'cancelled', 130000, now() - interval '2 hours', null) as d_paid \gset
-- E (3001110005): abrió el link de Bold hace 10 minutos (podría estar pagando).
select pg_temp.quote('3001110005', 'open', null, now() - interval '10 minutes', null) as e_open \gset
-- Z (3009990000): otro cliente, que no se toca.
select pg_temp.quote('3009990000', 'open', null, null, null) as z_open \gset
select upsert_superchat_prospect('ct_dcZ', 'Zoe', '+573009990000', null, 'Velero', null, null, null, null) \gset

select pg_temp.ok((select count(*) from customers where phone_key in ('3001110001', '3001110002', '3001110003', '3001110004', '3001110005', '3009990000')) = 6, 'X0. los 6 clientes de prueba están en el directorio');
select pg_temp.cid('3001110001') as ca \gset
select pg_temp.cid('3001110002') as cb \gset
select pg_temp.cid('3001110003') as cc \gset
select pg_temp.cid('3001110004') as cd \gset
select pg_temp.cid('3001110005') as ce \gset

-- ---------- Permisos y confirmación ----------
select pg_temp.ok(pg_temp.err(:'asesor', format($$select admin_delete_customer(%L, 'prueba', 'ELIMINAR')$$, :'ca')) like '%forbidden%', 'X1. el asesor no puede eliminar clientes');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_delete_customer(%L, 'prueba', 'eliminar')$$, :'ca')) = 'confirmation_required', 'X2. hay que escribir ELIMINAR');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_delete_customer(%L, ' ', 'ELIMINAR')$$, :'ca')) = 'reason_required', 'X3. hace falta un motivo');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_delete_customer(%L, 'prueba', 'ELIMINAR')$$, gen_random_uuid())) = 'not_found', 'X4. un cliente que no existe');

-- ---------- Lo que lo impide ----------
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_delete_customer(%L, 'prueba', 'ELIMINAR')$$, :'cb')) = 'customer_has_sales', 'X5. con una venta real no se elimina');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_delete_customer(%L, 'prueba', 'ELIMINAR')$$, :'cc')) = 'customer_quote_paid_online', 'X6. con un pago de Bold en una cotización abierta no se elimina');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_delete_customer(%L, 'prueba', 'ELIMINAR')$$, :'cd')) = 'customer_quote_paid_online', 'X7. tampoco si la cotización pagada en línea está anulada');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_delete_customer(%L, 'prueba', 'ELIMINAR')$$, :'ce')) = 'customer_quote_payment_in_progress', 'X8. con el link de pago abierto hace menos de 35 min no se elimina');
select pg_temp.ok((select count(*) from customers where id in (:'cb', :'cc', :'cd', :'ce')) = 4
  and (select count(*) from quotes where id in (:'b_open', :'c_paid', :'d_paid', :'e_open')) = 4, 'X9. cuando no se deja, no se borra nada');

-- ---------- Eliminar ----------
select pg_temp.q(:'adm', format($$select admin_delete_customer(%L, 'Cliente de prueba', 'ELIMINAR')::text$$, :'ca')) as res \gset
select pg_temp.ok((:'res'::jsonb ->> 'quotes')::int = 2 and (:'res'::jsonb ->> 'prospects')::int = 1 and (:'res'::jsonb ->> 'leads')::int = 1, 'X10. responde cuántos registros borró (2 cotizaciones, 1 potencial, 1 «Sin pagar»)');
select pg_temp.ok((select count(*) from customers where phone_key = '3001110001') = 0, 'X11. el cliente ya no está en el directorio');
select pg_temp.ok((select count(*) from quotes where id in (:'a_open', :'a_cancelled')) = 0
  and (select count(*) from quote_items where quote_id in (:'a_open', :'a_cancelled')) = 0, 'X12. sus cotizaciones abiertas y anuladas se borran con sus productos');
select pg_temp.ok((select count(*) from prospects where phone_key(holder_phone) = '3001110001') = 0
  and (select count(*) from booking_leads where phone_key(holder_phone) = '3001110001') = 0, 'X13. su potencial y su «Sin pagar» se borran');
select pg_temp.ok((select count(*) from quotes where id in (:'a_sold', :'a_converted')) = 2, 'X14. la cotización vendida y la que ya tiene una reserva se conservan');
select pg_temp.ok((select count(*) from bookings where id in (:'a_web_try', :'a_cancelled_booking')) = 2, 'X15. las reservas (intento web sin pagar, reserva anulada) no se tocan');
select pg_temp.ok((select count(*) from audit_log where table_name = 'customers' and action = 'delete' and record_id = :'ca'
  and reason = 'Eliminación: Cliente de prueba' and (old_values ->> 'quotes')::int = 2 and not (old_values ? 'name') and not (old_values ? 'phone')) = 1,
  'X16. queda en la auditoría con el motivo y los conteos, sin nombre ni celular');
select pg_temp.ok((select count(*) from audit_log where table_name = 'quotes' and action = 'delete' and record_id in (:'a_open', :'a_cancelled')
  and reason like 'Eliminó el cliente: Cliente de prueba%') = 2, 'X17. cada cotización borrada deja su línea de auditoría con el mismo motivo');
select pg_temp.ok((select count(*) from customers where phone_key = '3009990000') = 1
  and (select count(*) from quotes where id = :'z_open') = 1
  and (select count(*) from prospects where phone_key(holder_phone) = '3009990000') = 1, 'X18. los demás clientes no se tocan');

-- El link de E ya venció (hace más de 35 min): ahora sí se puede.
update quotes set bold_link_at = now() - interval '2 hours' where id = :'e_open';
select pg_temp.q(:'adm', format($$select admin_delete_customer(%L, 'Número equivocado', 'ELIMINAR')::text$$, :'ce')) as res2 \gset
select pg_temp.ok((select count(*) from customers where id = :'ce') = 0 and (select count(*) from quotes where id = :'e_open') = 0, 'X19. con el link ya vencido, se elimina');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_delete_customer(%L, 'otra vez', 'ELIMINAR')$$, :'ce')) = 'not_found', 'X20. eliminarlo otra vez dice que no existe');
