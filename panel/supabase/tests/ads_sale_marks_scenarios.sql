-- «Anuncios» · ventas marcadas como «Otros» (ads_sale_marks, ads_mark_sale, ads_unmark_sale y su efecto en ad_attribution_range, ads_summary y
-- ads_sales) contra Postgres real. Ejecutar con supabase/tests/run.sh.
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

\set adm 'ad8a0000-0000-0000-0000-000000000001'
\set asesor 'ad8a0000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'mk-admin@x.co'), (:'asesor', 'mk-asesor@x.co');
insert into staff (user_id, role, full_name, provider_id) values (:'adm', 'admin', 'Admin MK', null), (:'asesor', 'advisor', 'Asesora MK', null);

select public.bogota_date(now()) as hoy \gset

create or replace function pg_temp.venta(n int, phone text, chan text, total int, status text default 'confirmed') returns void language plpgsql as
$$
declare bid uuid := ('ad8b0000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
  values (bid, 'cabalgata', current_date + 9, 'afternoon', 'h1', 2, 0, total, total / 5, 'Cliente Secreto MK', 'mk@x.co', phone, 'Hotel Sol', 'pending_payment');
  update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-MK-' || n, sale_channel = chan where bookings.id = bid;
  if status = 'cancelled' then update bookings set booking_status = 'cancelled' where bookings.id = bid; end if;
end $$;

select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as base \gset
select pg_temp.q(:'adm', format($$select ads_summary(%L, %L)::text$$, :'hoy', :'hoy')) as sbase \gset

-- Un cliente con código que escribió ANTES de la venta (venta 1: ya tiene anuncio).
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at, origin, ad_code) values
  ('ct_MK0001', 'cv_MK0001', 'mc_MK', '3003337701', now() - interval '3 hours', 'PC-AD131', 'PC-AD131');
select pg_temp.venta(1, '+573003337701', 'whatsapp', 150000);   -- con anuncio
select pg_temp.venta(2, '3003337702', 'whatsapp', 230000);      -- sin cliente de Superchat
select pg_temp.venta(3, '3003337703', 'call', 260000);          -- sin cliente de Superchat
select pg_temp.venta(4, '3003337704', 'web', 130000);           -- de la web
select pg_temp.venta(5, '3003337705', 'whatsapp', 999000, 'cancelled'); -- cancelada
select 'ad8b0000-0000-0000-0000-000000000002' as v2, 'ad8b0000-0000-0000-0000-000000000001' as v1, 'ad8b0000-0000-0000-0000-000000000003' as v3,
       'ad8b0000-0000-0000-0000-000000000004' as v4, 'ad8b0000-0000-0000-0000-000000000005' as v5 \gset

select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as r0 \gset
select pg_temp.ok((:'r0'::jsonb->'attributable'->>'count')::int - (:'base'::jsonb->'attributable'->>'count')::int = 3
  and (:'r0'::jsonb->'attributed'->>'count')::int - (:'base'::jsonb->'attributed'->>'count')::int = 1
  and (:'r0'::jsonb->'unattributed'->>'no_lead')::int - (:'base'::jsonb->'unattributed'->>'no_lead')::int = 2, 'M0. antes de marcar: 3 ventas atribuibles, 1 con anuncio y 2 sin cliente');
select pg_temp.ok((:'r0'::jsonb->'other'->>'count')::int = 0 and jsonb_array_length(:'r0'::jsonb->'other_sales') = 0, 'M0b. sin marcas, «otros» viene en cero');

-- ---------- Marcar ----------
select pg_temp.q(:'adm', format($$select ads_mark_sale(%L)::text$$, :'v2'));
select pg_temp.ok((select count(*) from ads_sale_marks) = 1, 'M1. la venta queda marcada');
select pg_temp.ok((select marked_by from ads_sale_marks) = :'adm'::uuid, 'M1b. con quién la marcó');
select pg_temp.q(:'adm', format($$select ads_mark_sale(%L)::text$$, :'v2'));
select pg_temp.ok((select count(*) from ads_sale_marks) = 1, 'M2. marcar dos veces no duplica');

select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as r1 \gset
select pg_temp.ok((:'r1'::jsonb->'other'->>'count')::int = 1 and (:'r1'::jsonb->'other'->>'revenue_cop')::bigint = 230000, 'M3. «otros»: 1 venta por $230.000');
select pg_temp.ok((:'r1'::jsonb->'attributable'->>'count')::int - (:'base'::jsonb->'attributable'->>'count')::int = 2
  and (:'r1'::jsonb->'attributable'->>'revenue_cop')::bigint - (:'base'::jsonb->'attributable'->>'revenue_cop')::bigint = 410000, 'M4. la marcada ya no cuenta como atribuible (quedan 2 por $410.000)');
select pg_temp.ok((:'r1'::jsonb->'unattributed'->>'no_lead')::int - (:'base'::jsonb->'unattributed'->>'no_lead')::int = 1, 'M5. ni como «sin cliente de Superchat» (queda 1)');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(:'r1'::jsonb->'unattributed_sales') x where x->>'id' = :'v2')
  and exists (select 1 from jsonb_array_elements(:'r1'::jsonb->'unattributed_sales') x where x->>'id' = :'v3'), 'M6. sale de «Ver cuáles ventas son» y la otra sigue ahí');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r1'::jsonb->'other_sales') x where x->>'id' = :'v2' and x->>'reason' = 'other' and (x->>'net_cop')::bigint = 230000), 'M7. aparece en la lista de «otros» (para poder deshacerla)');
select pg_temp.ok((:'r1'::jsonb->'attributed'->>'count')::int = (:'r0'::jsonb->'attributed'->>'count')::int, 'M8. las ventas con anuncio no cambian');
select pg_temp.ok((:'r1'::jsonb->'sales'->>'count')::int = (:'r0'::jsonb->'sales'->>'count')::int, 'M9. el total de ventas no cambia (la venta sigue contada)');

-- ---------- Resumen y lista ----------
select pg_temp.q(:'adm', format($$select ads_summary(%L, %L)::text$$, :'hoy', :'hoy')) as s1 \gset
select pg_temp.ok(pg_temp.n_origin(:'s1'::jsonb, 'other') - pg_temp.n_origin(:'sbase'::jsonb, 'other') = 1
  and pg_temp.n_origin(:'s1'::jsonb, 'other', 'revenue_cop') - pg_temp.n_origin(:'sbase'::jsonb, 'other', 'revenue_cop') = 230000, 'S1. en el resumen el origen «otros» suma 1 venta por $230.000');
select pg_temp.ok(pg_temp.n_origin(:'s1'::jsonb, 'whatsapp') - pg_temp.n_origin(:'sbase'::jsonb, 'whatsapp') = 0
  and pg_temp.n_origin(:'s1'::jsonb, 'call') - pg_temp.n_origin(:'sbase'::jsonb, 'call') = 1, 'S2. la marcada sale de «WhatsApp sin anuncio» (queda la de llamada)');
select pg_temp.ok((:'s1'::jsonb->'sales'->>'count')::int - (:'sbase'::jsonb->'sales'->>'count')::int = 4, 'S3. el resumen sigue contando las 4 ventas (la cancelada no)');
select pg_temp.q(:'adm', format($$select ads_sales(%L, %L)::text$$, :'hoy', :'hoy')) as l1 \gset
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'l1'::jsonb->'rows') x where x->>'id' = :'v2' and (x->>'other')::boolean and x->'code' = 'null'::jsonb), 'S4. en la lista de ventas, la marcada dice «otros» y no tiene anuncio');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(:'l1'::jsonb->'rows') x where x->>'id' in (:'v1', :'v3') and (x->>'other')::boolean), 'S5. las demás no dicen «otros»');
select pg_temp.ok((select x->>'code' from jsonb_array_elements(:'l1'::jsonb->'rows') x where x->>'id' = :'v1') = 'PC-AD131', 'S6. la venta con anuncio conserva su código');

-- ---------- Lo que NO se puede marcar ----------
select pg_temp.ok(pg_temp.err(:'adm', format($$select ads_mark_sale(%L)$$, :'v1')) = 'already_attributed', 'R1. una venta que ya tiene anuncio de origen no se marca (se perdería la atribución)');
select pg_temp.ok(pg_temp.err(:'adm', format($$select ads_mark_sale(%L)$$, :'v4')) = 'invalid_data', 'R2. una venta de la web no se marca (ya es «web»)');
select pg_temp.ok(pg_temp.err(:'adm', format($$select ads_mark_sale(%L)$$, :'v5')) = 'not_found', 'R3. una venta cancelada no se marca');
select pg_temp.ok(pg_temp.err(:'adm', $$select ads_mark_sale('ad8b0000-0000-0000-0000-0000000000ff')$$) = 'not_found', 'R4. una venta que no existe tampoco');
select pg_temp.ok((select count(*) from ads_sale_marks) = 1, 'R5. ninguna de esas quedó marcada');

-- ---------- La marca manda aunque después aparezca un cliente con código ----------
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at, origin, ad_code) values
  ('ct_MK0002', 'cv_MK0002', 'mc_MK', '3003337702', now() - interval '5 hours', 'PC-AD112', 'PC-AD112');
select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as r2 \gset
select pg_temp.ok((:'r2'::jsonb->'attributed'->>'count')::int = (:'r1'::jsonb->'attributed'->>'count')::int
  and (:'r2'::jsonb->'other'->>'count')::int = 1, 'P1. si el cliente de una venta marcada recibe código después, la marca manda: no se atribuye');
select pg_temp.q(:'adm', format($$select ads_sales(%L, %L)::text$$, :'hoy', :'hoy')) as l2 \gset
select pg_temp.ok((select x->>'code' from jsonb_array_elements(:'l2'::jsonb->'rows') x where x->>'id' = :'v2') is null, 'P2. y en la lista tampoco muestra el anuncio');
select pg_temp.q(:'adm', format($$select ads_summary(%L, %L)::text$$, :'hoy', :'hoy')) as s2 \gset
select pg_temp.ok((:'s2'::jsonb->'from_ads'->>'count')::int = (:'s1'::jsonb->'from_ads'->>'count')::int, 'P3. el resumen tampoco la cuenta como venta de anuncio');

-- ---------- Deshacer ----------
select pg_temp.q(:'adm', format($$select ads_unmark_sale(%L)::text$$, :'v2'));
select pg_temp.ok((select count(*) from ads_sale_marks) = 0, 'U1. deshacer quita la marca');
select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as r3 \gset
select pg_temp.ok((:'r3'::jsonb->'other'->>'count')::int = 0
  and (:'r3'::jsonb->'attributed'->>'count')::int = (:'r1'::jsonb->'attributed'->>'count')::int + 1, 'U2. la venta vuelve a contarse y, como su cliente ya tiene código, queda atribuida a PC-AD112');
select pg_temp.q(:'adm', format($$select ads_unmark_sale(%L)::text$$, :'v2'));
select pg_temp.ok(true, 'U3. deshacer una venta sin marca no falla');

-- ---------- Permisos ----------
select pg_temp.ok(pg_temp.err(:'asesor', format($$select ads_mark_sale(%L)$$, :'v3')) is not null, 'X1. una asesora no puede marcar');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select ads_unmark_sale(%L)$$, :'v3')) is not null, 'X2. ni deshacer');
select pg_temp.ok(not has_function_privilege('anon', 'public.ads_mark_sale(uuid)', 'execute') and not has_function_privilege('anon', 'public.ads_unmark_sale(uuid)', 'execute'), 'X3. el rol anónimo no ejecuta ninguna');
select pg_temp.ok(not has_table_privilege('authenticated', 'public.ads_sale_marks', 'insert') and not has_table_privilege('authenticated', 'public.ads_sale_marks', 'update')
  and not has_table_privilege('authenticated', 'public.ads_sale_marks', 'delete') and not has_table_privilege('anon', 'public.ads_sale_marks', 'select'), 'X4. nadie escribe la tabla directo y el rol anónimo no la lee');
select pg_temp.err(:'asesor', $$insert into ads_sale_marks (booking_id) values ('ad8b0000-0000-0000-0000-000000000003')$$) is not null as directo \gset
select pg_temp.ok(:'directo', 'X5. una asesora no puede insertar directo');
select pg_temp.q(:'adm', format($$select ads_mark_sale(%L)::text$$, :'v3'));
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*)::text from ads_sale_marks$$)::int = 0 and pg_temp.q(:'adm', $$select count(*)::text from ads_sale_marks$$)::int = 1, 'X6. el administrador ve las marcas y una asesora no ve ninguna');

-- Si se borra la reserva (hoy solo se anulan, pero por si acaso), la marca se va con ella: la clave foránea es en cascada.
select pg_temp.ok((select confdeltype from pg_constraint where conrelid = 'public.ads_sale_marks'::regclass and contype = 'f' and confrelid = 'public.bookings'::regclass) = 'c', 'X7. si se borra la reserva, su marca se borra también (clave foránea en cascada)');
