-- Pruebas de RENOVAR UNA COTIZACIÓN VENCIDA (migración 20270307000000_quote_renew.sql): el asesor la renueva desde la ficha (mismo enlace),
-- el cliente lo pide desde su enlace vencido y el aviso al asesor sale una sola vez. Contra Postgres real (supabase/tests/run.sh).
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.prod(n text) returns uuid language plpgsql as
$$ declare i uuid; begin
  select id into i from sale_products where lower(name) = lower(n);
  if i is null then insert into sale_products (name, price_cop, active) values (n, 1000, true) returning id into i; end if;
  return i;
end $$;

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

-- Una cotización de un traslado para dentro de 5 días.
create or replace function pg_temp.data(extra jsonb default '{}') returns jsonb language sql as
$$ select jsonb_build_object('first_name', 'Rita', 'last_name', 'Paz', 'phone', '3112000001', 'valid_until', (current_date + 1)::text,
     'items', jsonb_build_array(jsonb_build_object('product_id', pg_temp.prod('Traslado'), 'per_person', false, 'unit_price_cop', 80000, 'date', (current_date + 5)::text))) || extra $$;

\set laura 'b4000000-0000-0000-0000-000000000001'
\set pedro 'b4000000-0000-0000-0000-000000000002'
\set jefa 'b4000000-0000-0000-0000-000000000003'
insert into auth.users (id, email) values (:'laura', 'rn-laura@x.co'), (:'pedro', 'rn-pedro@x.co'), (:'jefa', 'rn-jefa@x.co');
insert into staff (user_id, role, full_name, whatsapp) values
  (:'laura', 'advisor', 'Laura Asesora', '+573001112233'), (:'pedro', 'advisor', 'Pedro Asesor', null), (:'jefa', 'admin', 'La Jefa', null);

select pg_temp.q(:'laura', format('select save_quote(null, %L::jsonb)::text', pg_temp.data())) as q1 \gset
-- Venció ayer.
update quotes set valid_until = current_date - 1 where id = :'q1';
select slug as slug1 from quotes where id = :'q1' \gset

-- ---------- Renovar ----------
select pg_temp.ok(pg_temp.err(:'pedro', format('select renew_quote(%L, %L)', :'q1', current_date + 3)) = 'quote_not_yours', 'R1. otro asesor no la renueva');
select pg_temp.ok(pg_temp.err(null, format('select renew_quote(%L, %L)', :'q1', current_date + 3)) = 'forbidden', 'R2. sin rol del panel, no');
select pg_temp.ok(pg_temp.err(:'laura', format('select renew_quote(%L, %L)', :'q1', current_date - 1)) = 'invalid_valid_until', 'R3. no con una fecha que ya pasó');
select pg_temp.ok(pg_temp.err(:'laura', format('select renew_quote(%L, %L)', :'q1', current_date + 366)) = 'invalid_valid_until', 'R4. máximo un año');
select pg_temp.ok(pg_temp.q(:'laura', format('select renew_quote(%L, %L)::text', :'q1', current_date + 3)) = (current_date + 3)::text, 'R5. la asesora la renueva: devuelve la vigencia nueva');
select pg_temp.ok((select valid_until = current_date + 3 and slug = :'slug1' and status = 'open' from quotes where id = :'q1'), 'R6. misma cotización y mismo enlace, vigente otra vez');
select pg_temp.ok((select count(*) = 1 from quote_items where quote_id = :'q1'), 'R7. los productos no se tocan');
select pg_temp.ok(pg_temp.q(:'jefa', format('select renew_quote(%L, %L)::text', :'q1', current_date)) = current_date::text, 'R8. el administrador también (y puede dejarla hasta hoy)');

-- Un producto con la fecha ya pasada: se edita, no se renueva.
update quote_items set date = current_date - 2 where quote_id = :'q1';
select pg_temp.ok(pg_temp.err(:'laura', format('select renew_quote(%L, %L)', :'q1', current_date + 3)) = 'quote_date_passed', 'R9. con la fecha del tour ya pasada, no');
update quote_items set date = current_date + 5 where quote_id = :'q1';

-- Pagada en línea o anulada: ya no.
update quotes set online_paid_cop = 80000 where id = :'q1';
select pg_temp.ok(pg_temp.err(:'laura', format('select renew_quote(%L, %L)', :'q1', current_date + 3)) = 'quote_paid_online', 'R10. pagada en línea, no');
update quotes set online_paid_cop = null where id = :'q1';
select pg_temp.q(:'laura', format('select save_quote(null, %L::jsonb)::text', pg_temp.data())) as q2 \gset
select pg_temp.q(:'laura', format('select cancel_quote(%L, %L)::text', :'q2', 'Prueba')) as c2 \gset
select pg_temp.ok(pg_temp.err(:'laura', format('select renew_quote(%L, %L)', :'q2', current_date + 3)) = 'quote_closed', 'R11. anulada, no');

update quotes set valid_until = current_date + 1 where id = :'q1';

-- ---------- El cliente lo pide ----------
select pg_temp.ok(request_quote_renewal(:'q1') = 'not_expired', 'P1. vigente: no hay nada que pedir');
update quotes set valid_until = current_date - 1 where id = :'q1';
select pg_temp.ok(request_quote_renewal(:'q1') = 'requested', 'P2. vencida: queda pedido');
select pg_temp.ok((select renew_requested_at is not null and renew_alerted_at is null from quotes where id = :'q1'), 'P3. con la hora del pedido, sin avisar aún');
select pg_temp.ok(request_quote_renewal(:'q1') = 'already_requested', 'P4. lo repite el mismo día: no se repite el aviso');
select pg_temp.ok(request_quote_renewal(:'q2') = 'quote_closed', 'P5. anulada: no');
select pg_temp.ok(request_quote_renewal('00000000-0000-0000-0000-000000000000') = 'not_found', 'P6. una que no existe');
select pg_temp.ok(pg_temp.err(:'laura', format('select request_quote_renewal(%L)', :'q1')) like 'permission denied%', 'P7. solo el servidor la llama');

-- ---------- El aviso al asesor ----------
select pg_temp.ok(pg_temp.err(:'laura', 'select claim_quote_renew_requests()') like 'permission denied%', 'A1. el aviso solo lo toma el servidor');
select claim_quote_renew_requests() as a1 \gset
select pg_temp.ok(jsonb_array_length(:'a1'::jsonb) = 1, 'A2. sale un aviso');
select pg_temp.ok((:'a1'::jsonb)->0->>'advisor_whatsapp' = '+573001112233' and (:'a1'::jsonb)->0->>'id' = :'q1'
                  and (:'a1'::jsonb)->0->>'renew_requested_at' is not null and jsonb_array_length((:'a1'::jsonb)->0->'items') = 1,
                  'A3. al WhatsApp de la asesora que la hizo, con el plan y cuándo lo pidió');
select pg_temp.ok(jsonb_array_length(claim_quote_renew_requests()) = 0, 'A4. una sola vez');
-- Un día después lo vuelve a pedir (la asesora no la renovó): otro aviso.
update quotes set renew_requested_at = now() - interval '25 hours' where id = :'q1';
select pg_temp.ok(request_quote_renewal(:'q1') = 'requested', 'A5. al otro día puede volver a pedirlo');
select pg_temp.ok(jsonb_array_length(claim_quote_renew_requests()) = 1, 'A6. y sale otro aviso');
-- Renovarla cierra el pedido.
select pg_temp.q(:'laura', format('select renew_quote(%L, %L)::text', :'q1', current_date + 2)) as r1 \gset
select pg_temp.ok((select renew_requested_at is null and renew_alerted_at is null from quotes where id = :'q1'), 'A7. renovarla cierra el pedido');
-- Un pedido que se renueva antes del aviso no se avisa.
update quotes set valid_until = current_date - 1 where id = :'q1';
select request_quote_renewal(:'q1') as r2 \gset
select pg_temp.q(:'laura', format('select renew_quote(%L, %L)::text', :'q1', current_date + 2)) as r3 \gset
select pg_temp.ok(jsonb_array_length(claim_quote_renew_requests()) = 0, 'A8. renovada antes del aviso: no se avisa');
