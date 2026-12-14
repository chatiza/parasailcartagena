-- «Comunicación → Campañas» (campaign_*) contra Postgres real: la carga de contactos (crear, completar sin borrar, etiquetas, bajas),
-- el resumen para los filtros, la cola de envío (tomar un lote sin repetir, pausa, bajas de último momento, envíos cortados), el cierre
-- de campañas, el uso de la cuota, las ventas después de una campaña y los permisos. Ejecutar con supabase/tests/run.sh.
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

\set adm 'ca000000-0000-0000-0000-000000000001'
\set asesor 'ca000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'cp-admin@x.co'), (:'asesor', 'cp-asesor@x.co');
insert into staff (user_id, role, full_name, provider_id) values (:'adm', 'admin', 'Admin CP', null), (:'asesor', 'advisor', 'Asesora CP', null);

-- ============================================================================================================
-- A. Carga de contactos
-- ============================================================================================================
select pg_temp.q(:'adm', $$insert into campaign_imports (file_name, tags, consent, consent_source) values ('clientes.xlsx', '{feria}', 'unknown', '') returning id$$) as imp1 \gset

select pg_temp.q(:'adm', format($$select campaign_import_rows(%L, %L)::text$$, :'imp1', $j$[
  {"phone": "+573001110001", "name": "Ana Pérez", "city": "Bogotá", "city_key": "bogota", "arrival_date": "2026-12-20", "tags": ["vip"], "consent": "yes"},
  {"phone": "+573001110002", "name": "Luis Gómez", "city": "Medellín", "city_key": "medellin", "client_type": "Familia", "consent": "unknown"},
  {"phone": "+573001110003", "name": "Sin Permiso", "city": "Cali", "city_key": "cali", "consent": "no"},
  {"phone": "+573001110001", "name": "Ana Repetida", "consent": "yes"},
  {"phone": "3001110009", "name": "Mal Formato"}
]$j$)) as r1 \gset
select pg_temp.ok((:'r1'::jsonb ->> 'created')::int = 3 and (:'r1'::jsonb ->> 'updated')::int = 0, 'A1. crea 3 (el repetido cuenta una vez y el número sin + no entra)');
select pg_temp.ok((select count(*) from campaign_contacts) = 3, 'A2. hay 3 contactos');
select pg_temp.ok((select tags from campaign_contacts where phone = '+573001110001') @> '{vip,feria}', 'A3. las etiquetas de la fila y del archivo se suman');
select pg_temp.ok((select consent from campaign_contacts where phone = '+573001110002') = 'unknown', 'A4. sin dato de autorización queda «unknown»');
select pg_temp.ok(exists (select 1 from campaign_optouts where phone = '+573001110003' and source = 'import'), 'A5. «no» en el archivo pasa a «no contactar»');
select pg_temp.ok((select created_count from campaign_imports where id = :'imp1') = 3, 'A6. la carga guarda cuántos creó');

-- Segunda carga: completa sin borrar y actualiza la autorización solo si trae dato.
select pg_temp.q(:'adm', $$insert into campaign_imports (file_name, tags, consent, consent_source) values ('feria-2.csv', '{}', 'yes', 'Formulario feria') returning id$$) as imp2 \gset
select pg_temp.q(:'adm', format($$select campaign_import_rows(%L, %L)::text$$, :'imp2', $j$[
  {"phone": "+573001110002", "name": "", "city": "", "departure_date": "2026-12-28"},
  {"phone": "+573001110004", "name": "Marta Ruiz", "city": "Bogota", "city_key": "bogota", "extra": {"hotel": "Decameron"}}
]$j$)) as r2 \gset
select pg_temp.ok((:'r2'::jsonb ->> 'created')::int = 1 and (:'r2'::jsonb ->> 'updated')::int = 1, 'A7. 1 nuevo y 1 actualizado');
select pg_temp.ok((select name || '|' || city || '|' || departure_date from campaign_contacts where phone = '+573001110002') = 'Luis Gómez|Medellín|2026-12-28', 'A8. un dato vacío no borra lo que había; lo nuevo se completa');
select pg_temp.ok((select consent || '|' || consent_source from campaign_contacts where phone = '+573001110002') = 'yes|Formulario feria', 'A9. la autorización del archivo se aplica con su fuente');
select pg_temp.ok((select extra ->> 'hotel' from campaign_contacts where phone = '+573001110004') = 'Decameron', 'A10. columnas extra se guardan');
select pg_temp.ok(pg_temp.err(:'adm', format($$select campaign_import_rows(%L, '{}')$$, :'imp2')) like '%invalid_data%', 'A11. el lote debe ser una lista');

-- ============================================================================================================
-- B. Resumen para los filtros
-- ============================================================================================================
select pg_temp.q(:'adm', $$select campaign_facets()::text$$) as f \gset
select pg_temp.ok((:'f'::jsonb ->> 'total')::int = 4, 'B1. total de contactos');
select pg_temp.ok((select (x ->> 'n')::int from jsonb_array_elements(:'f'::jsonb -> 'cities') x where x ->> 'key' = 'bogota') = 2, 'B2. ciudades agrupadas sin tildes (Bogotá + Bogota)');
select pg_temp.ok((:'f'::jsonb ->> 'optouts')::int = 1, 'B3. cuenta los «no contactar»');
select pg_temp.ok(:'f'::jsonb -> 'extra' ? 'hotel', 'B4. lista las columnas extra');

-- ============================================================================================================
-- C. Cola de envío
-- ============================================================================================================
select pg_temp.q(:'adm', $$insert into campaigns (name, template_id, template_category, total) values ('Llegadas diciembre', 'tn_abc123', 'marketing', 3) returning id$$) as c1 \gset
select pg_temp.q(:'adm', format($$with x as (insert into campaign_recipients (campaign_id, phone, name, variables, created_at) values
  (%1$L, '+573001110001', 'Ana', '{Ana,20 dic}', now() - interval '3 seconds'), (%1$L, '+573001110002', 'Luis', '{Luis,22 dic}', now() - interval '2 seconds'),
  (%1$L, '+573001110004', 'Marta', '{Marta,24 dic}', now() - interval '1 second') returning 1)
  select count(*) from x$$, :'c1')) as n \gset
select pg_temp.ok(pg_temp.err(:'adm', format($$insert into campaign_recipients (campaign_id, phone) values (%L, '+573001110001')$$, :'c1')) like '%duplicate%', 'C1. un número no se repite en la misma campaña');

-- El servidor (sin usuario) toma 2: salen en orden y con la plantilla.
create temp table lote1 as select * from campaign_claim(2);
select pg_temp.ok((select count(*) from lote1) = 2 and (select bool_and(template_id = 'tn_abc123') from lote1) and (select array_agg(phone order by phone) from lote1) = '{+573001110001,+573001110002}', 'C2. toma 2 con su plantilla, en orden de llegada');
select pg_temp.ok((select count(*) from campaign_recipients where campaign_id = :'c1' and status = 'sending') = 2, 'C3. quedan «enviando»');
create temp table lote2 as select * from campaign_claim(5);
select pg_temp.ok((select count(*) from lote2) = 1 and not exists (select 1 from lote2 where id in (select id from lote1)), 'C4. el siguiente lote no repite lo tomado');

-- Pausa: no se toma nada de una campaña pausada.
update campaign_recipients set status = 'pending', claimed_at = null where id in (select id from lote2);
update campaigns set status = 'paused' where id = :'c1';
select pg_temp.ok((select count(*) from campaign_claim(10)) = 0, 'C5. una campaña pausada no envía');
update campaigns set status = 'sending' where id = :'c1';

-- Baja de último momento: se cancela antes de salir.
insert into campaign_optouts (phone, source) values ((select phone from lote2), 'reply');
select pg_temp.ok((select count(*) from campaign_claim(10)) = 0, 'C6. quien se dio de baja no se toma');
select pg_temp.ok((select status || '|' || error_type from campaign_recipients where id = (select id from lote2)) = 'cancelled|opted_out', 'C7. y queda cancelado con el motivo');

-- Un envío cortado (más de 10 minutos «enviando») pasa a «unknown», nunca se reenvía solo.
update campaign_recipients set claimed_at = now() - interval '11 minutes' where id = (select id from lote1 limit 1);
select count(*) from campaign_claim(10);
select pg_temp.ok((select count(*) from campaign_recipients where campaign_id = :'c1' and status = 'unknown') = 1, 'C8. el envío cortado queda «unknown»');

-- Reintento programado: no se toma antes de su hora.
update campaign_recipients set status = 'pending', next_attempt_at = now() + interval '5 minutes', claimed_at = null where status = 'unknown';
select pg_temp.ok((select count(*) from campaign_claim(10)) = 0, 'C9. un reintento espera su hora');
update campaign_recipients set next_attempt_at = now() - interval '1 second' where status = 'pending';
select pg_temp.ok((select count(*) from campaign_claim(10)) = 1, 'C10. y sale cuando le toca');

-- ============================================================================================================
-- D. Resultados, cuota y cierre
-- ============================================================================================================
update campaign_recipients set status = 'sent', sent_at = now(), message_id = 'mr_1', claimed_at = null where campaign_id = :'c1' and phone = '+573001110001';
update campaign_recipients set status = 'read', sent_at = now(), delivered_at = now(), read_at = now(), replied_at = now(), message_id = 'mr_2', claimed_at = null
 where campaign_id = :'c1' and phone = '+573001110002';
select campaign_finish_done() as fin \gset
select pg_temp.ok(:fin = 1 and (select status from campaigns where id = :'c1') = 'done', 'D1. sin nada pendiente, la campaña termina');
select pg_temp.q(:'adm', format($$select campaign_stats(%L)::text$$, :'c1')) as st \gset
select pg_temp.ok((:'st'::jsonb #>> array[:'c1', 'sent'])::int = 2 and (:'st'::jsonb #>> array[:'c1', 'delivered'])::int = 1 and (:'st'::jsonb #>> array[:'c1', 'read'])::int = 1
                  and (:'st'::jsonb #>> array[:'c1', 'cancelled'])::int = 1 and (:'st'::jsonb #>> array[:'c1', 'replied'])::int = 1, 'D2. conteos por campaña');
select pg_temp.q(:'adm', $$select campaign_usage()::text$$) as u \gset
select pg_temp.ok((:'u'::jsonb ->> 'today')::int = 2 and (:'u'::jsonb ->> 'month')::int = 2 and (:'u'::jsonb ->> 'month_delivered')::int = 1, 'D3. uso de la cuota: aceptados hoy y en el mes, y entregados');

-- ============================================================================================================
-- E. Quién ya compró y ventas después de la campaña
-- ============================================================================================================
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('ca0b0000-0000-0000-0000-000000000001', 'velero', current_date + 3, 'morning', 'h1', 2, 0, 300000, 60000, 'Ana Pérez', 'cp@x.co', '+57 300 111 0001', 'Hotel CP', 'pending_payment');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-CP-1', sale_channel = 'whatsapp' where id = 'ca0b0000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.q(:'adm', format($$select count(*) from campaign_buyer_phones(%L) p where p = '3001110001'$$, current_date))::int = 1, 'E1. quien tiene una actividad comprada aparece como comprador');
select pg_temp.ok(pg_temp.q(:'adm', format($$select count(*) from campaign_buyer_phones(%L)$$, current_date + 10))::int = 0, 'E2. compras de actividades anteriores no cuentan');
select pg_temp.q(:'adm', format($$select campaign_sales(%L)::text$$, :'c1')) as sales \gset
select pg_temp.ok((:'sales'::jsonb ->> 'sales')::int = 1 and (:'sales'::jsonb ->> 'net')::int = 300000, 'E3. la venta después del envío cuenta para la campaña');

-- ============================================================================================================
-- F. Permisos
-- ============================================================================================================
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*) from campaign_contacts$$)::int = 0 and pg_temp.q(:'asesor', $$select count(*) from campaign_recipients$$)::int = 0
                  and pg_temp.q(:'asesor', $$select count(*) from campaigns$$)::int = 0 and pg_temp.q(:'asesor', $$select count(*) from campaign_optouts$$)::int = 0, 'F1. un asesor no ve nada de campañas');
select pg_temp.ok(pg_temp.err(:'asesor', $$insert into campaigns (name, template_id) values ('Intrusa', 'tn_x12')$$) like '%row-level security%', 'F2. ni crea campañas');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select campaign_import_rows(%L, '[]')$$, :'imp1')) like '%forbidden%', 'F3. ni carga contactos');
select pg_temp.ok(pg_temp.err(:'asesor', $$select campaign_facets()$$) like '%forbidden%' and pg_temp.err(:'asesor', $$select campaign_usage()$$) like '%forbidden%', 'F4. ni ve el resumen ni la cuota');
select pg_temp.ok(pg_temp.err(:'adm', $$select * from campaign_claim(1)$$) is not null, 'F5. ni el administrador toma lotes: eso es solo del servidor');
select pg_temp.ok(not has_table_privilege('anon', 'public.campaign_contacts', 'select') and not has_function_privilege('anon', 'public.campaign_facets()', 'execute'), 'F6. sin sesión, nada');
select pg_temp.ok(pg_temp.err(:'adm', $$update campaign_settings set from_hour = 20, to_hour = 10$$) like '%campaign_settings_hours_ok%', 'F7. el horario debe tener sentido');
select pg_temp.ok((select enabled from campaign_settings) = false, 'F8. el interruptor general viene apagado');
select pg_temp.ok((select count(*) from audit_log where table_name = 'campaigns') >= 1, 'F9. las campañas quedan en la auditoría');

-- ============================================================================================================
-- G. Estados que trae Superchat
-- ============================================================================================================
select id as r_ana from campaign_recipients where campaign_id = :'c1' and phone = '+573001110001' \gset
select campaign_apply_statuses(jsonb_build_array(jsonb_build_object('id', :'r_ana', 'delivered_at', now(), 'clicked_at', now()))) as n \gset
select pg_temp.ok(:n = 1 and (select status from campaign_recipients where id = :'r_ana') = 'delivered' and (select clicked_at is not null from campaign_recipients where id = :'r_ana'), 'G1. entregado y clic');
select campaign_apply_statuses(jsonb_build_array(jsonb_build_object('id', :'r_ana', 'delivered_at', null, 'read_at', now()))) as n \gset
select pg_temp.ok((select status from campaign_recipients where id = :'r_ana') = 'read' and (select delivered_at is not null from campaign_recipients where id = :'r_ana'), 'G2. avanza a leído y no borra la entrega');
select pg_temp.ok((select checked_at is not null from campaign_recipients where id = :'r_ana'), 'G3. queda marcada la revisión');
update campaign_recipients set status = 'sent', delivered_at = null, read_at = null, error_type = null where id = :'r_ana';
select campaign_apply_statuses(jsonb_build_array(jsonb_build_object('id', :'r_ana', 'failed_at', now()))) as n \gset
select pg_temp.ok((select status || '|' || error_type from campaign_recipients where id = :'r_ana') = 'failed|sending_failed', 'G4. un fallo sin entrega queda fallido');
select pg_temp.ok(pg_temp.err(:'adm', $$select campaign_apply_statuses('[]')$$) is not null, 'G5. solo el servidor aplica estados');
select pg_temp.ok(pg_temp.err(:'adm', $$select count(*) from campaign_webhook$$) like '%permission denied%', 'G6. la clave del webhook no la lee ni el administrador');

-- ============================================================================================================
-- H. Ritmo de cada campaña (20261231000000_campaign_pacing.sql)
-- ============================================================================================================
select pg_temp.ok((select pace_mode || '|' || batch_left from campaigns where id = :'c1') = 'fast|0' and (select start_at is not null from campaigns where id = :'c1'), 'H1. las campañas existentes quedan «lo más rápido posible», desde ya');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into campaigns (name, template_id, pace_mode) values ('Sin minutos', 'tn_x12', 'spread')$$) like '%campaigns_pace_ok%', 'H2. repartir exige cuántos minutos');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into campaigns (name, template_id, pace_mode, batch_size) values ('Sin espera', 'tn_x12', 'batches', 50)$$) like '%campaigns_pace_ok%', 'H3. por tandas exige cada cuánto');
select pg_temp.ok(pg_temp.err(:'adm', $$insert into campaigns (name, template_id, pace_mode, pace_minutes) values ('Muy corto', 'tn_x12', 'spread', 2)$$) like '%campaigns_pace_ok%', 'H4. repartir es de 5 minutos en adelante');

select pg_temp.q(:'adm', $$insert into campaigns (name, template_id, pace_mode, batch_size, batch_every, start_at) values ('Programada', 'tn_prog', 'batches', 2, 15, now() + interval '1 hour') returning id$$) as c2 \gset
select pg_temp.q(:'adm', $$insert into campaigns (name, template_id, pace_mode, pace_minutes) values ('Repartida', 'tn_rep', 'spread', 60) returning id$$) as c3 \gset
select pg_temp.q(:'adm', format($$with x as (insert into campaign_recipients (campaign_id, phone) values (%1$L, '+573001110009'), (%2$L, '+573001110008'), (%2$L, '+573001110002') returning 1) select count(*) from x$$, :'c2', :'c3')) as n \gset
select pg_temp.ok((select count(*) from campaign_claim_for(:'c2', 10)) = 0, 'H5. una campaña programada no sale antes de su hora');
create temp table lote3 as select * from campaign_claim_for(:'c3', 1);
select pg_temp.ok((select count(*) from lote3) = 1 and (select bool_and(campaign_id = :'c3' and template_id = 'tn_rep') from lote3), 'H6. toma solo de la campaña pedida, con su plantilla');
update campaigns set start_at = now() - interval '1 minute' where id = :'c2';
select pg_temp.ok((select count(*) from campaign_claim_for(:'c2', 10)) = 1, 'H7. llegada su hora, sale');
select pg_temp.ok(pg_temp.err(:'adm', format($$select * from campaign_claim_for(%L, 1)$$, :'c3')) is not null, 'H8. solo el servidor toma lotes');

-- ============================================================================================================
-- I. Buzón de las campañas (20270101000000_campaign_inbox.sql)
-- ============================================================================================================
select pg_temp.ok((select inbox_id from campaign_settings) = '', 'I1. de entrada no hay buzón: nada se mueve');
select pg_temp.ok(pg_temp.err(:'adm', $$update campaign_settings set inbox_id = 'cualquier cosa'$$) like '%campaign_settings_inbox_ok%', 'I2. el buzón debe ser un id de Superchat (ib_…)');
select pg_temp.ok(pg_temp.err(:'adm', $$update campaign_settings set label_id = 'etiqueta'$$) like '%campaign_settings_inbox_ok%', 'I2b. la etiqueta debe ser un id de Superchat (la_…)');
select pg_temp.ok(pg_temp.err(:'adm', $$update campaign_settings set inbox_id = 'ib_ABC123', inbox_name = 'Parasail Cartagena Campañas', label_id = 'la_XYZ789'$$) is null, 'I3. el administrador guarda buzón y etiqueta');
select pg_temp.ok(pg_temp.err(:'asesor', $$update campaign_settings set inbox_id = 'ib_OTRO1'$$) is null and (select inbox_id from campaign_settings) = 'ib_ABC123', 'I4. un asesor no lo cambia (RLS: no ve la fila)');

\echo '=== campaigns: TODO OK ==='
