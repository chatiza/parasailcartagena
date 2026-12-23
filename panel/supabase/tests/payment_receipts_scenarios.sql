-- Pruebas del AVISO DE COMPROBANTES (payment_receipts) contra Postgres real. Ejecutar con supabase/tests/run.sh. Autónomo.
\set ON_ERROR_STOP on
\set QUIET on
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
$$ begin if cond is not true then raise exception 'FALLÓ: %', msg; end if; raise notice 'ok  %', msg; end $$;
create or replace function pg_temp.run(uid text, rol text, sql text) returns text language plpgsql as
$$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', uid, true);
  perform set_config('request.jwt.claim.role', rol, true);
  execute format('set local role %I', rol);
  begin execute sql into v; exception when others then v := 'ERR ' || sqlerrm; end;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  return v;
end $$;
\set adm 'fb000000-0000-0000-0000-000000000001'
\set ase 'fb000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'adm@recibos.test'), (:'ase', 'ase@recibos.test');
insert into public.staff (user_id, full_name, role, active) values (:'adm', 'Admin', 'admin', true), (:'ase', 'Asesora', 'advisor', true);

select pg_temp.run('', 'service_role', $q$select receipt_claim('ms_1', 'cv_1', '573001112233', null)::text$q$) as r \gset
select pg_temp.ok((:'r'::jsonb) ? 'id' and (:'r'::jsonb)->'quote' = 'null'::jsonb, 'aparta el mensaje (sin cotización)');
select pg_temp.ok((:'r'::jsonb)->'emails' ? 'adm@recibos.test' and not (:'r'::jsonb)->'emails' ? 'ase@recibos.test', 'correos: solo administradores');
select pg_temp.ok(pg_temp.run('', 'service_role', $q$select receipt_claim('ms_1', 'cv_1', '573001112233', null)::text$q$) is null, 'el mismo mensaje no se avisa dos veces');
select pg_temp.ok(pg_temp.run('', 'service_role', $q$select receipt_claim('ms_2', null, null, 'ch_x', 1)::text$q$) like '%capped%', 'tope por día');
select pg_temp.ok(pg_temp.run(:'adm', 'authenticated', $q$select receipt_claim('ms_3', null, null, null)::text$q$) like 'ERR %', 'nadie con sesión puede apartarlos');
select pg_temp.ok(pg_temp.run(:'adm', 'authenticated', 'select count(*)::text from payment_receipts') = '1', 'el administrador los ve');
select pg_temp.ok(pg_temp.run(:'ase', 'authenticated', 'select count(*)::text from payment_receipts') = '0', 'la asesora no');
select pg_temp.ok(pg_temp.run('', 'anon', 'select count(*)::text from payment_receipts') like 'ERR %', 'el público tampoco');
select (:'r'::jsonb)->>'id' as rid \gset
select pg_temp.ok(pg_temp.run(:'ase', 'authenticated', format('select resolve_payment_receipt(%L, ''verified'')::text', :'rid')) like 'ERR %', 'la asesora no lo resuelve');
select pg_temp.ok(pg_temp.run(:'adm', 'authenticated', format('select resolve_payment_receipt(%L, ''pending'')::text', :'rid')) like 'ERR %', 'estado inválido');
select pg_temp.ok(coalesce(pg_temp.run(:'adm', 'authenticated', format('select resolve_payment_receipt(%L, ''verified'')::text', :'rid')), '') not like 'ERR %', 'el administrador lo verifica');
select pg_temp.ok((select status = 'verified' and resolved_by = :'adm' and resolved_at is not null from payment_receipts where id = :'rid'), 'queda quién y cuándo');
select pg_temp.ok((select count(*) = 0 from payments), 'nada de esto registra un pago');
