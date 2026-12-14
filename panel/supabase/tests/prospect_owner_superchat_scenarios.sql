-- Pruebas: el dueño del potencial = quien tiene asignada la conversación en Superchat (por correo), solo cuando cambia en Superchat,
-- sin quitar dueños ni tocar potenciales cerrados; qué potenciales revisar; permisos. Contra Postgres real (supabase/tests/run.sh).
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
\set laura 'ab000000-0000-0000-0000-000000000002'
\set pedro 'ab000000-0000-0000-0000-000000000003'
\set ines 'ab000000-0000-0000-0000-000000000004'
insert into auth.users (id, email) values (:'adm', 'jefe@parasail.co'), (:'laura', 'Laura@Parasail.co'), (:'pedro', 'pedro@parasail.co'), (:'ines', 'ines@parasail.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin'), (:'laura', 'advisor', 'Laura Asesora'), (:'pedro', 'advisor', 'Pedro Asesor');
insert into staff (user_id, role, full_name, active) values (:'ines', 'advisor', 'Inés (ya no está)', false);

select (upsert_superchat_prospect('ct_ana1', 'Ana Ruiz', '+573005000001', '', 'Cabalgata', current_date + 9, 2, null, null, null, null)->>'id') as p1 \gset
select (upsert_superchat_prospect('ct_luis2', 'Luis Paz', '+573005000002', '', 'Velero', current_date + 12, 2, null, null, null, null)->>'id') as p2 \gset
select (upsert_superchat_prospect('ct_eva3', 'Eva Mar', '+573005000003', '', 'Paddle', current_date + 5, 3, null, null, null, null)->>'id') as p3 \gset
create or replace function pg_temp.own(c text, e text, ok boolean default true) returns text language sql as $$ select prospect_owner_from_superchat(c, e, ok)->>'action' $$;
create or replace function pg_temp.owner(pid text) returns uuid language sql as $$ select owner_id from prospects where id = pid::uuid $$;

-- ---------- Asignado en Superchat → dueño ----------
select pg_temp.own('ct_ana1', ' LAURA@parasail.co ') as a1 \gset
select pg_temp.ok(:'a1' = 'assigned' and pg_temp.owner(:'p1') = :'laura'
  and (select sc_assignee = 'laura@parasail.co' and owner_at is not null and sc_owner_checked_at is not null from prospects where id = :'p1'),
  'O1. el asignado en Superchat queda como dueño (el correo sin importar mayúsculas)');
select pg_temp.ok(exists (select 1 from audit_log where table_name = 'prospects' and record_id = :'p1' and new_values ? 'owner_id'), 'O2. el cambio de dueño queda en Auditoría');
select pg_temp.own('ct_ana1', 'laura@parasail.co') as a2 \gset
select pg_temp.ok(:'a2' = 'unchanged', 'O3. mientras no cambie en Superchat, nada');
-- El administrador lo reasigna en el panel: se respeta mientras Superchat siga igual.
select pg_temp.q(:'adm', format('select assign_prospect(%L, %L)::text', :'p1', :'pedro')) as _ \gset
select pg_temp.own('ct_ana1', 'laura@parasail.co') as a3 \gset
select pg_temp.ok(:'a3' = 'unchanged' and pg_temp.owner(:'p1') = :'pedro', 'O4. lo reasignado en el panel se respeta');
select pg_temp.own('ct_ana1', 'jefe@parasail.co') as a4 \gset
select pg_temp.ok(:'a4' = 'assigned' and pg_temp.owner(:'p1') = :'adm', 'O5. si en Superchat lo asignan a otra persona, cambia');
select pg_temp.own('ct_ana1', null) as a5 \gset
select pg_temp.ok(:'a5' = 'unassigned' and pg_temp.owner(:'p1') = :'adm'
  and (select sc_assignee from prospects where id = :'p1') is null, 'O6. sin asignar en Superchat: no se le quita el dueño');
select pg_temp.own('ct_luis2', 'externo@otra.co') as a6 \gset
select pg_temp.ok(:'a6' = 'no_staff' and pg_temp.owner(:'p2') is null, 'O7. un correo que no es del equipo: nada');
select pg_temp.own('ct_luis2', 'ines@parasail.co') as a7 \gset
select pg_temp.ok(:'a7' = 'no_staff' and pg_temp.owner(:'p2') is null, 'O8. ni alguien inactivo');
select pg_temp.own('ct_luis2', 'pedro@parasail.co', false) as a8 \gset
select pg_temp.ok(:'a8' = 'unknown' and pg_temp.owner(:'p2') is null
  and (select sc_assignee from prospects where id = :'p2') = 'ines@parasail.co', 'O9. si no se pudo leer Superchat: solo queda revisado');
update prospects set status = 'lost' where id = :'p3';
select pg_temp.own('ct_eva3', 'pedro@parasail.co') as a9 \gset
select pg_temp.ok(:'a9' = 'closed' and pg_temp.owner(:'p3') is null, 'O10. un potencial cerrado no cambia de dueño');
select pg_temp.own('ct_nadie', 'pedro@parasail.co') as a10 \gset
select pg_temp.ok(:'a10' = 'ignored', 'O11. un contacto que no es potencial: nada');

-- ---------- Cuáles revisar ----------
update prospects set sc_owner_checked_at = null where id = :'p2';
select pg_temp.ok((select array_agg(contact_id) from prospects_owner_due(20)) = array['ct_luis2'], 'D1. los abiertos sin revisar hace 4 minutos (los cerrados no)');
update prospects set sc_owner_checked_at = now() - interval '10 minutes' where id = :'p1';
select pg_temp.ok((select array_agg(contact_id) from prospects_owner_due(20)) = array['ct_luis2', 'ct_ana1'], 'D2. primero los que nunca se revisaron');
select pg_temp.ok((select count(*) from prospects_owner_due(1)) = 1, 'D3. con tope');

-- ---------- Permisos ----------
select pg_temp.ok(pg_temp.err(:'adm', $$select prospect_owner_from_superchat('ct_ana1', 'laura@parasail.co')$$) like 'permission denied%', 'P1. solo el servidor lo aplica');
select pg_temp.ok(pg_temp.err(:'adm', 'select * from prospects_owner_due(5)') like 'permission denied%', 'P2. y solo el servidor ve la lista');
