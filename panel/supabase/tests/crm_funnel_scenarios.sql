-- Pruebas del EMBUDO Y DESEMPEÑO POR ASESOR (Resumen → Embudo): motivo de pérdida y el tablero crm_funnel (potenciales, cotizaciones,
-- por asesor, «Sin pagar» con tiempo de respuesta y venta cruzada automática). Contra Postgres real (supabase/tests/run.sh). Autónomo.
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

\set adm 'b1000000-0000-0000-0000-000000000001'
\set laura 'b1000000-0000-0000-0000-000000000002'
\set pedro 'b1000000-0000-0000-0000-000000000003'
insert into auth.users (id, email) values (:'adm', 'cf-admin@x.co'), (:'laura', 'cf-laura@x.co'), (:'pedro', 'cf-pedro@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin CF'), (:'laura', 'advisor', 'Laura Asesora'), (:'pedro', 'advisor', 'Pedro Asesor');
-- El producto Parasail lo siembra la base inactivo y sin precio (la tarifa real la pone el administrador): para la prueba se activa con un precio.
select id as cab from sale_products where experience_id = 'parasail' limit 1 \gset
update sale_products set active = true, price_cop = 130000, times = '{17:00}' where id = :'cab';
select current_date as hoy \gset

-- ---------- Potenciales del periodo ----------
select (upsert_superchat_prospect('ct_cf1', 'Ana Ruiz', '+573001000001', null, 'Parasail', current_date + 10, 2, null, null)->>'id') as p1 \gset
select (upsert_superchat_prospect('ct_cf2', 'Luis Paz', '+573001000002', null, 'Parasail', current_date + 12, 2, null, null)->>'id') as p2 \gset
select (upsert_superchat_prospect('ct_cf3', 'Sol Mar', '+573001000003', null, 'Parasail', current_date + 15, 2, null, null)->>'id') as p3 \gset
select (upsert_superchat_prospect('ct_cf4', 'Mia Toro', '+573001000004', null, 'Parasail', current_date + 5, 1, null, null)->>'id') as p4 \gset
select (upsert_superchat_prospect('ct_cf5', 'Leo Gil', '+573001000005', null, 'Parasail', current_date + 5, 1, null, null)->>'id') as p5 \gset
-- (Superchat los reparte: Ana y Sol son de Laura; Luis, Mia y Leo de Pedro. El asesor solo atiende los suyos.)
update prospects set owner_id = :'laura', owner_at = now() where id in (:'p1', :'p3');
update prospects set owner_id = :'pedro', owner_at = now() where id in (:'p2', :'p4', :'p5');

-- Ana: Laura le escribe, le cotiza desde el potencial y la cotización se vende.
select pg_temp.q(:'laura', format($$select prospect_followup(%L, current_date + 2, 'le mandé fotos')::text$$, :'p1'));
select pg_temp.q(:'laura', format($q$select save_quote(null, %L::jsonb)::text$q$, jsonb_build_object('first_name', 'Ana', 'phone', '3001000001', 'valid_until', (current_date + 7)::text,
  'items', jsonb_build_array(jsonb_build_object('product_id', :'cab', 'date', (current_date + 10)::text, 'start_time', '17:00', 'adults', 2, 'unit_price_cop', 130000))))) as q1 \gset
select pg_temp.q(:'laura', format('select link_prospect(%L, %L)::text', :'p1', :'q1'));
select pg_temp.q(:'laura', format('select convert_quote(%L, 0, null)::text', :'q1'));
-- Sol: se pierde por precio.
select pg_temp.q(:'laura', format($$select mark_prospect_lost(%L, 'precio')::text$$, :'p3'));
-- Mia: Pedro le vende directo (venta manual con su celular: el cierre por celular la pasa a Vendido).
select pg_temp.q(:'pedro', format($$select create_manual_sale('whatsapp', 'Mia', 'Toro', '3001000004', %L, null, current_date + 5, '17:00', null, null, 1, 130000, 0, 0, null, null, 'us', 1, 0)::text$$, :'cab'));
-- Leo: «otro» exige una nota.
select pg_temp.ok(pg_temp.err(:'pedro', format($$select mark_prospect_lost(%L, 'otro')$$, :'p5')) = 'reason_required', 'L1. «Otro» exige decir cuál');
select pg_temp.ok(pg_temp.err(:'pedro', format($$select mark_prospect_lost(%L, 'caro')$$, :'p5')) = 'invalid_reason', 'L2. solo motivos conocidos');
select pg_temp.q(:'pedro', format($$select mark_prospect_lost(%L, 'otro', 'Viaja con una agencia')::text$$, :'p5'));
select pg_temp.ok((select status = 'lost' and lost_reason = 'otro' and note = 'Viaja con una agencia' and closed_at is not null from prospects where id = :'p5'), 'L3. perdido con su motivo y su nota');
select pg_temp.ok(pg_temp.err(:'pedro', format($$select mark_prospect_lost(%L, 'precio')$$, :'p1')) = 'prospect_won', 'L4. uno vendido no se marca perdido');
select pg_temp.ok(pg_temp.err(gen_random_uuid(), format($$select mark_prospect_lost(%L, 'precio')$$, :'p2')) = 'forbidden', 'L5. solo el equipo');

-- ---------- Más cotizaciones ----------
select pg_temp.q(:'laura', format($q$select save_quote(null, %L::jsonb)::text$q$, jsonb_build_object('first_name', 'Rita', 'phone', '3111000002', 'valid_until', (current_date + 7)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Traslado', 'per_person', false, 'unit_price_cop', 50000))))) as q2 \gset
update quotes set valid_until = current_date - 1 where id = :'q2';
select pg_temp.q(:'pedro', format($q$select save_quote(null, %L::jsonb)::text$q$, jsonb_build_object('first_name', 'Tom', 'phone', '3111000003', 'valid_until', (current_date + 7)::text,
  'items', jsonb_build_array(jsonb_build_object('name', 'Traslado', 'per_person', false, 'unit_price_cop', 80000))))) as q3 \gset
select pg_temp.q(:'pedro', format($$select cancel_quote(%L, 'el cliente desistió')::text$$, :'q3'));

-- ---------- «Sin pagar» de la web (solo el administrador): contacta a uno 30 minutos después de que llegó ----------
insert into booking_leads (id, created_at, items, holder_name, holder_email, holder_phone, summary, total_cop)
values (gen_random_uuid(), now() - interval '30 minutes', '[{"x":1}]', 'Eva Web', 'eva@x.co', '3209990001', 'Parasail', 130000) returning id as l1 \gset
insert into booking_leads (id, items, holder_name, holder_email, holder_phone, summary, total_cop)
values (gen_random_uuid(), '[{"x":1}]', 'Max Web', 'max@x.co', '3209990002', 'Parasail', 150000);
select pg_temp.q(:'adm', format($$select set_lead_status(%L, 'contacted')::text$$, :'l1'));

-- ---------- Venta cruzada automática: una campaña con un mensaje enviado ayer y el cliente compró hoy ----------
insert into campaigns (id, name, template_id, status, filters) values ('c1000000-0000-0000-0000-000000000001', 'Venta cruzada automática · hoy', 'tn_cruzada', 'done', '{"auto":"cross_sell"}');
insert into campaign_recipients (campaign_id, phone, status, sent_at, delivered_at, replied_at)
values ('c1000000-0000-0000-0000-000000000001', '+573009990001', 'read', now() - interval '1 day', now() - interval '1 day', now() - interval '20 hours'),
       ('c1000000-0000-0000-0000-000000000001', '+573009990002', 'delivered', now() - interval '1 day', now() - interval '1 day', null);
select pg_temp.q(:'pedro', format($$select create_manual_sale('whatsapp', 'Kim', 'Lee', '3009990001', %L, null, current_date + 1, '17:00', null, null, 2, 260000, 0, 0, null, null, 'us', 2, 0)::text$$, :'cab'));

-- ---------- El tablero ----------
select pg_temp.q(:'adm', format('select crm_funnel(%L, %L)::text', :'hoy'::date - 1, :'hoy')) as f \gset
select pg_temp.ok((:'f'::jsonb -> 'prospects' ->> 'created')::int = 5, 'F1. 5 potenciales llegaron en el periodo');
select pg_temp.ok((:'f'::jsonb -> 'prospects' ->> 'contacted')::int = 2, 'F2. contactados: Ana (seguimiento y cotización) y Mia (compró)');
select pg_temp.ok((:'f'::jsonb -> 'prospects' ->> 'quoted')::int = 1, 'F3. cotizados: Ana');
select pg_temp.ok((:'f'::jsonb -> 'prospects' ->> 'won')::int = 2 and (:'f'::jsonb -> 'prospects' ->> 'lost')::int = 2 and (:'f'::jsonb -> 'prospects' ->> 'open')::int = 1, 'F4. 2 vendidos, 2 perdidos y 1 abierto');
select pg_temp.ok(:'f'::jsonb -> 'prospects' -> 'lost_reasons' = '{"precio": 1, "otro": 1}'::jsonb, 'F5. motivos de pérdida: ' || (:'f'::jsonb -> 'prospects' ->> 'lost_reasons'));
select pg_temp.ok((:'f'::jsonb -> 'quotes' ->> 'created')::int = 3 and (:'f'::jsonb -> 'quotes' ->> 'sold')::int = 1 and (:'f'::jsonb -> 'quotes' ->> 'cancelled')::int = 1
                  and (:'f'::jsonb -> 'quotes' ->> 'expired')::int = 1 and (:'f'::jsonb -> 'quotes' ->> 'sold_cop')::int = 260000, 'F6. cotizaciones: 3 creadas, 1 vendida, 1 anulada, 1 vencida');

create temp table adv as select x from jsonb_array_elements(:'f'::jsonb -> 'by_advisor') x;
select pg_temp.ok((select (x ->> 'quotes')::int = 2 and (x ->> 'quotes_sold')::int = 1 and (x ->> 'sales')::int = 1 and (x ->> 'sales_cop')::int = 260000
                          and (x ->> 'prospects_won')::int = 1 and (x ->> 'leads_contacted')::int = 0 from adv where x ->> 'name' = 'Laura Asesora'), 'F7. Laura: 2 cotizaciones (1 vendida), su venta y 1 potencial ganado («Sin pagar» ya no es del asesor)');
select pg_temp.ok((select round((x ->> 'response_minutes')::numeric) between 29 and 31 and (x ->> 'leads_contacted')::int = 1 from adv where x ->> 'name' = 'Admin CF'), 'F8. el administrador atendió el «Sin pagar»: unos 30 minutos de respuesta');
select pg_temp.ok((select (x ->> 'sales')::int = 2 and (x ->> 'quotes')::int = 1 and (x ->> 'quotes_sold')::int = 0 and (x ->> 'prospects_won')::int = 1 from adv where x ->> 'name' = 'Pedro Asesor'), 'F9. Pedro: 2 ventas, 1 cotización anulada, 1 potencial ganado');
select pg_temp.ok((select count(*) from adv) = 3, 'F10. solo aparece quien hizo algo en el periodo');
select pg_temp.ok((:'f'::jsonb -> 'leads' ->> 'created')::int = 2 and (:'f'::jsonb -> 'leads' ->> 'contacted')::int = 1, 'F11. «Sin pagar»: 2 llegaron, 1 contactado');
select pg_temp.ok((:'f'::jsonb -> 'cross_sell' ->> 'campaigns')::int = 1 and (:'f'::jsonb -> 'cross_sell' ->> 'sent')::int = 2 and (:'f'::jsonb -> 'cross_sell' ->> 'replied')::int = 1
                  and (:'f'::jsonb -> 'cross_sell' ->> 'sales')::int = 1 and (:'f'::jsonb -> 'cross_sell' ->> 'sales_cop')::int = 260000, 'F12. venta cruzada: 2 enviados, 1 respondió y 1 venta después del envío');

-- Otro periodo: nada.
select pg_temp.q(:'adm', format('select crm_funnel(%L, %L)::text', :'hoy'::date - 60, :'hoy'::date - 30)) as old \gset
select pg_temp.ok((:'old'::jsonb -> 'prospects' ->> 'created')::int = 0
  and not exists (select 1 from jsonb_array_elements(:'old'::jsonb -> 'by_advisor') x where (x ->> 'sales')::int > 0 or (x ->> 'quotes')::int > 0 or (x ->> 'prospects_won')::int > 0),
  'F13. un periodo sin movimiento sale en cero (los pendientes de hoy de cada asesor no son del periodo)');

-- ---------- Permisos ----------
select pg_temp.ok(pg_temp.err(:'laura', format('select crm_funnel(%L, %L)', :'hoy', :'hoy')) = 'forbidden', 'S1. el tablero es del administrador');
select pg_temp.ok(pg_temp.err(:'adm', format('select crm_funnel(%L, %L)', :'hoy', :'hoy'::date - 1)) = 'invalid_date', 'S2. periodo válido');
select pg_temp.ok(pg_temp.err(:'adm', format('select crm_funnel(%L, %L)', :'hoy'::date - 500, :'hoy')) = 'invalid_date', 'S3. máximo un año y algo');

\echo '=== crm_funnel_scenarios: OK ==='
