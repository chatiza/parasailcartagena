-- Pruebas de ELIMINAR VALORES NETOS SIN USO (Proveedores → Valor a pagar) contra Postgres real.
-- Ejecutar con supabase/tests/run.sh (después de las migraciones). Autónomo: crea sus propias cuentas y reservas.
-- Falla (ON_ERROR_STOP) en la primera aserción rota.
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
$$ begin if cond is not true then raise exception 'FALLÓ: %', msg; end if; raise notice 'ok  %', msg; end $$;

-- Como usuario autenticado: mensaje de error (o null si no falló).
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

-- Como usuario autenticado: primer valor como texto (falla si la consulta falla).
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

\set adm 'ce000000-0000-0000-0000-000000000001'
\set asesor 'ce000000-0000-0000-0000-000000000002'
\set prov 'ce000001-0000-0000-0000-000000000001'
insert into auth.users (id, email) values (:'adm', 'dr-admin@x.co'), (:'asesor', 'dr-asesor@x.co');
insert into providers (id, name) values (:'prov', 'Discovery DR');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin DR'), (:'asesor', 'advisor', 'Asesor DR');
-- Parasail: 200.000 desde hace 30 días (cerrada ayer), 170.000 desde hoy (vigente) y 100.000 desactivada sin uso.
insert into commission_rules (id, provider_id, experience_id, kind, amount_cop, valid_from, valid_to) values
  ('ce000002-0000-0000-0000-000000000001', :'prov', 'parasail', 'fixed_per_pax', 200000, current_date - 30, current_date - 1),
  ('ce000002-0000-0000-0000-000000000002', :'prov', 'parasail', 'fixed_per_pax', 170000, current_date, null);
insert into commission_rules (id, provider_id, experience_id, kind, amount_cop, valid_from, active) values
  ('ce000002-0000-0000-0000-000000000003', :'prov', 'parasail', 'fixed_per_pax', 100000, current_date - 10, false);
\set viejo 'ce000002-0000-0000-0000-000000000001'
\set vigente 'ce000002-0000-0000-0000-000000000002'
\set sinuso 'ce000002-0000-0000-0000-000000000003'
-- Una reserva de parasail de hace 5 días: su pago se calcula con la regla vieja (200.000).
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status, provider_id)
values ('ce000003-0000-0000-0000-000000000001', 'parasail', current_date - 5, 'manual', 'manual', 1, 0, 230000, 230000, 'Ana DR', 'a@x.co', '+573001', '', 'pending_payment', :'prov');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-DR-1' where id = 'ce000003-0000-0000-0000-000000000001';
select pg_temp.ok((select commission_rule->>'rule_id' from bookings where id = 'ce000003-0000-0000-0000-000000000001') = :'viejo', 'D0. fixture: la reserva usó la regla vieja');

select pg_temp.ok(pg_temp.err(:'asesor', format($$select admin_delete_commission_rule(%L, 'no sirve')$$, :'sinuso')) like '%forbidden%', 'D1. el asesor no elimina valores');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_delete_commission_rule(%L, '')$$, :'sinuso')) like '%reason_required%', 'D2. hace falta un motivo');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_delete_commission_rule(%L, 'probando')$$, :'vigente')) like '%rule_is_current%', 'D3. el valor vigente no se elimina');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_delete_commission_rule(%L, 'probando')$$, :'viejo')) like '%rule_in_use%', 'D4. el valor que usó una reserva no se elimina');
select pg_temp.q(:'adm', format($$select admin_delete_commission_rule(%L, 'Se creó por error')::text$$, :'sinuso'));
select pg_temp.ok((select count(*) from commission_rules where id = :'sinuso') = 0, 'D5. el valor desactivado y sin uso se elimina');
select pg_temp.ok((select count(*) from audit_log where table_name = 'commission_rules' and action = 'delete' and record_id = :'sinuso' and reason like '%Se creó por error%') = 1, 'D6. queda en la auditoría con su motivo');
select pg_temp.ok((select count(*) from commission_rules where id in (:'viejo', :'vigente')) = 2, 'D7. los demás valores siguen');
