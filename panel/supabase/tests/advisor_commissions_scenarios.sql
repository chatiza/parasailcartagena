-- Pruebas del PASO 7 del CRM (METAS Y COMISIONES): metas por asesor, el porcentaje que manda en cada venta, el tablero (administrador y
-- asesor), el cierre del mes con su foto, el pago y los permisos. Contra Postgres real (supabase/tests/run.sh). Autónomo.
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

-- Una venta registrada directo en la base (fecha de venta = sold).
create or replace function pg_temp.sale(adv uuid, prod uuid, total int, disc int, sold timestamptz, st text default 'confirmed') returns uuid language sql as
$$ insert into bookings (experience_id, date, slot_id, duration_id, adults, total_cop, discount_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging,
                         status, booking_status, advisor_id, product_id, plan_name, source, created_at)
   values ('otro', current_date + 20, 'manual', 'manual', 2, total, disc, case when adv is null then total else 0 end, 'Cliente', '', '+573005550000', '', 'paid', st, adv, prod,
           (select name from sale_products where id = prod), case when adv is null then 'web' else 'manual' end, sold) returning id $$;

\set adm 'b5000000-0000-0000-0000-000000000001'
\set laura 'b5000000-0000-0000-0000-000000000002'
\set pedro 'b5000000-0000-0000-0000-000000000003'
insert into auth.users (id, email) values (:'adm', 'mc-admin@x.co'), (:'laura', 'mc-laura@x.co'), (:'pedro', 'mc-pedro@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin MC'), (:'laura', 'advisor', 'Laura Asesora'), (:'pedro', 'advisor', 'Pedro Asesor');
-- Dos productos: Parasail (lo siembra la base) y un producto «Otro» que no es de la web.
select id as cab from sale_products where experience_id = 'parasail' limit 1 \gset
insert into sale_products (name, price_cop, experience_id, active) values ('Tour en bote', 300000, null, true) returning id as vel \gset
select date_trunc('month', bogota_date(now()))::date as mes \gset
select (date_trunc('month', bogota_date(now())) - interval '1 month')::date as antes \gset

select pg_temp.sale(:'laura', :'cab', 260000, 0, now()) as b1 \gset
select pg_temp.sale(:'laura', :'vel', 300000, 20000, now()) as b2 \gset
select pg_temp.sale(:'laura', :'cab', 100000, 0, now(), 'cancelled') as b3 \gset
select pg_temp.sale(:'pedro', :'cab', 130000, 0, now()) as b4 \gset
select pg_temp.sale(null, :'cab', 999000, 0, now()) as web \gset
select pg_temp.sale(:'laura', :'cab', 200000, 0, (:'antes'::date + 3 + time '12:00') at time zone 'America/Bogota') as b5 \gset

-- ---------- Porcentajes ----------
select pg_temp.ok((select default_percent = 0 from commission_settings), 'C1. al aplicar el SQL no hay comisión (0 %)');
select pg_temp.ok(pg_temp.err(:'laura', $$select save_commission_rates(5, '[]'::jsonb)$$) = 'forbidden', 'C2. los porcentajes los pone el administrador');
select pg_temp.ok(pg_temp.err(:'adm', $$select save_commission_rates(60, '[]'::jsonb)$$) = 'invalid_percent', 'C3. máximo 50 %');
select pg_temp.ok(pg_temp.err(:'adm', format($$select save_commission_rates(5, %L::jsonb)$$,
                  jsonb_build_array(jsonb_build_object('product_id', :'cab', 'percent', '8'), jsonb_build_object('product_id', :'cab', 'percent', '9')))) = 'duplicate_rate', 'C4. una regla por producto y asesor');
select pg_temp.q(:'adm', format($$select save_commission_rates(5, %L::jsonb)::text$$,
                 jsonb_build_array(jsonb_build_object('product_id', :'cab', 'percent', '8'), jsonb_build_object('advisor_id', :'laura', 'product_id', :'vel', 'percent', '10'))));
select pg_temp.ok(commission_percent(:'laura', :'vel') = 10 and commission_percent(:'pedro', :'vel') = 5 and commission_percent(:'pedro', :'cab') = 8 and commission_percent(:'laura', null) = 5,
                  'C5. manda el más específico: asesor + producto › producto › el general');

-- ---------- Metas ----------
select pg_temp.ok(pg_temp.err(:'laura', format($$select save_advisor_goals(%L, '[]'::jsonb)$$, :'mes')) = 'forbidden', 'M1. las metas las pone el administrador');
select pg_temp.q(:'adm', format($$select save_advisor_goals(%L, %L::jsonb)::text$$, :'mes',
                 jsonb_build_array(jsonb_build_object('advisor_id', :'laura', 'goal_cop', '1000000'), jsonb_build_object('advisor_id', :'pedro', 'goal_cop', 500000))));
select pg_temp.ok((select count(*) from advisor_goals where month = :'mes') = 2, 'M2. una meta por asesor y mes');
select pg_temp.ok(pg_temp.err(:'adm', format($$select save_advisor_goals(%L, %L::jsonb)$$, :'mes', jsonb_build_array(jsonb_build_object('advisor_id', gen_random_uuid(), 'goal_cop', 1)))) = 'invalid_owner',
                  'M3. solo a alguien del equipo comercial');

-- ---------- El tablero ----------
select pg_temp.q(:'adm', format('select team_month(%L)::text', :'mes')) as t \gset
select pg_temp.ok((select x ->> 'name' = 'Laura Asesora' and (x ->> 'rank')::int = 1 and (x ->> 'sales_count')::int = 2 and (x ->> 'sales_cop')::bigint = 540000
                          and (x ->> 'commission_cop')::bigint = 48800 and (x ->> 'goal_cop')::bigint = 1000000 and (x ->> 'projection_cop')::bigint >= 540000
                     from jsonb_array_elements(:'t'::jsonb -> 'team') x where x ->> 'advisor_id' = :'laura'),
                  'T1. Laura: 2 ventas (sin la anulada) por $540.000 netos, comisión $48.800 (8 % el parasail y 10 % su tour en bote) y primera');
select pg_temp.ok((select (x ->> 'commission_cop')::bigint = 10400 and (x ->> 'rank')::int = 2 from jsonb_array_elements(:'t'::jsonb -> 'team') x where x ->> 'advisor_id' = :'pedro'),
                  'T2. Pedro: su parasail al 8 %, segundo');
select pg_temp.ok((select count(*) from jsonb_array_elements(:'t'::jsonb -> 'team') x where (x ->> 'sales_cop')::bigint = 999000) = 0, 'T3. la venta de la web no es de nadie');
select pg_temp.ok((:'t'::jsonb ->> 'closed')::boolean = false and (:'t'::jsonb ->> 'can_close')::boolean = false and :'t'::jsonb -> 'settings' ->> 'default_percent' = '5.00',
                  'T4. el mes en curso no se puede cerrar; trae los ajustes');
select pg_temp.q(:'laura', format('select team_month(%L, %L)::text', :'mes', :'pedro')) as l \gset
select pg_temp.ok(not (:'l'::jsonb ? 'team') and not (:'l'::jsonb ? 'settings') and :'l'::jsonb -> 'me' ->> 'advisor_id' = :'laura' and (:'l'::jsonb ->> 'team_size')::int = 2,
                  'T5. el asesor ve lo suyo, su puesto y cuántos son, nunca las cifras de los demás (aunque pida a otro)');
select pg_temp.ok((select array_agg((x ->> 'commission')::bigint order by (x ->> 'commission')::bigint) = '{20800,28000}' from jsonb_array_elements(:'l'::jsonb -> 'sales') x),
                  'T6. y cada una de sus ventas con su comisión');
select pg_temp.ok((select count(*) from jsonb_array_elements(pg_temp.q(:'adm', format('select team_month(%L, %L)::text', :'mes', :'pedro'))::jsonb -> 'sales')) = 1,
                  'T7. el administrador ve las ventas de quien elija');
select pg_temp.ok(pg_temp.err(gen_random_uuid(), 'select team_month()') = 'forbidden', 'T8. fuera del equipo, no');

-- ---------- Cierre del mes ----------
select pg_temp.ok(pg_temp.err(:'adm', format('select close_commissions(%L)', :'mes')) = 'month_not_over', 'K1. el mes en curso no se cierra');
select pg_temp.ok(pg_temp.err(:'adm', format('select close_commissions(%L)', (:'antes'::date - interval '2 months')::date)) = 'nothing_to_close', 'K2. un mes sin ventas ni metas, no');
select pg_temp.ok(pg_temp.err(:'laura', format('select close_commissions(%L)', :'antes')) = 'forbidden', 'K3. cierra el administrador');
select pg_temp.ok(pg_temp.q(:'adm', format('select close_commissions(%L)::text', :'antes')) = '1', 'K4. el mes pasado: la foto de Laura');
select pg_temp.ok((select sales_cop = 200000 and commission_cop = 16000 and sales_count = 1 and advisor_name = 'Laura Asesora' and jsonb_array_length(detail) = 1
                     from commission_closings where month = :'antes' and advisor_id = :'laura'), 'K5. con sus ventas, su comisión y el detalle');
-- Después del cierre: cambia el porcentaje y se anula la venta. La foto no cambia.
select pg_temp.q(:'adm', $$select save_commission_rates(1, '[]'::jsonb)::text$$);
update bookings set booking_status = 'cancelled' where id = :'b5';
select pg_temp.q(:'laura', format('select team_month(%L)::text', :'antes')) as k \gset
select pg_temp.ok((:'k'::jsonb ->> 'closed')::boolean and (:'k'::jsonb -> 'me' ->> 'commission_cop')::bigint = 16000 and jsonb_array_length(:'k'::jsonb -> 'sales') = 1,
                  'K6. cerrado: lo que se cerró no cambia aunque después se anule algo');
select pg_temp.ok(pg_temp.err(:'adm', format('select close_commissions(%L)', :'antes')) = 'commissions_closed', 'K7. una sola vez');
select pg_temp.q(:'adm', format('select mark_commission_paid(%L, %L, true)::text', :'antes', :'laura'));
select pg_temp.ok((select paid_at is not null and paid_by = :'adm' from commission_closings where month = :'antes' and advisor_id = :'laura'), 'K8. se marca el pago');
select pg_temp.ok(pg_temp.err(:'adm', format('select reopen_commissions(%L)', :'antes')) = 'commissions_paid', 'K9. lo pagado no se reabre');
select pg_temp.q(:'adm', format('select mark_commission_paid(%L, %L, false)::text', :'antes', :'laura'));
select pg_temp.q(:'adm', format('select reopen_commissions(%L)::text', :'antes'));
select pg_temp.ok(not exists (select 1 from commission_closings where month = :'antes'), 'K10. sin pagos se puede reabrir');

-- ---------- Permisos (lo que se lee directo) ----------
select pg_temp.ok(pg_temp.q(:'laura', 'select count(*)::text from advisor_goals') = '1' and pg_temp.q(:'adm', 'select count(*)::text from advisor_goals') = '2', 'P1. cada asesor solo lee su meta');
select pg_temp.ok(pg_temp.q(:'laura', 'select count(*)::text from commission_settings') = '0', 'P2. los porcentajes no los lee el asesor');
select pg_temp.ok(pg_temp.err(:'laura', $$insert into advisor_goals (month, advisor_id, goal_cop) values (date '2026-01-01', 'b5000000-0000-0000-0000-000000000002', 1)$$) like '%row-level security%'
                  or pg_temp.err(:'laura', $$insert into advisor_goals (month, advisor_id, goal_cop) values (date '2026-01-01', 'b5000000-0000-0000-0000-000000000002', 1)$$) like 'permission denied%', 'P3. nadie escribe directo');

\echo '=== advisor_commissions_scenarios: OK ==='
