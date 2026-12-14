-- «Anuncios» · Leads y Funnel (ads_leads) contra Postgres real: totales, orígenes, etapas, cierre por venta, privacidad y permisos.
-- Ejecutar con supabase/tests/run.sh. Autónomo y a prueba de base compartida: celulares propios y línea base antes de sembrar.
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
-- Cuántos clientes de una etapa / un origen / un día trae el resultado (0 si no aparece).
create or replace function pg_temp.n(r jsonb, field text, key text, val text, col text default 'leads') returns int language sql as
$$ select coalesce((select (x->>col)::int from jsonb_array_elements(r->field) x where x->>key = val), 0) $$;

\set adm 'ac000000-0000-0000-0000-000000000001'
\set asesor 'ac000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'ac-admin@x.co'), (:'asesor', 'ac-asesor@x.co');
insert into staff (user_id, role, full_name, provider_id) values (:'adm', 'admin', 'Admin AC', null), (:'asesor', 'advisor', 'Asesora AC', null);

select public.bogota_date(now()) as hoy \gset
select pg_temp.q(:'adm', format($$select ads_leads(%L, %L)::text$$, :'hoy', :'hoy')) as base \gset

-- Clientes de hoy (L1 compra después de escribir; L7 escribió hace 40 días y compra hoy).
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at, origin, ad_code, stage) values
  ('ct_AC0001', 'cv_AC0001', 'mc_AC', '3001117701', now() - interval '2 hours', 'PC-AD131', 'PC-AD131', 'calientes'),
  ('ct_AC0002', 'cv_AC0002', 'mc_AC', '3001117702', now() - interval '2 hours', 'PC-AD121', 'PC-AD121', 'en_proceso'),
  ('ct_AC0003', 'cv_AC0003', 'mc_AC', '3001117703', now() - interval '2 hours', 'Web', null, 'frios'),
  ('ct_AC0004', 'cv_AC0004', 'mc_AC', '3001117704', now() - interval '2 hours', 'Otro', null, null),
  ('ct_AC0005', 'cv_AC0005', 'mc_AC', '3001117705', now() - interval '2 hours', 'PC-AD112', 'PC-AD112', 'rechazada'),
  ('ct_AC0006', 'cv_AC0006', 'mc_AC', '3001117706', now() - interval '2 hours', 'PC-TR01', 'PC-TR01', 'basura'),
  ('ct_AC0007', 'cv_AC0007', 'mc_AC', '3001117707', now() - interval '40 days', 'PC-AD112', 'PC-AD112', 'calientes');

create or replace function pg_temp.venta(n int, phone text, chan text, total int, status text default 'confirmed') returns void language plpgsql as
$$
declare bid uuid := ('ac0b0000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
  values (bid, 'cabalgata', current_date + 9, 'afternoon', 'h1', 2, 0, total, total / 5, 'Cliente Secreto AC', 'ac@x.co', phone, 'Hotel Sol', 'pending_payment');
  update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-AC-' || n, sale_channel = chan where bookings.id = bid;
  if status = 'cancelled' then update bookings set booking_status = 'cancelled' where bookings.id = bid; end if;
end $$;
select pg_temp.venta(1, '+573001117701', 'whatsapp', 150000);            -- L1 compra después de escribir → cierre
select pg_temp.venta(2, '3001117799', 'web', 130000);                    -- sin cliente en Superchat
select pg_temp.venta(3, '(300) 111-7707', 'call', 210000);               -- L7: escribió antes del periodo
select pg_temp.venta(4, '3001117702', 'whatsapp', 999000, 'cancelled');  -- cancelada: NO es cierre de L2

select pg_temp.q(:'adm', format($$select ads_leads(%L, %L)::text$$, :'hoy', :'hoy')) as r \gset

select pg_temp.ok((:'r'::jsonb->>'total')::int - (:'base'::jsonb->>'total')::int = 6, 'L1. 6 clientes nuevos hoy (el de hace 40 días no cuenta en este periodo)');
select pg_temp.ok((:'r'::jsonb->>'with_code')::int - (:'base'::jsonb->>'with_code')::int = 4, 'L2. 4 con código de anuncio (AD131, AD121, AD112 y TR01)');
select pg_temp.ok((:'r'::jsonb->>'stage_known')::int - (:'base'::jsonb->>'stage_known')::int = 5, 'L3. 5 con etapa leída (el que aún no se lee queda aparte)');
select pg_temp.ok(pg_temp.n(:'r'::jsonb, 'by_day', 'day', :'hoy') - pg_temp.n(:'base'::jsonb, 'by_day', 'day', :'hoy') = 6
  and pg_temp.n(:'r'::jsonb, 'by_day', 'day', :'hoy', 'with_code') - pg_temp.n(:'base'::jsonb, 'by_day', 'day', :'hoy', 'with_code') = 4, 'L4. por día: hoy suma 6 (4 con código)');
select pg_temp.ok(pg_temp.n(:'r'::jsonb, 'by_origin', 'origin', 'PC-AD131') - pg_temp.n(:'base'::jsonb, 'by_origin', 'origin', 'PC-AD131') = 1
  and pg_temp.n(:'r'::jsonb, 'by_origin', 'origin', 'PC-TR01') - pg_temp.n(:'base'::jsonb, 'by_origin', 'origin', 'PC-TR01') = 1
  and pg_temp.n(:'r'::jsonb, 'by_origin', 'origin', 'Web') - pg_temp.n(:'base'::jsonb, 'by_origin', 'origin', 'Web') = 1
  and pg_temp.n(:'r'::jsonb, 'by_origin', 'origin', 'Otro') - pg_temp.n(:'base'::jsonb, 'by_origin', 'origin', 'Otro') = 1, 'L5. por origen: el código del anuncio, «Web» y «Otro»');
select pg_temp.ok((select sum((x->>'leads')::int) from jsonb_array_elements(:'r'::jsonb->'by_origin') x) = (:'r'::jsonb->>'total')::int, 'L6. los orígenes suman todos los clientes');

-- Etapas
select pg_temp.ok((select array_agg(x->>'stage' order by ord) from jsonb_array_elements(:'r'::jsonb->'by_stage') with ordinality t(x, ord)) = array['frios', 'en_proceso', 'calientes', 'cierre', 'rechazada', 'basura', 'otros'], 'E1. las siete etapas siempre vienen, en orden fijo');
select pg_temp.ok((select sum((x->>'leads')::int) from jsonb_array_elements(:'r'::jsonb->'by_stage') x) = (:'r'::jsonb->>'total')::int, 'E2. las etapas suman todos los clientes (ninguno se cuenta dos veces)');
select pg_temp.ok(pg_temp.n(:'r'::jsonb, 'by_stage', 'stage', 'cierre') - pg_temp.n(:'base'::jsonb, 'by_stage', 'stage', 'cierre') = 1
  and pg_temp.n(:'r'::jsonb, 'by_stage', 'stage', 'calientes') - pg_temp.n(:'base'::jsonb, 'by_stage', 'stage', 'calientes') = 0, 'E3. quien compró pasa a «cierre» y deja de contar como «calientes»');
select pg_temp.ok(pg_temp.n(:'r'::jsonb, 'by_stage', 'stage', 'en_proceso') - pg_temp.n(:'base'::jsonb, 'by_stage', 'stage', 'en_proceso') = 1
  and pg_temp.n(:'r'::jsonb, 'by_stage', 'stage', 'frios') - pg_temp.n(:'base'::jsonb, 'by_stage', 'stage', 'frios') = 1
  and pg_temp.n(:'r'::jsonb, 'by_stage', 'stage', 'rechazada') - pg_temp.n(:'base'::jsonb, 'by_stage', 'stage', 'rechazada') = 1
  and pg_temp.n(:'r'::jsonb, 'by_stage', 'stage', 'basura') - pg_temp.n(:'base'::jsonb, 'by_stage', 'stage', 'basura') = 1, 'E4. cada etapa guardada cuenta donde va');
select pg_temp.ok(pg_temp.n(:'r'::jsonb, 'by_stage', 'stage', 'otros') - pg_temp.n(:'base'::jsonb, 'by_stage', 'stage', 'otros') = 1, 'E5. el cliente sin etapa leída cuenta como «otros»');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r'::jsonb->'by_origin_stage') x where x->>'origin' = 'PC-AD131' and x->>'stage' = 'cierre' and (x->>'leads')::int >= 1), 'E6. origen × etapa: el anuncio AD131 trajo un cierre');
select pg_temp.ok((select sum((x->>'leads')::int) from jsonb_array_elements(:'r'::jsonb->'by_origin_stage') x) = (:'r'::jsonb->>'total')::int, 'E7. y origen × etapa también suma todos');

-- Cierre por venta (una cancelada no cuenta)
select pg_temp.ok((:'r'::jsonb->'closed'->>'sales')::int - (:'base'::jsonb->'closed'->>'sales')::int = 3
  and (:'r'::jsonb->'closed'->>'from_period_leads')::int - (:'base'::jsonb->'closed'->>'from_period_leads')::int = 1
  and (:'r'::jsonb->'closed'->>'from_earlier_leads')::int - (:'base'::jsonb->'closed'->>'from_earlier_leads')::int = 1
  and (:'r'::jsonb->'closed'->>'without_lead')::int - (:'base'::jsonb->'closed'->>'without_lead')::int = 1, 'C1. 3 ventas del periodo: 1 de un cliente de este periodo, 1 de uno anterior y 1 sin cliente en Superchat (la cancelada no cuenta)');
select pg_temp.ok((:'r'::jsonb->'closed'->>'sales')::int = (:'r'::jsonb->'closed'->>'from_period_leads')::int + (:'r'::jsonb->'closed'->>'from_earlier_leads')::int + (:'r'::jsonb->'closed'->>'without_lead')::int, 'C2. y los tres grupos suman todas las ventas');
select pg_temp.ok((pg_temp.q(:'adm', format($$select (ads_summary(%L, %L)->'sales'->>'count')$$, :'hoy', :'hoy')))::int = (:'r'::jsonb->'closed'->>'sales')::int, 'C3. el cierre cuadra con las ventas del Resumen');

-- Recientes y privacidad
select pg_temp.ok((select count(*) from (select distinct jsonb_object_keys(x) k from jsonb_array_elements(:'r'::jsonb->'recent') x) t) = 4
  and not exists (select 1 from jsonb_array_elements(:'r'::jsonb->'recent') x, jsonb_object_keys(x) k where k not in ('arrived_at', 'origin', 'stage', 'phone_tail')), 'R1. cada cliente reciente trae solo 4 campos');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(:'r'::jsonb->'recent') x where length(x->>'phone_tail') > 4) and :'r'::text not like '%30011177%' and :'r'::text not like '%Secreto%', 'R2. del celular solo salen los últimos 4 dígitos; no hay nombres');
select pg_temp.ok(jsonb_array_length(:'r'::jsonb->'recent') <= 20, 'R3. y como máximo 20');
select pg_temp.ok(not exists (select 1 from information_schema.columns where table_name = 'superchat_leads' and column_name in ('labels', 'etiquetas', 'tags')), 'R4. la tabla no guarda etiquetas: solo la etapa');
do $$
begin
  begin insert into superchat_leads (contact_id, conversation_id, channel_id, arrived_at, stage) values ('ct_BAD6', 'cv_BAD6', 'mc_BAD', now() - interval '90 days', 'Potencial'); raise exception 'FALLÓ: aceptó una etapa que no existe'; exception when check_violation then null; end;
  raise notice 'ok  R5. la base rechaza una etapa que no es una de las seis';
end $$;

-- Periodo y permisos
select pg_temp.ok(pg_temp.err(:'adm', format($$select ads_leads(%L, %L)$$, :'hoy'::date + 1, :'hoy'::date + 1)) like '%invalid_date%'
  and pg_temp.err(:'adm', format($$select ads_leads(%L, %L)$$, :'hoy'::date, :'hoy'::date - 1)) like '%invalid_date%'
  and pg_temp.err(:'adm', format($$select ads_leads(%L, %L)$$, :'hoy'::date - 401, :'hoy'::date)) like '%invalid_date%', 'P1. el periodo se valida: no al futuro, no al revés, no más de 400 días');
select pg_temp.ok(pg_temp.q(:'adm', format($$select (ads_leads(%L, %L)->>'total')$$, :'hoy'::date - 45, :'hoy'::date))::int >= 6, 'P2. un periodo largo (45 días) también');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select ads_leads(%L, %L)$$, :'hoy', :'hoy')) like '%forbidden%' and pg_temp.err(null, format($$select ads_leads(%L, %L)$$, :'hoy', :'hoy')) like '%forbidden%', 'P3. un asesor, y quien no tiene sesión, no la ve');
select pg_temp.ok(not has_function_privilege('anon', 'public.ads_leads(date,date)', 'execute') and has_function_privilege('authenticated', 'public.ads_leads(date,date)', 'execute'), 'P4. el rol anónimo no puede ejecutarla');

\echo '=== ANUNCIOS · LEADS Y FUNNEL: TODAS LAS PRUEBAS PASARON ==='
