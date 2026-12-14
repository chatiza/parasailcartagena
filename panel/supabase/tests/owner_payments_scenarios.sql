-- Pruebas de «¿quién recibió el dinero?»: Parasail Cartagena (us) o Marine Parasail (provider). En Parasail no hay un dueño aparte que
-- reciba pagos (en Mr. Crab era la dueña del velero): 'owner' se rechaza por cualquier camino (owner_only_parasail) y us / provider
-- siguen funcionando, también en el cruce con el proveedor y en el pago total con mensaje opcional (payment_closes_sale y
-- claim_payment_received con p_any_date). Contra Postgres real.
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

create or replace function pg_temp.err_su(sql text) returns text language plpgsql as
$$ declare m text; begin begin execute sql; exception when others then m := sqlerrm; end; return m; end $$;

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

\set adm 'c7000000-0000-0000-0000-000000000001'
\set laura 'c7000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'vo-admin@x.co'), (:'laura', 'vo-laura@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Jefe VO'), (:'laura', 'advisor', 'Laura VO');
-- Marine Parasail (lo siembra la base) opera el parasail.
select id as disc from providers where name = 'Marine Parasail' \gset
insert into commission_rules (provider_id, experience_id, kind, amount_cop, valid_from) values (:'disc', 'parasail', 'fixed_per_pax', 100000, current_date - 60);
select pg_temp.q(:'adm', format($$select set_experience_provider('parasail', %L)::text$$, :'disc')) as _ \gset
-- Parasail (V), sin abono, para mañana.
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Vera', 'Parasail', '3002000001', null, 'Parasail', current_date + 1, null, null, null, 2, 400000, 0, 0, null)::text$$) as v \gset
select pg_temp.ok((select experience_id from bookings where id = :'v') = 'parasail' and (select provider_id from bookings where id = :'v') = :'disc'
  and (select commission_cop from bookings where id = :'v') = 200000, 'S1. el parasail tiene a Marine Parasail con su valor neto');

-- ---------- 'owner' se rechaza por cualquier camino ----------
select pg_temp.ok(pg_temp.err(:'laura', format($$select report_manual_payment(%L, 50000, 'efectivo', now(), null, null, 'owner')$$, :'v')) like '%owner_only_parasail%', 'O1. registrar un pago recibido por «owner» se rechaza');
select pg_temp.ok(pg_temp.err(:'adm', $$select create_manual_sale('whatsapp', 'Otto', 'Dueño', '3002000003', null, 'Parasail', current_date + 1, null, null, null, 1, 200000, 0, 30000, 'efectivo', null, 'owner')$$) like '%owner_only_parasail%'
  and not exists (select 1 from bookings where holder_phone = '3002000003'), 'O2. una venta con el abono en «owner» se rechaza y no deja la reserva');
select pg_temp.q(:'laura', format($$select report_manual_payment(%L, 150000, 'transferencia', now(), 'comp 1', null, 'provider')::text$$, :'v')) as p_prov \gset
select pg_temp.ok(pg_temp.err_su(format($$update payments set received_by = 'owner' where id = %L$$, :'p_prov')) like '%owner_only_parasail%', 'O3. la base no deja marcar «owner» por ningún camino (disparador de la tabla)');
select pg_temp.ok(pg_temp.err(:'adm', format($$select set_payment_received_by(%L, 'owner', 'corrección')$$, :'p_prov')) like '%owner_only_parasail%', 'O4. corregir a «owner» también se rechaza');
select pg_temp.ok(not exists (select 1 from payments where received_by = 'owner'), 'O5. ningún pago quedó en «owner»');

-- ---------- us / provider siguen funcionando ----------
select pg_temp.ok((select received_by || '|' || status from payments where id = :'p_prov') = 'provider|pending_verification', 'P1. un pago recibido por Marine Parasail (por verificar: lo reportó la asesora)');
select pg_temp.ok(pg_temp.err(:'laura', format($$select report_manual_payment(%L, 1000, 'efectivo', now(), null, null, 'otra')$$, :'v')) like '%invalid_received_by%', 'P2. sigue rechazando valores inválidos');
select pg_temp.q(:'adm', $$select create_manual_sale('whatsapp', 'Vale', 'Abono Proveedor', '3002000004', null, 'Parasail', current_date + 2, null, null, null, 1, 200000, 0, 40000, 'nequi', null, 'provider')::text$$) as v2 \gset
select pg_temp.ok((select received_by || '|' || status from payments where booking_id = :'v2') = 'provider|approved', 'P3. venta con el abono recibido por Marine Parasail (el administrador la deja aprobada)');
select pg_temp.ok(pg_temp.err_su(format($$insert into payments (booking_id, kind, status, amount_cop, method, occurred_at, source, received_by) values (%L, 'online', 'approved', 1000, 'bold', now(), 'system', 'provider')$$, :'v')) like '%payments_online_received_by_us%', 'P4. un pago en línea sigue siendo siempre de Parasail Cartagena');
select pg_temp.q(:'laura', format($$select report_manual_payment(%L, 50000, 'efectivo', now(), null, null, 'us')::text$$, :'v')) as p_us \gset
select pg_temp.q(:'adm', format($$select set_payment_received_by(%L, 'provider', 'Lo recibió Marine Parasail')::text$$, :'p_us')) as _ \gset
select pg_temp.ok((select received_by from payments where id = :'p_us') = 'provider', 'C1. corregir: Parasail Cartagena → Marine Parasail');
select pg_temp.q(:'adm', format($$select set_payment_received_by(%L, 'us', 'Era nuestro')::text$$, :'p_us')) as _ \gset
select pg_temp.ok((select received_by from payments where id = :'p_us') = 'us', 'C2. Marine Parasail → Parasail Cartagena');
select pg_temp.ok(pg_temp.err(:'laura', format($$select set_payment_received_by(%L, 'provider', 'corrección')$$, :'p_us')) like '%forbidden%', 'C3. solo el administrador corrige');

-- ---------- Pago total: ¿se le avisa al cliente? ----------
-- V: total 400.000; por verificar: 150.000 (Marine Parasail) + 50.000 (nosotros). Ninguno cierra la venta todavía.
select pg_temp.ok(pg_temp.err(:'laura', format($$select payment_closes_sale(%L)$$, :'p_prov')) like '%forbidden%', 'M1. solo el administrador pregunta');
select pg_temp.ok(pg_temp.q(:'adm', format($$select payment_closes_sale(%L)::text$$, :'p_prov')) is null, 'M2. un abono que no completa el total no pregunta nada');
select pg_temp.q(:'adm', format($$select verify_payment(%L, true, null)::text$$, :'p_prov')) as _ \gset
select pg_temp.q(:'adm', format($$select verify_payment(%L, true, null)::text$$, :'p_us')) as _ \gset
select pg_temp.q(:'laura', format($$select report_manual_payment(%L, 200000, 'efectivo', now(), null, null, 'provider')::text$$, :'v')) as p_last \gset
select pg_temp.q(:'adm', format($$select payment_closes_sale(%L)::text$$, :'p_last')) as m3 \gset
select pg_temp.ok((:'m3'::jsonb ->> 'holder_name') = 'Vera Parasail' and (:'m3'::jsonb ->> 'old')::boolean = false, 'M3. el pago que completa el total (aún por verificar) sí cierra la venta');
select pg_temp.q(:'adm', format($$select verify_payment(%L, true, null)::text$$, :'p_last')) as _ \gset
select pg_temp.ok(pg_temp.q(:'adm', format($$select payment_closes_sale(%L)::text$$, :'p_last')) is not null, 'M4. ya aprobado, sigue cerrando hasta que se decida el mensaje');
select pg_temp.ok((claim_payment_received(:'p_last') ->> 'received_by') = 'provider', 'M5. el servidor cierra la venta una sola vez');
select pg_temp.ok(pg_temp.q(:'adm', format($$select payment_closes_sale(%L)::text$$, :'p_last')) is null, 'M6. después ya no vuelve a preguntar');
-- Una reserva vieja (hace 10 días): por defecto no se avisa; con «Sí, enviar» del administrador, sí.
select pg_temp.q(:'adm', $$select create_manual_sale('call', 'Olga', 'Vieja', '3002000005', null, 'Parasail', current_date - 10, null, current_date - 12, null, 1, 200000, 0, 0, null)::text$$) as old \gset
select pg_temp.q(:'adm', format($$select report_manual_payment(%L, 200000, 'efectivo', now(), null, null, 'provider')::text$$, :'old')) as p_old \gset
select pg_temp.ok((pg_temp.q(:'adm', format($$select payment_closes_sale(%L)::text$$, :'p_old'))::jsonb ->> 'old')::boolean, 'M7. avisa que la reserva es vieja');
select pg_temp.q(:'adm', format($$select verify_payment(%L, true, null)::text$$, :'p_old')) as _ \gset
select pg_temp.ok(claim_payment_received(:'p_old') is null, 'M8. sin decisión, una reserva vieja no recibe el mensaje (como siempre)');
select pg_temp.ok((claim_payment_received(:'p_old', true) ->> 'received_by') = 'provider', 'M9. con «Sí, enviar», también la vieja');
select pg_temp.ok(pg_temp.err(:'laura', format($$select claim_payment_received(%L, true)$$, :'p_old')) like '%permission denied%', 'M10. claim sigue siendo solo del servidor');

-- ---------- Cruce con Marine Parasail: lo que cobró el proveedor se descuenta; nada queda en «owner» ----------
-- V: Marine Parasail 150.000 + 200.000 · Parasail Cartagena 50.000. V2: Marine Parasail 40.000. Olga: Marine Parasail 200.000.
select pg_temp.ok((select us_collected_cop || '|' || provider_collected_cop from admin_bookings where id = :'v') = '50000|350000', 'X1. lo cobrado por Marine Parasail cuenta del lado del proveedor (fuera de Parasail Cartagena)');
select pg_temp.ok((select received_owner_cop from booking_finance where booking_id = :'v') = 0, 'X2. y no hay nada recibido por un dueño');
select pg_temp.ok((select provider_net_cop from admin_bookings where id = :'v') = 200000 - 350000, 'X3. saldo con Marine Parasail = su valor neto − lo que ya cobró');
select pg_temp.ok((select (x->>'provider_collected_cop')::int from json_array_elements(pg_temp.q(:'adm', $$select provider_summary(current_date - 60, current_date + 30)::text$$)::json) x where x->>'name' = 'Marine Parasail') = 350000 + 40000 + 200000,
  'X4. el resumen por proveedor suma lo cobrado por Marine Parasail');
select pg_temp.ok((pg_temp.q(:'adm', $$select month_report(current_date)->'totals'->>'cash_in_owner_cop'$$))::int = 0, 'X5. el cierre del mes no tiene nada recibido por un dueño');
select pg_temp.ok((pg_temp.q(:'adm', $$select month_report(current_date)->'totals'->>'cash_in_provider_cop'$$))::int = 150000 + 40000 + 200000 + 200000, 'X6. todo va en «Recaudo por proveedores»');
update bookings set date = current_date - 1 where id in (:'v', :'v2');
select pg_temp.q(:'adm', format($$select create_settlement(%L, current_date - 1, current_date - 1)::text$$, :'disc')) as sid \gset
-- V2 abonó $40.000 a Marine Parasail y le faltan $160.000: se dan por cobrados por Marine Parasail (la actividad ya pasó).
select pg_temp.ok((select collected_cop from provider_settlements where id = :'sid') = 350000 + 40000 + 160000, 'X7. la liquidación del parasail descuenta lo cobrado por Marine Parasail y el saldo del cliente');
