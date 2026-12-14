-- Pruebas de los destinatarios de los avisos de venta por WhatsApp contra Postgres real. Ejecutar con supabase/tests/run.sh
-- (después de las migraciones). Autónomo: crea sus propias cuentas. Falla (ON_ERROR_STOP) en la primera aserción rota.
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

-- Como anon: mensaje de error.
create or replace function pg_temp.err_anon(sql text) returns text language plpgsql as
$$
declare m text;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'anon', true);
  set local role anon;
  begin execute sql; exception when others then m := sqlerrm; end;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  return m;
end $$;

-- Como service_role (la API del servidor al enviar): primer valor.
create or replace function pg_temp.sv(sql text) returns text language plpgsql as
$$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  set local role service_role;
  execute sql into v;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  return v;
end $$;

-- ---------- Datos base ----------
\set adm '00000000-0000-0000-0000-0000000000a1'
\set asesor '00000000-0000-0000-0000-0000000000a2'
\set recep '00000000-0000-0000-0000-0000000000a3'

insert into auth.users (id, email) values (:'adm', 'sr-admin@x.co'), (:'asesor', 'sr-asesor@x.co'), (:'recep', 'sr-recepcion@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin Avisos'), (:'asesor', 'advisor', 'Asesor Avisos'), (:'recep', 'availability', 'Disponibilidad Avisos');

-- ---------- Estado inicial: una sola fila de ajustes, sin administrar, y nadie en la lista ----------
select pg_temp.ok((select count(*) from whatsapp_report_settings) = 1 and (select managed from whatsapp_report_settings) = false, 'A1. al desplegar, los avisos siguen yendo a ADVISOR_WHATSAPP (managed = false)');
select pg_temp.ok((select count(*) from whatsapp_recipients) = 0, 'A2. la lista empieza vacía');

-- ---------- El administrador agrega ----------
select pg_temp.q(:'adm', $$insert into whatsapp_recipients (name, phone, created_by) values ('Jaider', '+573001112233', '00000000-0000-0000-0000-0000000000a1') returning id::text$$) as rid \gset
select pg_temp.ok((select notify_paid and notify_pending and active from whatsapp_recipients where id = :'rid'), 'B1. por defecto un número recibe los dos avisos y queda activo');
select pg_temp.ok((select count(*) from audit_log where table_name = 'whatsapp_recipients' and action = 'insert' and record_id = :'rid' and actor_role = 'admin') = 1, 'B2. agregar un número queda en Auditoría con quién lo hizo');

-- ---------- Validaciones de la base ----------
select pg_temp.ok(pg_temp.err(:'adm', $$insert into whatsapp_recipients (name, phone) values ('Sin más', '3001112233')$$) like '%whatsapp_recipients_phone_check%', 'C1. el número debe venir en formato internacional con «+»');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into whatsapp_recipients (name, phone) values ('Cero', '+0573001112233')$$) like '%whatsapp_recipients_phone_check%', 'C2. el indicativo no puede empezar en 0');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into whatsapp_recipients (name, phone) values ('Corto', '+5712345')$$) like '%whatsapp_recipients_phone_check%', 'C3. menos de 8 dígitos se rechaza');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into whatsapp_recipients (name, phone) values ('Largo', '+5730011122334455')$$) like '%whatsapp_recipients_phone_check%', 'C4. más de 15 dígitos se rechaza');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into whatsapp_recipients (name, phone) values ('X', '+573009998877')$$) like '%whatsapp_recipients_name_check%', 'C5. el nombre necesita al menos 2 letras');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into whatsapp_recipients (name, phone) values ('Repetido', '+573001112233')$$) like '%whatsapp_recipients_phone_key%', 'C6. el mismo número no se agrega dos veces');

-- ---------- Pausar, cambiar qué avisos recibe ----------
select pg_temp.q(:'adm', format($$update whatsapp_recipients set active = false, notify_pending = false where id = %L returning id::text$$, :'rid'));
select pg_temp.ok((select not active and notify_paid and not notify_pending from whatsapp_recipients where id = :'rid'), 'D1. se pausa y se desactiva «pago pendiente» sin tocar «venta pagada»');
select pg_temp.ok((select count(*) from audit_log where table_name = 'whatsapp_recipients' and action = 'update' and record_id = :'rid') = 1, 'D2. el cambio queda en Auditoría');

-- ---------- Nadie más puede leer ni escribir ----------
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*)::text from whatsapp_recipients$$) = '0', 'E1. el asesor no ve la lista (RLS)');
select pg_temp.ok(pg_temp.q(:'recep', $$select count(*)::text from whatsapp_recipients$$) = '0', 'E2. control de disponibilidad no ve la lista (RLS)');
select pg_temp.ok(pg_temp.err(:'asesor', $$insert into whatsapp_recipients (name, phone) values ('Intruso', '+573005556677')$$) like '%row-level security%', 'E3. el asesor no agrega números');
select pg_temp.err(:'asesor', format($$update whatsapp_recipients set active = true where id = %L$$, :'rid'));
select pg_temp.ok((select not active from whatsapp_recipients where id = :'rid'), 'E4. el asesor no cambia nada (RLS: 0 filas)');
select pg_temp.err(:'asesor', format($$delete from whatsapp_recipients where id = %L$$, :'rid'));
select pg_temp.ok((select count(*) from whatsapp_recipients where id = :'rid') = 1, 'E5. el asesor no borra números (RLS: 0 filas)');
select pg_temp.ok(pg_temp.err_anon($$select * from whatsapp_recipients$$) like '%permission denied%', 'E6. sin sesión no se ve nada');
select pg_temp.ok(pg_temp.err(:'asesor', $$update whatsapp_report_settings set managed = true$$) is null and (select not managed from whatsapp_report_settings), 'E7. el asesor no activa la administración (RLS: 0 filas)');

-- ---------- Ajustes: una sola fila ----------
select pg_temp.ok(pg_temp.err(:'adm', $$insert into whatsapp_report_settings (singleton, managed) values (false, true)$$) is not null, 'F1. solo el servidor/propietario crea ajustes; el administrador no inserta filas nuevas');
select pg_temp.ok(pg_temp.err(:'adm', $$update whatsapp_report_settings set singleton = false$$) like '%singleton%', 'F2. la fila de ajustes no se puede convertir en otra');
select pg_temp.q(:'adm', $$update whatsapp_report_settings set managed = true, updated_by = '00000000-0000-0000-0000-0000000000a1' returning managed::text$$);
select pg_temp.ok((select managed from whatsapp_report_settings), 'F3. el administrador pasa la lista al panel (managed = true)');
select pg_temp.ok((select count(*) from audit_log where table_name = 'whatsapp_report_settings' and action = 'update' and actor_role = 'admin') = 1, 'F4. pasar la lista al panel queda en Auditoría');

-- ---------- El servidor lee la lista para enviar ----------
select pg_temp.ok(pg_temp.sv($$select count(*)::text from whatsapp_recipients$$) = '1', 'G1. el servidor (service_role) lee los números al enviar');
select pg_temp.ok(pg_temp.sv($$select managed::text from whatsapp_report_settings$$) = 'true', 'G2. el servidor lee si la lista está administrada en el panel');

-- ---------- Borrar ----------
select pg_temp.q(:'adm', format($$delete from whatsapp_recipients where id = %L returning id::text$$, :'rid'));
select pg_temp.ok((select count(*) from whatsapp_recipients) = 0, 'H1. el administrador quita el número');
select pg_temp.ok((select count(*) from audit_log where table_name = 'whatsapp_recipients' and action = 'delete' and record_id = :'rid') = 1, 'H2. quitar un número queda en Auditoría');

-- ---------- Idempotencia: la migración se puede aplicar otra vez sin perder ni duplicar nada ----------
select pg_temp.q(:'adm', $$insert into whatsapp_recipients (name, phone) values ('Se queda', '+573104445566') returning id::text$$);
\i migrations/20261118000000_whatsapp_sales_recipients.sql
select pg_temp.ok((select count(*) from whatsapp_recipients) = 1 and (select count(*) from whatsapp_report_settings) = 1 and (select managed from whatsapp_report_settings), 'I1. volver a aplicar la migración no borra la lista ni reinicia «managed»');
