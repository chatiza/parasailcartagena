-- Pruebas de la venta rápida SIN ABONO: el «pago recibido» (cuándo una venta queda cerrada, una sola vez) y el recordatorio del día anterior
-- (solo reservas de mañana sin ningún pago), más las tres plantillas nuevas en el panel. Contra Postgres real (supabase/tests/run.sh).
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

\set adm 'c5000000-0000-0000-0000-000000000001'
\set laura 'c5000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'os-admin@x.co'), (:'laura', 'os-laura@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Jefe OS'), (:'laura', 'advisor', 'Laura Vende');
insert into providers (id, name) values ('c5100000-0000-0000-0000-000000000001', 'Guías OS');

-- Ventas: sin abono para mañana (A y B), con abono para mañana (C), sin abono para pasado mañana (D) y una sin abono de hace una hora (E).
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Ana', 'Sin Abono', '3001000001', null, 'Cabalgata', current_date + 1, '17:00', null, 'Hotel A', 2, 260000, 0, 0, null)::text$$) as s_a \gset
select pg_temp.q(:'laura', $$select create_manual_sale('call', 'Beto', 'Sin Abono', '3001000002', null, 'Velero', current_date + 1, null, null, null, 1, 160000, 10000, 0, null)::text$$) as s_b \gset
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Caro', 'Con Abono', '3001000003', null, 'Paddle', current_date + 1, null, null, null, 2, 300000, 0, 50000, 'nequi')::text$$) as s_c \gset
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Dani', 'Pasado', '3001000004', null, 'Cabalgata', current_date + 2, null, null, null, 1, 130000, 0, 0, null)::text$$) as s_d \gset
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Eva', 'Reciente', '3001000005', null, 'Cabalgata', current_date + 1, null, null, null, 1, 130000, 0, 0, null)::text$$) as s_e \gset
-- Todas «vendidas» hace 5 horas, salvo E (hace una hora).
update bookings set created_at = now() - interval '5 hours' where id in (:'s_a', :'s_b', :'s_c', :'s_d');
update bookings set created_at = now() - interval '1 hour' where id = :'s_e';
update bookings set provider_id = 'c5100000-0000-0000-0000-000000000001';

-- ---------- Plantillas en el panel ----------
select pg_temp.ok((select onsite_customer_template_id = '' and payment_received_template_id = '' and day_before_template_id = '' from whatsapp_template_settings), 'T1. las tres nacen vacías (= Vercel)');
select pg_temp.ok(pg_temp.err(:'adm', $$update whatsapp_template_settings set onsite_customer_template_id = 'tn abc' where singleton$$) like '%whatsapp_template_settings_onsite_ok%', 'T2. un ID es una palabra (sin espacios)');
select pg_temp.q(:'adm', $$with u as (update whatsapp_template_settings set onsite_customer_template_id = 'tn_Onsite1', payment_received_template_id = 'tn_Paid1', day_before_template_id = 'tn_Manana1' where singleton returning 1) select count(*)::text from u$$) as _ \gset
select pg_temp.ok((select onsite_customer_template_id = 'tn_Onsite1' and day_before_template_id = 'tn_Manana1' from whatsapp_template_settings), 'T3. el administrador las guarda');
select pg_temp.ok(pg_temp.q(:'laura', $$with u as (update whatsapp_template_settings set payment_received_template_id = 'tn_X' where singleton returning 1) select count(*)::text from u$$) = '0', 'T4. el asesor no las cambia');

-- ---------- Recordatorio del día anterior ----------
select pg_temp.ok(pg_temp.err(:'laura', format('select claim_day_before_reminders(%L, 50)', current_date + 1)) = 'permission denied for function claim_day_before_reminders', 'R1. solo el servidor');
select claim_day_before_reminders(current_date + 1, 50)::text as r1 \gset
select pg_temp.ok((select array_agg(x ->> 'holder_name' order by x ->> 'holder_name') from jsonb_array_elements(:'r1'::jsonb) x) = array['Ana Sin Abono', 'Beto Sin Abono'],
  'R2. mañana y sin ningún pago: Ana y Beto (no Caro, que abonó; ni Dani, que es pasado mañana; ni Eva, vendida hace una hora)');
select pg_temp.ok((select (x ->> 'total')::int = 150000 from jsonb_array_elements(:'r1'::jsonb) x where x ->> 'holder_name' = 'Beto Sin Abono'), 'R3. con el valor a pagar (descuento incluido)');
select pg_temp.ok((select day_before_reminded_at is not null from bookings where id = :'s_a'), 'R4. quedan marcadas');
select pg_temp.ok(claim_day_before_reminders(current_date + 1, 50) = '[]'::jsonb, 'R5. una sola vez');
update bookings set created_at = now() - interval '3 hours' where id = :'s_e';
select pg_temp.q(:'laura', format($$select report_manual_payment(%L, 20000, 'nequi')::text$$, :'s_e')) as pay_e \gset
select pg_temp.ok(claim_day_before_reminders(current_date + 1, 50) = '[]'::jsonb, 'R6. con un pago por verificar ya no se le recuerda');
select pg_temp.q(:'adm', format($$select admin_cancel_booking(%L, 'El cliente canceló')::text$$, :'s_d')) as _ \gset
select pg_temp.ok(claim_day_before_reminders(current_date + 2, 50) = '[]'::jsonb, 'R7. una cancelada tampoco');

-- ---------- Pago recibido: la venta queda cerrada ----------
select pg_temp.ok(pg_temp.err(:'laura', $$select claim_payment_received('c5000000-0000-0000-0000-0000000000ff')$$) = 'permission denied for function claim_payment_received', 'P1. solo el servidor');
-- Ana paga una parte al guía: aprobada, todavía debe.
select pg_temp.q(:'laura', format($$select report_manual_payment(%L, 100000, 'efectivo', now(), null, 'Pagó al guía', 'provider')::text$$, :'s_a')) as pay_a1 \gset
select pg_temp.ok(claim_payment_received(:'pay_a1') is null, 'P2. por verificar: no cierra');
select pg_temp.q(:'adm', format($$select verify_payment(%L, true)::text$$, :'pay_a1')) as _ \gset
select pg_temp.ok(claim_payment_received(:'pay_a1') is null, 'P3. aprobada pero todavía debe: no cierra');
select pg_temp.q(:'laura', format($$select report_manual_payment(%L, 160000, 'efectivo', now(), null, null, 'provider')::text$$, :'s_a')) as pay_a2 \gset
select pg_temp.q(:'adm', format($$select verify_payment(%L, true)::text$$, :'pay_a2')) as _ \gset
select claim_payment_received(:'pay_a2')::text as c1 \gset
select pg_temp.ok((:'c1'::jsonb ->> 'booking_id') = :'s_a' and (:'c1'::jsonb ->> 'amount')::int = 160000 and (:'c1'::jsonb ->> 'total')::int = 260000
  and :'c1'::jsonb ->> 'received_by' = 'provider' and :'c1'::jsonb ->> 'holder_phone' like '%3001000001', 'P4. el pago que deja el saldo en $0 cierra la venta (con el monto, el total y quién lo recibió)');
select pg_temp.ok((select payment_received_notified_at is not null from bookings where id = :'s_a'), 'P5. queda marcada');
select pg_temp.ok(claim_payment_received(:'pay_a2') is null and claim_payment_received(:'pay_a1') is null, 'P6. una sola vez');
-- Una reserva vieja (hace una semana) que se termina de pagar hoy: no se le escribe.
update bookings set date = current_date - 7 where id = :'s_b';
select pg_temp.q(:'laura', format($$select report_manual_payment(%L, 150000, 'efectivo')::text$$, :'s_b')) as pay_b \gset
select pg_temp.q(:'adm', format($$select verify_payment(%L, true)::text$$, :'pay_b')) as _ \gset
select pg_temp.ok(claim_payment_received(:'pay_b') is null, 'P7. una reserva de hace más de 3 días no recibe el mensaje');
-- Un pago rechazado no cierra nada.
select pg_temp.q(:'laura', format($$select report_manual_payment(%L, 250000, 'transferencia')::text$$, :'s_c')) as pay_c \gset
select pg_temp.q(:'adm', format($$select verify_payment(%L, false, 'No llegó la transferencia')::text$$, :'pay_c')) as _ \gset
select pg_temp.ok(claim_payment_received(:'pay_c') is null, 'P8. un pago rechazado no cierra la venta');
