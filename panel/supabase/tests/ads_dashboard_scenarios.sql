-- «Anuncios» · tablero por periodo (ads_summary, ads_sales, ad_attribution_range) contra Postgres real: orígenes, experiencia de entrada,
-- venta cruzada, validación del periodo y permisos. Ejecutar con supabase/tests/run.sh (después de las migraciones).
-- Autónomo y a prueba de base compartida: celulares propios y las cuentas generales se miden contra una línea base tomada antes de sembrar.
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

\set adm 'ab000000-0000-0000-0000-000000000001'
\set asesor 'ab000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'ab-admin@x.co'), (:'asesor', 'ab-asesor@x.co');
insert into staff (user_id, role, full_name, provider_id) values (:'adm', 'admin', 'Admin AB', null), (:'asesor', 'advisor', 'Asesora AB', null);

-- Línea base de hoy (hora de Colombia).
select public.bogota_date(now()) as hoy \gset
select pg_temp.q(:'adm', format($$select ads_summary(%L, %L)::text$$, :'hoy', :'hoy')) as base \gset
select pg_temp.q(:'adm', format($$select ads_sales(%L, %L)::text$$, :'hoy', :'hoy')) as base_v \gset

-- Clientes de Superchat: A entró por AD131 (velero), B por AD121 (paddle), C por un anuncio de tráfico.
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at, origin, ad_code) values
  ('ct_AB0001', 'cv_AB0001', 'mc_AB', '3001118801', now() - interval '1 hour', 'PC-AD131', 'PC-AD131'),
  ('ct_AB0002', 'cv_AB0002', 'mc_AB', '3001118802', now() - interval '1 hour', 'PC-AD121', 'PC-AD121'),
  ('ct_AB0003', 'cv_AB0003', 'mc_AB', '3001118803', now() - interval '1 hour', 'PC-TR01', 'PC-TR01'),
  ('ct_AB0004', 'cv_AB0004', 'mc_AB', '3001118804', now() - interval '1 hour', 'PC-AD112', 'PC-AD112');

create or replace function pg_temp.venta(n int, exp text, phone text, chan text, total int, name text, status text default 'confirmed') returns void language plpgsql as
$$
declare bid uuid := ('ab0b0000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
  values (bid, exp, current_date + 9, 'afternoon', 'h1', 2, 0, total, total / 5, name, 'ab@x.co', phone, 'Hotel Sol', 'pending_payment');
  update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-AB-' || n, sale_channel = chan where bookings.id = bid;
  if status = 'cancelled' then update bookings set booking_status = 'cancelled' where bookings.id = bid; end if;
end $$;

select pg_temp.venta(1, 'velero',    '+573001118801', 'whatsapp', 150000, 'Cliente Uno AB');       -- AD131 (velero) compra velero
select pg_temp.venta(2, 'cabalgata', '3001118801',    'whatsapp', 130000, 'Cliente Uno AB');       -- el mismo cliente compra además cabalgata (venta cruzada)
select pg_temp.venta(3, 'paddle',    '(300) 111-8802', 'whatsapp', 210000, 'Cliente Dos AB');      -- AD121 (paddle) compra paddle
select pg_temp.venta(4, 'cabalgata', '300 111 8803',  'call',     130000, 'Cliente Tres AB');      -- anuncio de tráfico
select pg_temp.venta(5, 'cabalgata', '3001118899',    'whatsapp', 130000, 'Cliente Cinco AB');     -- sin cliente en Superchat
select pg_temp.venta(6, 'paddle',    '3001118898',    'call',     210000, 'Cliente Seis AB');      -- sin cliente en Superchat (llamada)
select pg_temp.venta(7, 'velero',    '+573001118801', 'web',      150000, 'Cliente Uno AB');       -- la WEB no se atribuye
select pg_temp.venta(8, 'cabalgata', '3001118801',    'whatsapp', 999000, 'Cancelada AB', 'cancelled'); -- cancelada: no cuenta

select pg_temp.q(:'adm', format($$select ads_summary(%L, %L)::text$$, :'hoy', :'hoy')) as r \gset
select pg_temp.q(:'adm', format($$select ads_sales(%L, %L)::text$$, :'hoy', :'hoy')) as rv \gset

-- ---------- Resumen ----------
select pg_temp.ok((:'r'::jsonb->'sales'->>'count')::int - (:'base'::jsonb->'sales'->>'count')::int = 7, 'R1. cuentan 7 ventas nuevas (la cancelada no)');
select pg_temp.ok((:'r'::jsonb->'sales'->>'revenue_cop')::bigint - (:'base'::jsonb->'sales'->>'revenue_cop')::bigint = 150000 + 130000 + 210000 + 130000 + 130000 + 210000 + 150000, 'R2. por 1.110.000 en valor neto');
select pg_temp.ok((:'r'::jsonb->'sales'->>'adults')::int - (:'base'::jsonb->'sales'->>'adults')::int = 14, 'R3. y 14 adultos');
select pg_temp.ok((:'r'::jsonb->'from_ads'->>'count')::int - (:'base'::jsonb->'from_ads'->>'count')::int = 3
  and (:'r'::jsonb->'from_ads'->>'revenue_cop')::bigint - (:'base'::jsonb->'from_ads'->>'revenue_cop')::bigint = 490000, 'R4. 3 ventas vienen de un anuncio de venta (150.000 + 130.000 + 210.000)');
select pg_temp.ok((select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'by_origin') x where x->>'origin' = 'ad') - (select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'by_origin') x where x->>'origin' = 'ad') = 3
  and (select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'by_origin') x where x->>'origin' = 'traffic') - (select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'by_origin') x where x->>'origin' = 'traffic') = 1
  and (select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'by_origin') x where x->>'origin' = 'whatsapp') - (select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'by_origin') x where x->>'origin' = 'whatsapp') = 1
  and (select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'by_origin') x where x->>'origin' = 'call') - (select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'by_origin') x where x->>'origin' = 'call') = 1
  and (select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'by_origin') x where x->>'origin' = 'web') - (select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'by_origin') x where x->>'origin' = 'web') = 1, 'R5. por origen: 3 anuncios, 1 tráfico, 1 WhatsApp y 1 llamada sin anuncio, 1 web');
select pg_temp.ok((select array_agg(x->>'origin' order by ord) from jsonb_array_elements(:'r'::jsonb->'by_origin') with ordinality t(x, ord)) = array['ad', 'traffic', 'whatsapp', 'call', 'web', 'other'], 'R6. los seis orígenes (con «otros», las ventas marcadas) siempre vienen, en orden fijo (aunque estén en cero)');
select pg_temp.ok((select sum((x->>'sales')::int) from jsonb_array_elements(:'r'::jsonb->'by_origin') x) = (:'r'::jsonb->'sales'->>'count')::int, 'R7. los orígenes suman EXACTAMENTE todas las ventas (nada se pierde ni se cuenta dos veces)');
select pg_temp.ok((select sum((x->>'revenue_cop')::bigint) from jsonb_array_elements(:'r'::jsonb->'by_origin') x) = (:'r'::jsonb->'sales'->>'revenue_cop')::bigint, 'R8. y en dinero también');

-- Experiencia comprada
select pg_temp.ok((select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'by_experience') x where x->>'experience' = 'velero') - coalesce((select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'by_experience') x where x->>'experience' = 'velero'), 0) = 2
  and (select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'by_experience') x where x->>'experience' = 'paddle') - coalesce((select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'by_experience') x where x->>'experience' = 'paddle'), 0) = 2
  and (select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'by_experience') x where x->>'experience' = 'cabalgata') - coalesce((select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'by_experience') x where x->>'experience' = 'cabalgata'), 0) = 3, 'E1. por experiencia comprada: velero 2, paddle 2, cabalgata 3');

-- Experiencia de ENTRADA (la del anuncio por el que llegó el cliente) y venta cruzada
select pg_temp.ok((select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'by_entry') x where x->>'entry' = 'velero') - coalesce((select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'by_entry') x where x->>'entry' = 'velero'), 0) = 2
  and (select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'by_entry') x where x->>'entry' = 'paddle') - coalesce((select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'by_entry') x where x->>'entry' = 'paddle'), 0) = 1, 'X1. por experiencia de entrada: lo que compró el cliente del anuncio de velero son 2 ventas, el de paddle 1');
select pg_temp.ok((select (x->>'leads')::int from jsonb_array_elements(:'r'::jsonb->'by_entry') x where x->>'entry' = 'velero') - coalesce((select (x->>'leads')::int from jsonb_array_elements(:'base'::jsonb->'by_entry') x where x->>'entry' = 'velero'), 0) = 1
  and (select (x->>'leads')::int from jsonb_array_elements(:'r'::jsonb->'by_entry') x where x->>'entry' = 'cabalgata') - coalesce((select (x->>'leads')::int from jsonb_array_elements(:'base'::jsonb->'by_entry') x where x->>'entry' = 'cabalgata'), 0) = 1, 'X2. y sus clientes que llegaron: 1 por velero, 1 por cabalgata (el de tráfico no cuenta como entrada de venta)');
select pg_temp.ok((select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'cross') x where x->>'entry' = 'velero' and x->>'bought' = 'cabalgata') - coalesce((select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'cross') x where x->>'entry' = 'velero' and x->>'bought' = 'cabalgata'), 0) = 1,
  'X3. venta cruzada: entró por el velero y compró además cabalgata (1)');
select pg_temp.ok((select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'cross') x where x->>'entry' = 'velero' and x->>'bought' = 'velero') - coalesce((select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'cross') x where x->>'entry' = 'velero' and x->>'bought' = 'velero'), 0) = 1, 'X4. y entró por el velero y compró velero (la compra de la web del mismo cliente no entra)');

-- Por día
select pg_temp.ok((select (x->>'sales')::int from jsonb_array_elements(:'r'::jsonb->'by_day') x where (x->>'day')::date = :'hoy'::date) - coalesce((select (x->>'sales')::int from jsonb_array_elements(:'base'::jsonb->'by_day') x where (x->>'day')::date = :'hoy'::date), 0) = 7, 'D1. por día: hoy suma las 7 ventas');

-- ---------- Lista de ventas ----------
select pg_temp.ok((:'rv'::jsonb->>'total')::int - (:'base_v'::jsonb->>'total')::int = 7, 'V1. la lista cuenta las mismas 7 ventas');
select pg_temp.ok((select x->>'code' from jsonb_array_elements(:'rv'::jsonb->'rows') x where x->>'name' = 'Cliente Dos AB') = 'PC-AD121'
  and (select x->>'code' is null from jsonb_array_elements(:'rv'::jsonb->'rows') x where x->>'name' = 'Cliente Cinco AB'), 'V2. cada venta trae el anuncio de origen (o ninguno)');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(:'rv'::jsonb->'rows') x where x->>'name' = 'Cancelada AB'), 'V3. la cancelada no está');
select pg_temp.ok((select count(*) from (select distinct jsonb_object_keys(x) k from jsonb_array_elements(:'rv'::jsonb->'rows') x) t) = 12
  and not exists (select 1 from jsonb_array_elements(:'rv'::jsonb->'rows') x, jsonb_object_keys(x) k where k not in ('id', 'day', 'channel', 'name', 'product', 'people', 'net_cop', 'code', 'other', 'manual', 'lead_code', 'lead_origin')), 'V4. cada fila trae solo 12 campos (si la marcaron como «otros», si el origen se puso a mano, el código sugerido y el origen anotado del cliente): sin celular ni correo');
select pg_temp.ok((select x->>'people' from jsonb_array_elements(:'rv'::jsonb->'rows') x where x->>'name' = 'Cliente Tres AB') = '2', 'V5. y las personas (adultos + niños + infantes)');

-- ---------- La atribución por periodo es la misma de siempre ----------
select pg_temp.q(:'adm', $$select ad_attribution()::text$$) as am \gset
select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, date_trunc('month', now())::date, :'hoy')) as ar \gset
select pg_temp.ok((:'am'::jsonb->'sales') = (:'ar'::jsonb->'sales') and (:'am'::jsonb->'attributed') = (:'ar'::jsonb->'attributed') and (:'am'::jsonb->'unattributed') = (:'ar'::jsonb->'unattributed') and (:'am'::jsonb->'by_code') = (:'ar'::jsonb->'by_code'),
  'A1. ad_attribution(mes) y ad_attribution_range(1.º del mes, hoy) dan lo mismo');
select pg_temp.ok((:'ar'::jsonb->>'from')::date = date_trunc('month', now())::date and (:'ar'::jsonb->>'to')::date = :'hoy'::date and jsonb_typeof(:'ar'::jsonb->'unattributed_sales') = 'array', 'A2. y el periodo y los campos nuevos vienen');
select pg_temp.ok((pg_temp.q(:'adm', $$select (ad_attribution(((date_trunc('month', now()) - interval '1 month')::date))->>'month')$$))::date = (date_trunc('month', now()) - interval '1 month')::date, 'A3. ad_attribution(mes pasado) sigue devolviendo ese mes');

-- ---------- Periodos válidos ----------
select pg_temp.ok(pg_temp.err(:'adm', format($$select ads_summary(%L, %L)$$, :'hoy'::date + 1, :'hoy'::date + 1)) like '%invalid_date%', 'P1. un periodo que llega al futuro no se consulta');
select pg_temp.ok(pg_temp.err(:'adm', format($$select ads_summary(%L, %L)$$, :'hoy'::date, :'hoy'::date - 1)) like '%invalid_date%', 'P2. ni uno con el fin antes del inicio');
select pg_temp.ok(pg_temp.err(:'adm', format($$select ads_sales(%L, %L)$$, :'hoy'::date - 401, :'hoy'::date)) like '%invalid_date%', 'P3. ni de más de 400 días');
select pg_temp.ok(pg_temp.err(:'adm', format($$select ad_attribution_range(%L, %L)$$, (date_trunc('month', now()) - interval '25 months')::date, :'hoy'::date - 380)) like '%invalid_date%', 'P4. ni más de 24 meses atrás');
select pg_temp.ok(pg_temp.err(:'adm', $$select ads_summary(null, null)$$) like '%invalid_date%', 'P5. ni sin fechas');
select pg_temp.ok(pg_temp.q(:'adm', format($$select (ads_summary(%L, %L)->'sales'->>'count')$$, :'hoy'::date - 7, :'hoy'::date)) is not null, 'P6. los 7 días terminados hoy sí');

-- ---------- Permisos ----------
select pg_temp.ok(pg_temp.err(:'asesor', format($$select ads_summary(%L, %L)$$, :'hoy', :'hoy')) like '%forbidden%', 'S1. un asesor no ve el resumen');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select ads_sales(%L, %L)$$, :'hoy', :'hoy')) like '%forbidden%', 'S2. ni la lista de ventas');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select ad_attribution_range(%L, %L)$$, :'hoy', :'hoy')) like '%forbidden%', 'S3. ni la atribución por periodo');
select pg_temp.ok(pg_temp.err(null, format($$select ads_summary(%L, %L)$$, :'hoy', :'hoy')) like '%forbidden%', 'S4. ni sin sesión');
select pg_temp.ok(not has_function_privilege('anon', 'public.ads_summary(date,date)', 'execute') and not has_function_privilege('anon', 'public.ads_sales(date,date)', 'execute') and not has_function_privilege('anon', 'public.ad_attribution_range(date,date)', 'execute'), 'S5. el rol anónimo no puede ejecutarlas');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.ads_sales_base(date,date)', 'execute') and not has_function_privilege('authenticated', 'public.ads_check_period(date,date)', 'execute') and not has_function_privilege('authenticated', 'public.ads_code_experience(text)', 'execute'), 'S6. las ayudas internas no se llaman desde fuera');

-- ---------- Experiencia de un código ----------
select pg_temp.ok(public.ads_code_experience('PC-AD111') = 'cabalgata' and public.ads_code_experience('PC-AD122') = 'paddle' and public.ads_code_experience('PC-AD131') = 'velero'
  and public.ads_code_experience('PC-AD141') = 'otro' and public.ads_code_experience('PC-TR01') is null and public.ads_code_experience(null) is null, 'C1. el 2.º dígito del código dice la experiencia (1 cabalgata, 2 paddle, 3 velero); tráfico y vacío, ninguna');

\echo '=== ANUNCIOS · TABLERO POR PERIODO: TODAS LAS PRUEBAS PASARON ==='
