-- «Anuncios» · el origen real de las ventas sin anuncio (superchat_leads.origin_label, ads_lead_label y su efecto en ad_attribution_range y
-- ads_sales) contra Postgres real. Ejecutar con supabase/tests/run.sh.
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
$$ begin if cond is not true then raise exception 'FALLÓ: %', msg; end if; raise notice 'ok  %', msg; end $$;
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
create or replace function pg_temp.fails(sql text, expect text) returns boolean language plpgsql as
$$ begin execute sql; return false; exception when others then return sqlerrm like '%' || expect || '%'; end $$;
-- Ventas / dinero de un origen anotado en la atribución (0 si no aparece).
create or replace function pg_temp.by_origin(r jsonb, k text, col text default 'sales') returns bigint language sql as
$$ select coalesce((select (x->>col)::bigint from jsonb_array_elements(r->'by_origin') x where x->>'origin' = k), 0) $$;
-- Una fila de la lista de ventas.
create or replace function pg_temp.row_of(r jsonb, id text) returns jsonb language sql as
$$ select x from jsonb_array_elements(r->'rows') x where x->>'id' = id $$;
create or replace function pg_temp.delta(a jsonb, b jsonb, k1 text, k2 text) returns bigint language sql as
$$ select (a->k1->>k2)::bigint - (b->k1->>k2)::bigint $$;

\set adm 'ad7a0000-0000-0000-0000-000000000001'
\set asesor 'ad7a0000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'lo-admin@x.co'), (:'asesor', 'lo-asesor@x.co');
insert into staff (user_id, role, full_name, provider_id) values (:'adm', 'admin', 'Admin LO', null), (:'asesor', 'advisor', 'Asesora LO', null);

select public.bogota_date(now()) as hoy \gset

create or replace function pg_temp.venta(n int, phone text, chan text, total int) returns uuid language plpgsql as
$$
declare bid uuid := ('ad7b0000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
  values (bid, 'cabalgata', current_date + 9, 'afternoon', 'h1', 2, 0, total, total / 5, 'Cliente LO ' || n, 'lo@x.co', phone, 'Hotel Sol', 'pending_payment');
  update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-LO-' || n, sale_channel = chan where bookings.id = bid;
  return bid;
end $$;

select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as base \gset

-- Clientes de Superchat: 01 «Web 2» (sin anuncio), 02 llegó por PC-AD212, 03 sin origen anotado, 05 dos contactos (antes de la venta
-- «Referido», después «Instagram»), 08 «Web 2» pero su venta tiene un anuncio puesto a mano.
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at, origin, ad_code, origin_label) values
  ('ct_LO0001', 'cv_LO0001', 'mc_LO', '3005550001', now() - interval '3 hours', 'Web', null, 'Web 2'),
  ('ct_LO0002', 'cv_LO0002', 'mc_LO', '3005550002', now() - interval '3 hours', 'PC-AD212', 'PC-AD212', 'AD212'),
  ('ct_LO0003', 'cv_LO0003', 'mc_LO', '3005550003', now() - interval '3 hours', 'Otro', null, null),
  ('ct_LO0005', 'cv_LO0005', 'mc_LO', '3005550005', now() - interval '5 hours', 'Otro', null, 'Referido'),
  ('ct_LO0055', 'cv_LO0055', 'mc_LO', '3005550005', now() + interval '1 hour', 'Otro', null, 'Instagram'),
  ('ct_LO0008', 'cv_LO0008', 'mc_LO', '3005550008', now() - interval '3 hours', 'Web', null, 'Web 2');

select pg_temp.venta(1, '+573005550001', 'whatsapp', 260000) as v1 \gset
select pg_temp.venta(2, '3005550002', 'whatsapp', 300000) as v2 \gset
select pg_temp.venta(3, '3005550003', 'call', 150000) as v3 \gset
select pg_temp.venta(4, '3005550001', 'web', 400000) as v4 \gset
select pg_temp.venta(5, '3005550005', 'whatsapp', 120000) as v5 \gset
select pg_temp.venta(6, '3005550006', 'whatsapp', 90000) as v6 \gset
select pg_temp.venta(7, '3005550001', 'whatsapp', 80000) as v7 \gset
select pg_temp.venta(8, '3005550008', 'whatsapp', 500000) as v8 \gset
-- 06 no tiene cliente en Superchat y se marca «otros»; 07 (cliente «Web 2») también; 08 tiene un anuncio puesto a mano.
select pg_temp.q(:'adm', format($$select ads_mark_sale(%L)::text$$, :'v6'));
select pg_temp.q(:'adm', format($$select ads_mark_sale(%L)::text$$, :'v7'));
select pg_temp.q(:'adm', format($$select ads_set_sale_origin(%L, %L)::text$$, :'v8', 'PC-AD111'));

-- ---------- Atribución ----------
select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as r \gset
select pg_temp.ok(pg_temp.by_origin(:'r'::jsonb, 'Web 2') = 2 and pg_temp.by_origin(:'r'::jsonb, 'Web 2', 'revenue_cop') = 340000,
  'A1. «Web 2» cuenta 2 ventas por $340.000 (la automática y la marcada como otros), no la de la web ni la del anuncio a mano');
select pg_temp.ok(pg_temp.by_origin(:'r'::jsonb, 'Referido') = 1 and pg_temp.by_origin(:'r'::jsonb, 'Instagram') = 0,
  'A2. con dos clientes del mismo celular manda el que escribió ANTES de la venta (Referido, no Instagram)');
select pg_temp.ok(pg_temp.by_origin(:'r'::jsonb, 'AD212') = 0 and exists (select 1 from jsonb_array_elements(:'r'::jsonb->'by_code') x where x->>'code' = 'PC-AD212' and (x->>'sales')::int = 1),
  'A3. un cliente que vino por un anuncio sigue contando para su anuncio (no como origen anotado)');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r'::jsonb->'by_code') x where x->>'code' = 'PC-AD111' and (x->>'sales')::int = 1),
  'A4. el anuncio puesto a mano manda sobre el origen anotado');
select pg_temp.ok(pg_temp.delta(:'r'::jsonb, :'base'::jsonb, 'other', 'count') = 1 and pg_temp.delta(:'r'::jsonb, :'base'::jsonb, 'other', 'revenue_cop') = 90000,
  'A5. «otros» queda solo con la venta sin origen anotado (la marcada con cliente «Web 2» cuenta en «Web 2»)');
select pg_temp.ok(pg_temp.delta(:'r'::jsonb, :'base'::jsonb, 'web', 'count') = 1, 'A6. la venta de la web sigue siendo web');
select pg_temp.ok(pg_temp.delta(:'r'::jsonb, :'base'::jsonb, 'attributable', 'count') = 3 and pg_temp.delta(:'r'::jsonb, :'base'::jsonb, 'attributed', 'count') = 2,
  'A7. atribuibles: solo las del anuncio y la sin origen (3); con anuncio: 2 — un origen anotado no cuenta como faltante');
select pg_temp.ok(pg_temp.delta(:'r'::jsonb, :'base'::jsonb, 'unattributed', 'no_code') = 1 and pg_temp.delta(:'r'::jsonb, :'base'::jsonb, 'unattributed', 'no_lead') = 0,
  'A8. «sin anuncio»: solo la del cliente sin origen anotado');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r'::jsonb->'unattributed_sales') x where x->>'id' = :'v3')
  and not exists (select 1 from jsonb_array_elements(:'r'::jsonb->'unattributed_sales') x where x->>'id' in (:'v1', :'v5', :'v7')),
  'A9. la lista de ventas sin anuncio no trae las que tienen origen anotado');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r'::jsonb->'other_sales') x where x->>'id' = :'v6')
  and not exists (select 1 from jsonb_array_elements(:'r'::jsonb->'other_sales') x where x->>'id' = :'v7'),
  'A10. la lista de «otros» trae solo las que cuentan como otros');

-- ---------- Lista de ventas ----------
select pg_temp.q(:'adm', format($$select ads_sales(%L, %L)::text$$, :'hoy', :'hoy')) as l \gset
select pg_temp.ok(pg_temp.row_of(:'l'::jsonb, :'v1')->>'lead_origin' = 'Web 2' and pg_temp.row_of(:'l'::jsonb, :'v1')->'code' = 'null'::jsonb,
  'L1. la venta sin anuncio trae el origen anotado de su cliente');
select pg_temp.ok(pg_temp.row_of(:'l'::jsonb, :'v7')->>'lead_origin' = 'Web 2' and (pg_temp.row_of(:'l'::jsonb, :'v7')->>'other')::boolean,
  'L2. también la marcada como otros (sigue marcada)');
select pg_temp.ok(pg_temp.row_of(:'l'::jsonb, :'v2')->'lead_origin' = 'null'::jsonb and pg_temp.row_of(:'l'::jsonb, :'v2')->>'code' = 'PC-AD212',
  'L3. la del anuncio no trae origen anotado (su origen es el anuncio)');
select pg_temp.ok(pg_temp.row_of(:'l'::jsonb, :'v5')->>'lead_origin' = 'Referido' and pg_temp.row_of(:'l'::jsonb, :'v3')->'lead_origin' = 'null'::jsonb,
  'L4. el cliente de antes de la venta manda; sin origen anotado, nada');

-- ---------- Reglas ----------
select pg_temp.ok(pg_temp.fails($$update superchat_leads set origin_label = '' where contact_id = 'ct_LO0003'$$, 'superchat_leads_origin_label_check'), 'R1. un origen vacío no se guarda');
select pg_temp.ok(pg_temp.fails(format($$update superchat_leads set origin_label = %L where contact_id = 'ct_LO0003'$$, repeat('x', 121)), 'superchat_leads_origin_label_check'), 'R2. más de 120 letras tampoco');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.ads_lead_label(text, timestamp with time zone)', 'execute')
  and not has_function_privilege('anon', 'public.ads_lead_label(text, timestamp with time zone)', 'execute'), 'R3. ads_lead_label no se llama directo');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select ads_sales(%L, %L)$$, :'hoy', :'hoy')) is not null, 'R4. una asesora no lee la lista');

\echo '=== ORIGEN DEL LEAD: TODAS LAS PRUEBAS PASARON ==='
