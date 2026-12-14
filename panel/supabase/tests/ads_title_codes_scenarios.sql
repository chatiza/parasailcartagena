-- «Anuncios» · código por título (ads_title_codes, superchat_leads.code_inferred, ad_attribution_range.leads.inferred) contra Postgres real.
-- Ejecutar con supabase/tests/run.sh.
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
-- Que una sentencia falle con ese texto (también para el dueño de la base).
create or replace function pg_temp.fails(sql text, expect text) returns boolean language plpgsql as
$$ begin execute sql; return false; exception when others then return sqlerrm like '%' || expect || '%'; end $$;

\set adm 'ad7a0000-0000-0000-0000-000000000001'
\set asesor 'ad7a0000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'tc-admin@x.co'), (:'asesor', 'tc-asesor@x.co');
insert into staff (user_id, role, full_name, provider_id) values (:'adm', 'admin', 'Admin TC', null), (:'asesor', 'advisor', 'Asesora TC', null);

select public.bogota_date(now()) as hoy \gset
select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as base \gset

-- Cuatro clientes de hoy: dos con código deducido del título, uno con código anotado por el equipo y uno con título pero sin código (título repetido).
insert into superchat_leads (contact_id, conversation_id, channel_id, phone10, arrived_at, origin, ad_code, ad_title, code_inferred) values
  ('ct_TC0001', 'cv_TC0001', 'mc_TC', '3002227701', now() - interval '3 hours', 'PC-AD132', 'PC-AD132', '🌄 Velero amanecer · Cartagena $150.000', true),
  ('ct_TC0002', 'cv_TC0002', 'mc_TC', '3002227702', now() - interval '3 hours', 'PC-AD112', 'PC-AD112', '🌅 Al mar a caballo · Cartagena $130.000', true),
  ('ct_TC0003', 'cv_TC0003', 'mc_TC', '3002227703', now() - interval '3 hours', 'PC-AD131', 'PC-AD131', '⛵ Velero 3 horas · Cartagena $150.000', false),
  ('ct_TC0004', 'cv_TC0004', 'mc_TC', '3002227704', now() - interval '3 hours', 'Otro', null, '🦺 Paddle nocturno Cartagena · $210.000', false);

select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as r \gset

select pg_temp.ok((:'base'::jsonb->'leads'->>'inferred') is not null, 'T1. el resultado trae leads.inferred (también sin clientes deducidos)');
select pg_temp.ok((:'r'::jsonb->'leads'->>'inferred')::int - (:'base'::jsonb->'leads'->>'inferred')::int = 2, 'T2. 2 clientes con el código deducido por el título');
select pg_temp.ok((:'r'::jsonb->'leads'->>'with_code')::int - (:'base'::jsonb->'leads'->>'with_code')::int = 3, 'T3. 3 clientes con código (los 2 deducidos y el que anotó el equipo)');
select pg_temp.ok((:'r'::jsonb->'leads'->>'untagged')::int - (:'base'::jsonb->'leads'->>'untagged')::int = 1, 'T4. solo 1 con título y sin código (el repetido): los deducidos ya no cuentan como «sin código»');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r'::jsonb->'by_code') x where x->>'code' = 'PC-AD132' and (x->>'leads')::int >= 1), 'T5. el anuncio PC-AD132 cuenta al cliente deducido');

-- Una venta con el celular de un cliente deducido se atribuye a su anuncio.
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('ad7b0000-0000-0000-0000-000000000001', 'cabalgata', current_date + 9, 'afternoon', 'h1', 2, 0, 260000, 52000, 'Cliente TC', 'tc@x.co', '+573002227702', 'Hotel Sol', 'pending_payment');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-TC-1', sale_channel = 'whatsapp' where id = 'ad7b0000-0000-0000-0000-000000000001';
select pg_temp.q(:'adm', format($$select ad_attribution_range(%L, %L)::text$$, :'hoy', :'hoy')) as r2 \gset
select pg_temp.ok((:'r2'::jsonb->'attributed'->>'count')::int - (:'base'::jsonb->'attributed'->>'count')::int = 1, 'T6. la venta del cliente deducido se atribuye a su anuncio');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'r2'::jsonb->'by_code') x where x->>'code' = 'PC-AD112' and (x->>'sales')::int >= 1), 'T7. …y queda en PC-AD112');

-- ad_attribution(mes) delega en la de periodo: también trae la clave.
select pg_temp.q(:'adm', $$select ad_attribution(null)::text$$) as m \gset
select pg_temp.ok((:'m'::jsonb->'leads'->>'inferred')::int >= 2, 'T8. ad_attribution(mes) también trae leads.inferred');

-- ---------- La tabla título → código ----------
insert into ads_title_codes (title_key, title, code) values
  ('velero amanecer san andres 150 000', '🌄 Velero amanecer · Cartagena $150.000', 'PC-AD132'),
  ('paddle nocturno san andres 210 000', '🦺 Paddle nocturno Cartagena · $210.000', null);
select pg_temp.ok((select count(*) from ads_title_codes) = 2, 'C1. se guardan títulos con código y títulos repetidos (código nulo)');
select pg_temp.ok(pg_temp.fails($$insert into ads_title_codes (title_key, title, code) values ('cualquier titulo largo', 'x', 'PC-TR01')$$, 'check'), 'C2. solo códigos de anuncios de venta (PC-AD###)');
select pg_temp.ok(pg_temp.fails($$insert into ads_title_codes (title_key, title, code) values ('corto', 'x', 'PC-AD111')$$, 'check'), 'C3. una llave demasiado corta se rechaza');
select pg_temp.ok(pg_temp.fails($$insert into ads_title_codes (title_key, title, code) values ('velero amanecer san andres 150 000', 'otra vez', 'PC-AD131')$$, 'duplicate key'), 'C4. una llave no se repite (se actualiza)');
select pg_temp.ok(pg_temp.q(:'adm', $$select count(*)::text from ads_title_codes$$)::int = 2, 'C5. el administrador la lee');
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*)::text from ads_title_codes$$)::int = 0, 'C6. una asesora no ve nada');
select pg_temp.ok(not has_table_privilege('anon', 'public.ads_title_codes', 'select')
  and not has_table_privilege('authenticated', 'public.ads_title_codes', 'insert')
  and not has_table_privilege('authenticated', 'public.ads_title_codes', 'update')
  and not has_table_privilege('authenticated', 'public.ads_title_codes', 'delete'), 'C7. desde el panel nadie escribe y el rol anónimo no lee');
select pg_temp.ok(pg_temp.err(:'asesor', $$insert into ads_title_codes (title_key, title, code) values ('titulo desde el panel', 'x', 'PC-AD111')$$) is not null, 'C8. una asesora no puede escribir');
select pg_temp.ok(not exists (select 1 from pg_roles where rolname = 'service_role')
  or (has_table_privilege('service_role', 'public.ads_title_codes', 'insert') and has_table_privilege('service_role', 'public.ads_title_codes', 'update') and not has_table_privilege('service_role', 'public.ads_title_codes', 'delete')), 'C9. el servidor escribe (agrega y actualiza) pero no borra');

-- ---------- Permisos de la función ----------
select pg_temp.ok(pg_temp.err(:'asesor', format($$select ad_attribution_range(%L, %L)$$, :'hoy', :'hoy')) is not null, 'P1. una asesora no ve la atribución');
select pg_temp.ok(not has_function_privilege('anon', 'public.ad_attribution_range(date, date)', 'execute'), 'P2. el rol anónimo no la ejecuta');

-- ---------- La columna ----------
select pg_temp.ok((select column_default from information_schema.columns where table_name = 'superchat_leads' and column_name = 'code_inferred') = 'false', 'K1. code_inferred vale false por defecto');
select pg_temp.ok((select is_nullable from information_schema.columns where table_name = 'superchat_leads' and column_name = 'code_inferred') = 'NO', 'K2. nunca es nulo');
