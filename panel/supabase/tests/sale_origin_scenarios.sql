-- «Anuncios» · cambiar el origen de una venta a mano (ads_set_sale_origin y su efecto en ad_attribution_range, ads_summary, ads_sales y
-- ads_sales_base) contra Postgres real. Ejecutar con supabase/tests/run.sh.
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
-- Ventas / dinero de un origen en el resumen (0 si no aparece).
create or replace function pg_temp.n_origin(r jsonb, k text, col text default 'sales') returns bigint language sql as
$$ select coalesce((select (x->>col)::bigint from jsonb_array_elements(r->'by_origin') x where x->>'origin' = k), 0) $$;
-- Que una sentencia falle con ese texto (también para el dueño de la base).
create or replace function pg_temp.fails(sql text, expect text) returns boolean language plpgsql as
$$ begin execute sql; return false; exception when others then return sqlerrm like '%' || expect || '%'; end $$;

\set adm 'ad9a0000-0000-0000-0000-000000000001'
\set asesor 'ad9a0000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'so-admin@x.co'), (:'asesor', 'so-asesor@x.co');
insert into staff (user_id, role, full_name, provider_id) values (:'adm', 'admin', 'Admin SO', null), (:'asesor', 'advisor', 'Asesora SO', null);

select public.bogota_date(now()) as hoy \gset

create or replace function pg_temp.venta(n int, phone text, chan text, total int, status text default 'confirmed') returns void language plpgsql as
$$
declare bid uuid := ('ad9b0000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
  values (bid, 'parasail', current_date + 9, 'afternoon', 'h1', 2, 0, total, total / 5, 'Cliente SO', 'so@x.co', phone, 'Hotel Sol', 'pending_payment');
  update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-SO-' || n, sale_channel = chan where bookings.id = bid;
  if status = 'cancelled' then update bookings set booking_status = 'cancelled' where bookings.id = bid; end if;
end $$;

select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as base \gset
select pg_temp.q(:'adm', format($$select ads_summary(%L, %L)::text$$, :'hoy', :'hoy')) as sbase \gset

-- El cliente 1 escribió por un anuncio y luego compró en la WEB (el asesor le pasó el link). El 2 compró por WhatsApp sin cliente en Superchat.
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at, origin, ad_code) values
  ('ct_SO0001', 'cv_SO0001', 'mc_SO', '3004447701', now() - interval '3 hours', 'PC-AD212', 'PC-AD212');
select pg_temp.venta(1, '+573004447701', 'web', 400000);
select pg_temp.venta(2, '3004447702', 'whatsapp', 210000);
select pg_temp.venta(3, '3004447703', 'whatsapp', 999000, 'cancelled');
select 'ad9b0000-0000-0000-0000-000000000001' as v1, 'ad9b0000-0000-0000-0000-000000000002' as v2, 'ad9b0000-0000-0000-0000-000000000003' as v3 \gset

-- ---------- Antes: la venta de la web no se atribuye, pero la lista sugiere el código del cliente ----------
select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as r0 \gset
select pg_temp.ok((:'r0'::jsonb->'web'->>'count')::int - (:'base'::jsonb->'web'->>'count')::int = 1
  and not exists (select 1 from jsonb_array_elements(:'r0'::jsonb->'by_code') x where x->>'code' = 'PC-AD212' and (x->>'sales')::int > 0), 'O0. antes: la venta de la web cuenta como web y no para el anuncio');
select pg_temp.q(:'adm', format($$select ads_sales(%L, %L)::text$$, :'hoy', :'hoy')) as l0 \gset
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'l0'::jsonb->'rows') x where x->>'id' = :'v1' and x->'code' = 'null'::jsonb
  and x->>'lead_code' = 'PC-AD212' and not (x->>'manual')::boolean), 'O0b. la lista sugiere PC-AD212 (el código del cliente) y no está asignada a mano');

-- ---------- Asignar el anuncio a la venta de la web ----------
select pg_temp.q(:'adm', format($$select ads_set_sale_origin(%L, %L)::text$$, :'v1', ' pc-ad212 '));
select pg_temp.ok((select kind = 'ad' and ad_code = 'PC-AD212' and marked_by = :'adm' from ads_sale_marks where booking_id = :'v1'), 'O1. queda la marca con el código normalizado y quién la puso');
select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as r1 \gset
select pg_temp.ok((:'r1'::jsonb->'web'->>'count')::int = (:'base'::jsonb->'web'->>'count')::int, 'O2. deja de contar como web');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r1'::jsonb->'by_code') x where x->>'code' = 'PC-AD212' and (x->>'sales')::int = 1 and (x->>'revenue_cop')::bigint = 400000), 'O3. cuenta para PC-AD212: 1 venta por $400.000');
select pg_temp.ok((:'r1'::jsonb->'attributed'->>'count')::int - (:'base'::jsonb->'attributed'->>'count')::int = 1, 'O4. sube en «con anuncio de origen»');
select pg_temp.q(:'adm', format($$select ads_summary(%L, %L)::text$$, :'hoy', :'hoy')) as s1 \gset
select pg_temp.ok(pg_temp.n_origin(:'s1'::jsonb, 'ad') - pg_temp.n_origin(:'sbase'::jsonb, 'ad') = 1 and pg_temp.n_origin(:'s1'::jsonb, 'web') = pg_temp.n_origin(:'sbase'::jsonb, 'web'), 'O5. en el resumen pasa de web a anuncio');
select pg_temp.q(:'adm', format($$select ads_sales(%L, %L)::text$$, :'hoy', :'hoy')) as l1 \gset
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'l1'::jsonb->'rows') x where x->>'id' = :'v1' and x->>'code' = 'PC-AD212' and (x->>'manual')::boolean and x->>'channel' = 'web'), 'O6. en la lista sale con PC-AD212, marcada a mano y con su canal web');
select pg_temp.ok((select code = 'PC-AD212' and not is_web from ads_sales_base(:'hoy', :'hoy') where id = :'v1'), 'O7. la base común (reporte diario y reportes a la medida) también la cuenta para el anuncio');
select pg_temp.ok((select sale_channel = 'web' from bookings where id = :'v1'), 'O8. la venta no cambia: sigue siendo de la web en Reservas');

-- ---------- Una venta por WhatsApp sin cliente: asignar un anuncio de tráfico, cambiarlo y pasarla a «otros» ----------
select pg_temp.q(:'adm', format($$select ads_set_sale_origin(%L, %L)::text$$, :'v2', 'PC-TR03'));
select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as r2 \gset
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r2'::jsonb->'by_code') x where x->>'code' = 'PC-TR03' and (x->>'sales')::int = 1)
  and (:'r2'::jsonb->'unattributed'->>'no_lead')::int = (:'base'::jsonb->'unattributed'->>'no_lead')::int, 'O9. la de WhatsApp cuenta para PC-TR03 y sale de «sin cliente»');
select pg_temp.q(:'adm', format($$select ads_set_sale_origin(%L, %L)::text$$, :'v2', 'PC-AD111'));
select pg_temp.ok((select count(*) = 1 and min(ad_code) = 'PC-AD111' from ads_sale_marks where booking_id = :'v2'), 'O10. cambiar de anuncio reemplaza la marca (una sola por venta)');
select pg_temp.q(:'adm', format($$select ads_mark_sale(%L)::text$$, :'v2'));
select pg_temp.ok((select kind = 'other' and ad_code is null from ads_sale_marks where booking_id = :'v2'), 'O11. «otros» reemplaza la marca de anuncio');
select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as r3 \gset
select pg_temp.ok((:'r3'::jsonb->'other'->>'count')::int = 1 and not exists (select 1 from jsonb_array_elements(:'r3'::jsonb->'by_code') x where x->>'code' = 'PC-AD111'), 'O12. ahora cuenta como otros y no para el anuncio');

-- ---------- Volver al origen automático ----------
select pg_temp.q(:'adm', format($$select ads_unmark_sale(%L)::text$$, :'v1'));
select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as r4 \gset
select pg_temp.ok((:'r4'::jsonb->'web'->>'count')::int - (:'base'::jsonb->'web'->>'count')::int = 1, 'O13. «Automático» la devuelve a web');

-- ---------- Reglas ----------
select pg_temp.ok(pg_temp.err(:'adm', format($$select ads_set_sale_origin(%L, %L)$$, :'v1', 'AD12')) = 'invalid_data', 'R1. un código mal escrito no se acepta');
select pg_temp.ok(pg_temp.err(:'adm', format($$select ads_set_sale_origin(%L, %L)$$, :'v1', null)) = 'invalid_data', 'R2. sin código tampoco');
select pg_temp.ok(pg_temp.err(:'adm', format($$select ads_set_sale_origin(%L, %L)$$, :'v3', 'PC-AD111')) = 'not_found', 'R3. una venta cancelada no se cambia');
select pg_temp.ok(pg_temp.fails($$insert into ads_sale_marks (booking_id, kind) values ('ad9b0000-0000-0000-0000-000000000001', 'ad')$$, 'ads_sale_marks_kind_code'), 'R4. la base no deja una marca de anuncio sin código');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select ads_set_sale_origin(%L, %L)$$, :'v1', 'PC-AD111')) is not null, 'X1. una asesora no puede cambiar el origen');
select pg_temp.ok(not has_function_privilege('anon', 'public.ads_set_sale_origin(uuid, text)', 'execute'), 'X2. el rol anónimo tampoco');

\echo '=== CAMBIAR ORIGEN DE LA VENTA: TODAS LAS PRUEBAS PASARON ==='
