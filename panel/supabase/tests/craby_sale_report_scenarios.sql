-- Pruebas de Copiloto TE MANDA EL REPORTE DE CADA VENTA: una sola vez por venta, a quién (quien vendió y los administradores, con sus canales),
-- prender y apagar. Contra Postgres real (supabase/tests/run.sh). Autónomo.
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

-- Un error del servidor (llamada directa, sin sesión: así llama el servidor con su llave).
create or replace function pg_temp.serr(sql text) returns text language plpgsql as
$$ declare m text; begin begin execute sql; exception when others then m := sqlerrm; end; return m; end $$;

\set adm 'b5000000-0000-0000-0000-000000000001'
\set adm2 'b5000000-0000-0000-0000-000000000005'
\set laura 'b5000000-0000-0000-0000-000000000002'
\set pedro 'b5000000-0000-0000-0000-000000000003'
\set ines 'b5000000-0000-0000-0000-000000000004'
insert into auth.users (id, email) values (:'adm', 'sr-jefe@x.co'), (:'adm2', 'sr-jefa2@x.co'), (:'laura', 'sr-laura@x.co'), (:'pedro', 'sr-pedro@x.co'), (:'ines', 'sr-ines@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Jaider Jefe'), (:'adm2', 'admin', 'Ana Admin'), (:'laura', 'advisor', 'Laura Asesora'), (:'pedro', 'advisor', 'Pedro Asesor');
insert into staff (user_id, role, full_name, active) values (:'ines', 'advisor', 'Inés (ya no está)', false);
update telegram_settings set enabled = true;
insert into telegram_links (user_id, tg_user_id, chat_id, tg_name) values (:'adm', 101, 9101, 'Jefe'), (:'laura', 102, 9102, 'Laura'), (:'pedro', 103, 9103, 'Pedro'), (:'ines', 104, 9104, 'Inés');
insert into craby_wa_links (user_id, wa_id, last_seen_at) values (:'laura', '573001000002', now() - interval '1 hour'), (:'adm2', '573001000005', now() - interval '2 days');
update craby_wa_settings set enabled = true;

-- ---------- Una sola vez por venta ----------
select pg_temp.ok(craby_sale_report_claim('b5000000-0000-0000-0000-0000000000aa') and not craby_sale_report_claim('b5000000-0000-0000-0000-0000000000aa')
  and craby_sale_report_claim('b5000000-0000-0000-0000-0000000000bb'), 'R1. el reporte de cada venta se aparta una sola vez');
select pg_temp.ok(pg_temp.err(:'laura', $$select craby_sale_report_claim('b5000000-0000-0000-0000-0000000000cc')$$) like 'permission denied%', 'R2. (solo el servidor)');

-- ---------- A quién ----------
select pg_temp.ok((select array_agg(name order by name) from craby_sale_report_recipients(:'laura')) = array['Ana Admin', 'Jaider Jefe', 'Laura Asesora'],
  'D1. venta de Laura: a Laura y a los administradores (no a Pedro)');
select pg_temp.ok((select tg_chat = 9102 and wa_id = '573001000002' and wa_window and email = 'sr-laura@x.co' from craby_sale_report_recipients(:'laura') where name = 'Laura Asesora'),
  'D2. con su Telegram, su WhatsApp (ventana abierta) y su correo');
select pg_temp.ok((select tg_chat is null and wa_id = '573001000005' and not wa_window from craby_sale_report_recipients(:'laura') where name = 'Ana Admin'),
  'D3. una administradora solo con WhatsApp y la ventana cerrada (el servidor no le escribe por WhatsApp)');
select pg_temp.ok((select array_agg(name order by name) from craby_sale_report_recipients(null)) = array['Ana Admin', 'Jaider Jefe'], 'D4. venta web (sin asesor): a los administradores');
select pg_temp.ok((select count(*) from craby_sale_report_recipients(:'ines')) = 2, 'D5. alguien que ya no está en el equipo no lo recibe');
select pg_temp.ok((select count(*) from craby_sale_report_recipients(:'adm')) = 2, 'D6. el administrador que vendió lo recibe una sola vez');

-- ---------- Prender y apagar ----------
select pg_temp.q(:'laura', 'select telegram_set_my_sales(false)::text') as _ \gset
select pg_temp.ok((select tg_chat is null and wa_id is not null from craby_sale_report_recipients(:'laura') where name = 'Laura Asesora'), 'P1. Laura lo apaga en Telegram: sigue por WhatsApp');
select pg_temp.q(:'laura', 'select craby_wa_set_my_sales(false)::text') as _ \gset
select pg_temp.ok(not exists (select 1 from craby_sale_report_recipients(:'laura') where name = 'Laura Asesora'), 'P2. apagado en los dos: ya no le llega');
select pg_temp.ok(pg_temp.q(:'laura', 'select telegram_my_status()::text')::jsonb ->> 'notify_sales' = 'false'
  and pg_temp.q(:'laura', 'select craby_wa_my_status()::text')::jsonb ->> 'notify_sales' = 'false', 'P3. «Mi Telegram» y «Mi WhatsApp» lo muestran');
select pg_temp.ok(pg_temp.err(:'ines', 'select telegram_set_my_sales(true)') = 'forbidden' and pg_temp.err(:'adm2', 'select telegram_set_my_sales(true)') = 'not_linked',
  'P4. solo el equipo activo y con su cuenta vinculada');
update telegram_links set active = false where user_id = :'adm';
select pg_temp.ok(not exists (select 1 from craby_sale_report_recipients(:'laura') where name = 'Jaider Jefe'), 'P5. revocado: no le llega');
update telegram_settings set enabled = false;
update craby_wa_settings set enabled = false;
select pg_temp.ok(not exists (select 1 from craby_sale_report_recipients(:'laura')), 'P6. con Copiloto apagado en los dos canales, a nadie');
select pg_temp.ok(pg_temp.err(:'laura', 'select * from craby_sale_report_recipients(null)') like 'permission denied%', 'P7. saber a quién va es solo del servidor');
