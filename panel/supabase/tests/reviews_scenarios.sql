-- Pruebas del PASO 6 del CRM (POSTVENTA): a quién y cuándo le llega la encuesta, la página /opina/<código> (calificar, corregir, Google),
-- el aviso por calificación baja, «Ya lo atendimos» y el tablero. Contra Postgres real (supabase/tests/run.sh). Autónomo.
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

-- Una experiencia ya realizada (o por venir), registrada directo en la base.
create or replace function pg_temp.sale(name text, phone text, d date, plan text, adv uuid, prov uuid, st text default 'confirmed', att text default 'pending') returns uuid language sql as
$$ insert into bookings (experience_id, date, slot_id, duration_id, adults, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging,
                         status, booking_status, attendance_status, advisor_id, provider_id, plan_name, source)
   values ('otro', d, 'manual', 'manual', 2, 200000, 0, name, '', phone, '', 'paid', st, att, adv, prov, plan, 'manual') returning id $$;

\set adm 'b4000000-0000-0000-0000-000000000001'
\set laura 'b4000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'rv-admin@x.co'), (:'laura', 'rv-laura@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin RV');
insert into staff (user_id, role, full_name, whatsapp) values (:'laura', 'advisor', 'Laura Asesora', '+573001112233');
insert into providers (id, name) values ('c4000000-0000-0000-0000-000000000001', 'Caballos del Mar') on conflict do nothing;
\set prov 'c4000000-0000-0000-0000-000000000001'

select pg_temp.sale('Ana Ruiz', '+573005000001', current_date - 1, 'Cabalgata', :'laura', :'prov') as b1 \gset
select pg_temp.sale('Ana Ruiz', '3005000001', current_date - 2, 'Velero al amanecer', :'laura', null) as b2 \gset
select pg_temp.sale('Luis Paz', '+573005000002', current_date - 1, 'Cabalgata', null, :'prov') as b3 \gset
select pg_temp.sale('Luis Paz', '+573005000002', current_date + 1, 'Velero al amanecer', null, null) as b4 \gset
select pg_temp.sale('Mia Toro', '+573005000003', current_date - 1, 'Cabalgata', null, :'prov', 'confirmed', 'no_show') as b5 \gset
select pg_temp.sale('Leo Gil', '+573005000004', current_date - 1, 'Paddle nocturno', null, null) as b6 \gset
select pg_temp.sale('Eva Sur', '+573005000005', current_date - 1, 'Paddle nocturno', null, null) as b7 \gset
select pg_temp.sale('Sol Mar', '+573005000006', current_date - 1, 'Paddle nocturno', null, null) as b8 \gset
select pg_temp.sale('Old Man', '+573005000007', current_date - 15, 'Cabalgata', null, null) as b9 \gset
select pg_temp.sale('Can Celo', '+573005000008', current_date - 1, 'Cabalgata', null, null, 'cancelled') as b10 \gset
insert into campaign_optouts (phone, source) values ('+573005000004', 'manual');
insert into campaigns (id, name, template_id, status) values ('c4000000-0000-0000-0000-0000000000aa', 'Promo', 'tn_promo', 'done');
insert into campaign_recipients (campaign_id, phone, status, sent_at)
values ('c4000000-0000-0000-0000-0000000000aa', '+573005000005', 'sent', now() - interval '10 hours'),
       ('c4000000-0000-0000-0000-0000000000aa', '+573005000006', 'sent', now() - interval '40 hours');

-- ---------- Quién recibe la encuesta ----------
select pg_temp.ok(claim_review_requests(50, 12) = '[]'::jsonb, 'E1. apagada (así queda al aplicar el SQL): no arma nada');
update review_settings set enabled = true;
select pg_temp.ok(claim_review_requests(50, 9) = '[]'::jsonb, 'E2. antes de la hora elegida (11 a. m.) no sale nada');
select claim_review_requests(50, 12)::text as c1 \gset
select pg_temp.ok((select array_agg(x ->> 'name' order by x ->> 'name') = '{"Ana Ruiz","Sol Mar"}' from jsonb_array_elements(:'c1'::jsonb) x),
                  'E3. solo Ana y Sol: Luis aún tiene otra experiencia, Mia no llegó, Leo pidió no recibir mensajes, a Eva le escribimos hace 10 h, la de hace 15 días ya no y la anulada tampoco');
select pg_temp.ok((select cardinality(booking_ids) = 2 and plans = 'Cabalgata, Velero al amanecer' and visit_date = current_date - 1 and advisor_id = :'laura' and phone = '+573005000001'
                     from reviews where name = 'Ana Ruiz'), 'E4. una sola encuesta para Ana con sus 2 experiencias (aunque su celular esté escrito distinto)');
select pg_temp.ok(claim_review_requests(50, 12) = '[]'::jsonb, 'E5. una encuesta por experiencia: no se repite');
select pg_temp.ok(claim_review_requests(50, 20) = '[]'::jsonb, 'E6. de noche (desde las 8 p. m.) no sale');
select pg_temp.ok(pg_temp.err(:'adm', 'select claim_review_requests()') like 'permission denied%', 'E7. armarlas es solo del servidor');

select code as ana from reviews where name = 'Ana Ruiz' \gset
select code as sol from reviews where name = 'Sol Mar' \gset
select id as sol_id from reviews where name = 'Sol Mar' \gset
select review_mark_sent((select id from reviews where name = 'Ana Ruiz'), true);
select review_mark_sent(:'sol_id', false, 'template_not_configured');
select pg_temp.ok((select sent_at is not null and send_error is null from reviews where name = 'Ana Ruiz') and (select sent_at is null and send_error = 'template_not_configured' from reviews where id = :'sol_id'),
                  'E8. queda si salió o por qué no');

-- ---------- La página /opina/<código> ----------
select pg_temp.ok(review_by_code('XXXXXXXX', true) is null and review_by_code('mal', true) is null, 'P1. un código inventado no muestra nada');
select review_by_code(lower(:'ana'), true)::text as v \gset
select pg_temp.ok(:'v'::jsonb ->> 'first_name' = 'Ana' and :'v'::jsonb ->> 'plans' = 'Cabalgata, Velero al amanecer' and (:'v'::jsonb ->> 'answered')::boolean = false
                  and :'v'::jsonb -> 'google_url' = 'null'::jsonb, 'P2. trae su nombre y sus experiencias (el código sirve en minúsculas)');
select pg_temp.ok((select opened_at is not null from reviews where code = :'ana'), 'P3. se sabe que la abrió');
select pg_temp.ok(pg_temp.err(null, format('select review_submit(%L, 0)', :'ana')) is not null, 'P4. (solo el servidor)');
do $$ begin perform review_submit((select code from reviews where name = 'Ana Ruiz'), 6); raise exception 'no'; exception when others then
  if sqlerrm <> 'invalid_rating' then raise; end if; raise notice 'ok  P5. de 1 a 5 estrellas'; end $$;
update review_settings set google_url = 'https://g.page/r/parasail/review';
select review_submit(:'ana', 5, '  ¡Excelente guía!  ')::text as s1 \gset
select pg_temp.ok((:'s1'::jsonb ->> 'low')::boolean = false and (:'s1'::jsonb ->> 'alert')::boolean = false and :'s1'::jsonb ->> 'google_url' = 'https://g.page/r/parasail/review',
                  'P6. 5 estrellas: sin aviso, y se le ofrece la reseña en Google');
select pg_temp.ok((select rating = 5 and comment = '¡Excelente guía!' and answered_at is not null and followup = 'none' from reviews where code = :'ana'), 'P7. queda su calificación y su comentario');
select review_google_click(:'ana') as url \gset
select pg_temp.ok(:'url' = 'https://g.page/r/parasail/review' and (select google_clicked_at is not null from reviews where code = :'ana'), 'P8. el clic a Google queda contado');

select review_submit(:'sol', 2, 'El paddle salió tarde')::text as s2 \gset
select pg_temp.ok((:'s2'::jsonb ->> 'low')::boolean and (:'s2'::jsonb ->> 'alert')::boolean and :'s2'::jsonb ->> 'name' = 'Sol Mar' and :'s2'::jsonb ->> 'phone' = '+573005000006',
                  'P9. 2 estrellas: aviso al equipo con sus datos');
select pg_temp.ok((select followup = 'pending' and alerted_at is not null from reviews where code = :'sol'), 'P10. queda «Por atender»');
select pg_temp.ok((review_submit(:'sol', 3)::jsonb ->> 'alert')::boolean = false, 'P11. si la cambia, no se avisa dos veces');
select pg_temp.ok((review_submit(:'ana', 1)::jsonb ->> 'advisor_whatsapp') = '+573001112233', 'P12. el aviso va también a quien le vendió (su WhatsApp)');
select review_submit(:'ana', 5) is not null as x \gset
select pg_temp.ok((select followup = 'none' from reviews where code = :'ana'), 'P13. si la sube, ya no está por atender');
update reviews set answered_at = now() - interval '4 days' where code = :'ana';
do $$ begin perform review_submit((select code from reviews where name = 'Ana Ruiz'), 4); raise exception 'no'; exception when others then
  if sqlerrm <> 'review_closed' then raise; end if; raise notice 'ok  P14. pasados 3 días ya no se cambia'; end $$;
select pg_temp.ok((review_by_code(:'ana')::jsonb ->> 'can_change')::boolean = false, 'P15. y la página lo sabe');

-- ---------- Rescate ----------
select pg_temp.ok(pg_temp.err(gen_random_uuid(), format('select resolve_review(%L)', :'sol_id')) = 'forbidden', 'R1. solo el equipo');
select pg_temp.q(:'laura', format($$select resolve_review(%L, 'La llamé y le dimos otra salida')::text$$, :'sol_id'));
select pg_temp.ok((select followup = 'done' and followup_by = :'laura' and followup_note = 'La llamé y le dimos otra salida' from reviews where id = :'sol_id'), 'R2. «Ya lo atendimos», con nota');
select pg_temp.ok(pg_temp.err(:'laura', format('select resolve_review(%L)', :'sol_id')) = 'not_found', 'R3. una vez');
select review_submit(:'sol', 1, 'Sigue molesta')::text as s4 \gset
select pg_temp.ok((:'s4'::jsonb ->> 'alert')::boolean = false and (select followup = 'done' from reviews where id = :'sol_id'), 'R4. lo ya atendido no vuelve a «Por atender»');

-- ---------- Tablero ----------
select pg_temp.q(:'adm', format('select reviews_summary(%L, %L)::text', current_date - 1, current_date)) as t \gset
select pg_temp.ok(:'t'::jsonb -> 'kpis' = '{"created": 2, "sent": 1, "failed": 1, "opened": 2, "answered": 2, "avg": 3.00, "google": 1, "low": 1}'::jsonb,
                  'T1. encuestas: ' || (:'t'::jsonb ->> 'kpis'));
select pg_temp.ok(:'t'::jsonb -> 'distribution' = '{"1": 1, "2": 0, "3": 0, "4": 0, "5": 1}'::jsonb, 'T2. cuántas de cada estrella');
select pg_temp.ok(:'t'::jsonb -> 'by_plan' @> '[{"plan": "Cabalgata", "answers": 1, "avg": 5.00}, {"plan": "Paddle nocturno", "answers": 1, "avg": 1.00}]'::jsonb, 'T3. por experiencia');
select pg_temp.ok(:'t'::jsonb -> 'by_provider' @> '[{"provider": "Caballos del Mar", "answers": 1, "avg": 5.00}]'::jsonb, 'T4. por proveedor');
select pg_temp.ok(jsonb_array_length(:'t'::jsonb -> 'comments') = 1 and jsonb_array_length(:'t'::jsonb -> 'pending') = 0
                  and (:'t'::jsonb -> 'settings' ->> 'enabled')::boolean, 'T5. comentarios, ninguno por atender y los ajustes');
select pg_temp.ok(pg_temp.err(:'laura', format('select reviews_summary(%L, %L)', current_date, current_date)) = 'forbidden', 'T6. el tablero es del administrador');
select pg_temp.ok(pg_temp.q(:'laura', 'select count(*)::text from reviews') = '0' and pg_temp.q(:'adm', 'select count(*)::text from reviews') = '2', 'T7. las encuestas solo las lee el administrador');
select pg_temp.err(:'laura', $$update review_settings set enabled = false$$) as e8 \gset
select pg_temp.ok((select enabled from review_settings), 'T8. el asesor no cambia los ajustes');

\echo '=== reviews_scenarios: OK ==='
