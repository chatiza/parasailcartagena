-- «Anuncios y KPIs» contra Postgres real: anuncios del equipo, meta mensual e indicadores del mes (team_kpis).
-- Ejecutar con supabase/tests/run.sh (después de las migraciones). Autónomo: crea sus propias cuentas y reservas.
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

-- ---------- Datos base ----------
\set adm '9a000000-0000-0000-0000-000000000001'
\set asesor '9a000000-0000-0000-0000-000000000002'
\set recep '9a000000-0000-0000-0000-000000000003'
\set prov '9a000000-0000-0000-0000-000000000004'
\set provid '9c000001-0000-0000-0000-000000000001'

insert into auth.users (id, email) values (:'adm', 'ak-admin@x.co'), (:'asesor', 'ak-asesor@x.co'), (:'recep', 'ak-recepcion@x.co'), (:'prov', 'ak-proveedor@x.co');
insert into providers (id, name) values (:'provid', 'Proveedor AK');
insert into staff (user_id, role, full_name, provider_id) values
  (:'adm', 'admin', 'Admin AK', null), (:'asesor', 'advisor', 'Asesora AK', null), (:'recep', 'availability', 'Disponibilidad AK', null), (:'prov', 'provider', 'Proveedor AK', :'provid');

-- =====================================================================================================
-- Anuncios
-- =====================================================================================================
select pg_temp.q(:'adm', $$select admin_save_announcement(null, '  Cierre de mes el viernes  ', 'Suban todas las ventas antes de las 6 p. m.', false, null)::text$$) as a1 \gset
select pg_temp.ok((select title from announcements where id = :'a1') = 'Cierre de mes el viernes', 'A1. el administrador publica un anuncio (se recorta el título)');
select pg_temp.ok((select created_by from announcements where id = :'a1') = :'adm', 'A1b. queda quién lo publicó');

select pg_temp.q(:'adm', $$select admin_save_announcement(null, 'Meta de noviembre', 'Vamos por los 80 millones.', true, public.bogota_date(now()) + 10)::text$$) as a2 \gset
select pg_temp.q(:'adm', $$select admin_save_announcement(null, 'Anuncio viejo', '', false, null)::text$$) as a3 \gset
update announcements set expires_on = public.bogota_date(now()) - 1 where id = :'a3'; -- ya venció (se simula: la función no deja crear uno vencido)

-- El administrador lee lo vigente: lo fijado primero, lo vencido no aparece.
select pg_temp.ok(pg_temp.q(:'adm', $$select jsonb_array_length(list_announcements())$$)::int = 2, 'A3. se ven 2 anuncios vigentes (el vencido no sale)');
select pg_temp.ok(pg_temp.q(:'adm', $$select (list_announcements())->0->>'title'$$) = 'Meta de noviembre', 'A4. lo fijado va primero');
select pg_temp.ok(pg_temp.q(:'adm', $$select (list_announcements())->0->>'author'$$) = 'Admin AK', 'A5. el anuncio trae el nombre de quien lo publicó');
select pg_temp.ok(pg_temp.q(:'adm', $$select jsonb_array_length(list_announcements(true))$$)::int = 3, 'A6. el administrador puede pedir también los vencidos');
select pg_temp.ok(pg_temp.q(:'adm', $$select (x->>'expired') from jsonb_array_elements(list_announcements(true)) x where x->>'title' = 'Anuncio viejo'$$) = 'true', 'A6b. el vencido viene marcado como vencido');
select pg_temp.ok(pg_temp.err(:'asesor', $$select list_announcements()$$) like '%forbidden%', 'A7. un asesor no ve los anuncios (es solo del administrador)');
select pg_temp.ok(pg_temp.err(:'asesor', $$select list_announcements(true)$$) like '%forbidden%', 'A7b. ni la lista completa');

-- Quién no puede ni leer ni escribir.
select pg_temp.ok(pg_temp.err(:'recep', $$select list_announcements()$$) like '%forbidden%', 'A8. control de disponibilidad no ve los anuncios');
select pg_temp.ok(pg_temp.err(:'prov', $$select list_announcements()$$) like '%forbidden%', 'A8b. el proveedor no ve los anuncios');
select pg_temp.ok(pg_temp.err(null, $$select list_announcements()$$) like '%forbidden%', 'A8c. sin sesión tampoco');
select pg_temp.ok(pg_temp.err(:'asesor', $$select admin_save_announcement(null, 'Hola', '', false, null)$$) like '%forbidden%', 'A9. un asesor no publica');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select admin_archive_announcement(%L)$$, :'a1')) like '%forbidden%', 'A9b. un asesor no archiva');
select pg_temp.ok(pg_temp.err(:'asesor', $$insert into announcements (title) values ('directo')$$) like '%permission denied%', 'A10. nadie escribe en la tabla directamente');
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*)::text from announcements$$)::int = 0, 'A11. el asesor no ve ninguna fila de la tabla (RLS solo del administrador)');
select pg_temp.ok(pg_temp.q(:'adm', $$select count(*)::text from announcements$$)::int = 3, 'A11a. el administrador sí ve las 3');
select pg_temp.ok(pg_temp.q(:'recep', $$select count(*)::text from announcements$$)::int = 0, 'A11b. control de disponibilidad no ve ninguna fila');

-- Validaciones.
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_save_announcement(null, '   ', 'x', false, null)$$) like '%announcement_title_required%', 'A12. el título es obligatorio');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_save_announcement(null, repeat('x', 121), 'x', false, null)$$) like '%announcement_title_required%', 'A12b. el título tiene máximo 120 letras');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_save_announcement(null, 'Hola', repeat('x', 1001), false, null)$$) like '%invalid_data%', 'A13. el texto tiene máximo 1.000 letras');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_save_announcement(null, 'Hola', '', false, public.bogota_date(now()) - 1)$$) like '%invalid_date%', 'A14. no se publica con un último día que ya pasó');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_save_announcement(null, 'Hola', '', false, public.bogota_date(now()) + 400)$$) like '%invalid_date%', 'A14b. ni a más de un año');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_save_announcement(gen_random_uuid(), 'Hola', '', false, null)$$) like '%not_found%', 'A15. editar uno que no existe');
select pg_temp.ok((select count(*) from announcements) = 3, 'A16. lo rechazado no dejó nada guardado');

-- Editar.
select pg_temp.q(:'adm', format($$select admin_save_announcement(%L, 'Cierre de mes el sábado', 'Cambió el día.', true, null)::text$$, :'a1'));
select pg_temp.ok((select title = 'Cierre de mes el sábado' and pinned and body = 'Cambió el día.' from announcements where id = :'a1'), 'A17. el administrador edita un anuncio');
select pg_temp.ok((select count(*) from audit_log where table_name = 'announcements' and record_id = :'a1' and action = 'update') = 1, 'A18. la edición queda en la auditoría');
select pg_temp.ok((select count(*) from audit_log where table_name = 'announcements' and action = 'insert') = 3, 'A18b. y también las publicaciones');

-- Archivar (no se borra).
select pg_temp.q(:'adm', format($$select admin_archive_announcement(%L)::text$$, :'a2'));
select pg_temp.ok(pg_temp.q(:'adm', $$select jsonb_array_length(list_announcements())$$)::int = 1, 'A19. un anuncio archivado deja de verse');
select pg_temp.ok((select archived_at is not null from announcements where id = :'a2'), 'A19b. pero sigue guardado');
select pg_temp.ok(pg_temp.q(:'adm', $$select (x->>'archived') from jsonb_array_elements(list_announcements(true)) x where x->>'title' = 'Meta de noviembre'$$) = 'true', 'A19c. el administrador lo ve archivado en la lista completa');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_save_announcement(%L, 'Resucitar', '', false, null)$$, :'a2')) like '%not_found%', 'A20. un archivado ya no se edita');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_archive_announcement(%L)$$, :'a2')) is null, 'A21. archivar dos veces no falla');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_archive_announcement(gen_random_uuid())$$) like '%not_found%', 'A21b. archivar uno que no existe');

-- =====================================================================================================
-- Meta mensual
-- =====================================================================================================
select date_trunc('month', public.bogota_date(now()))::date as m0, (date_trunc('month', public.bogota_date(now())) - interval '1 month')::date as pm0, (date_trunc('month', public.bogota_date(now())) + interval '1 month')::date as nm0 \gset

select pg_temp.ok(pg_temp.q(:'adm', $$select (team_kpis()->'goal')::text$$) = 'null', 'G0. sin meta, el mes no trae meta');
select pg_temp.q(:'adm', format($$select admin_save_goal(%L, 80000000, 200)::text$$, :'m0' ));
select pg_temp.ok((select sales_cop = 80000000 and bookings = 200 and month = :'m0'::date from sales_goals where month = :'m0'), 'G1. el administrador fija la meta del mes');
-- Un día cualquiera del mes se normaliza al día 1.
select pg_temp.q(:'adm', format($$select admin_save_goal(%L, 90000000, null)::text$$, (:'m0'::date + 12)));
select pg_temp.ok((select count(*) from sales_goals where month = :'m0') = 1 and (select sales_cop = 90000000 and bookings is null from sales_goals where month = :'m0'), 'G2. guardar otra vez la cambia (una sola fila por mes) y se puede dejar una sola meta');
select pg_temp.ok(pg_temp.q(:'adm', $$select (team_kpis()->'goal'->>'sales_cop')$$) = '90000000', 'G3. el administrador ve la meta del mes');
select pg_temp.ok(pg_temp.q(:'asesor', $$select count(*)::text from sales_goals$$)::int = 0, 'G3b. el asesor no ve la meta (RLS solo del administrador)');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select admin_save_goal(%L, 1000, 1)$$, :'m0')) like '%forbidden%', 'G4. un asesor no cambia la meta');
select pg_temp.ok(pg_temp.err(:'recep', format($$select admin_save_goal(%L, 1000, 1)$$, :'m0')) like '%forbidden%', 'G4b. ni control de disponibilidad');
select pg_temp.ok(pg_temp.err(:'asesor', format($$update sales_goals set sales_cop = 1 where month = %L$$, :'m0')) like '%permission denied%', 'G5. nadie la edita directamente');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_save_goal(%L, -5, 10)$$, :'m0')) like '%invalid_amount%', 'G6. la meta en pesos no puede ser negativa');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_save_goal(%L, 2000000001, 10)$$, :'m0')) like '%invalid_amount%', 'G6b. ni pasar de 2.000 millones');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_save_goal(%L, 100, 100001)$$, :'m0')) like '%invalid_data%', 'G6c. ni más de 100.000 reservas');
select pg_temp.ok(pg_temp.err(:'adm', $$select admin_save_goal(null, 100, 1)$$) like '%invalid_date%', 'G7. el mes es obligatorio');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_save_goal(%L, 100, 1)$$, (:'m0'::date + interval '14 months')::date)) like '%invalid_date%', 'G7b. no se fija a más de 12 meses adelante');
select pg_temp.ok(pg_temp.err(:'adm', format($$select admin_save_goal(%L, 100, 1)$$, (:'m0'::date - interval '25 months')::date)) like '%invalid_date%', 'G7c. ni a más de 24 meses atrás');
select pg_temp.ok((select count(*) from audit_log where table_name = 'sales_goals' and action in ('insert', 'update')) = 2, 'G8. los cambios de meta quedan en la auditoría');
-- Meta del mes siguiente, y quitarla.
select pg_temp.q(:'adm', format($$select admin_save_goal(%L, 100000000, 250)::text$$, :'nm0'));
select pg_temp.ok((select count(*) from sales_goals) = 2, 'G9. cada mes tiene su meta');
select pg_temp.q(:'adm', format($$select admin_save_goal(%L, 0, null)::text$$, :'nm0'));
select pg_temp.ok((select count(*) from sales_goals where month = :'nm0') = 0, 'G10. dejar las dos metas vacías (o en 0) borra la del mes');
select pg_temp.ok((select count(*) from audit_log where table_name = 'sales_goals' and action = 'delete') = 1, 'G10b. y queda constancia del borrado');

-- =====================================================================================================
-- Indicadores del mes
-- =====================================================================================================
-- Línea base: en una base compartida con otras pruebas ya puede haber ventas de este mes; todo se compara contra lo que había antes.
select pg_temp.q(:'adm', $$select team_kpis()::text$$) as kb \gset
select pg_temp.q(:'adm', format($$select team_kpis(%L)::text$$, :'pm0')) as kbp \gset

-- Ventas de ESTE mes (todas creadas hoy): del asesor 2 (300.000 y 500.000 con 50.000 de descuento) y del administrador 1 (1.000.000).
select pg_temp.q(:'asesor', $$select create_manual_sale('whatsapp', 'Ana', 'AK', '+57 300 111 0001', null, 'Cabalgata', current_date + 5, '09:00', null, null, 2, 300000, 0, 100000, 'nequi', null, 'us', 2, 0)$$) as k1 \gset
select pg_temp.q(:'asesor', $$select create_manual_sale('whatsapp', 'Beto', 'AK', '+57 300 111 0002', null, 'Cabalgata', current_date + 5, '10:00', null, null, 4, 500000, 50000, 100000, 'nequi', null, 'us', 3, 1)$$) as k2 \gset
select pg_temp.q(:'adm', $$select create_manual_sale('call', 'Caro', 'AK', '+57 300 111 0003', null, 'Cabalgata', current_date + 6, '11:00', null, null, 5, 1000000, 0, 200000, 'efectivo', null, 'us', 5, 0)$$) as k3 \gset
-- Una venta que se cancela NO cuenta.
select pg_temp.q(:'asesor', $$select create_manual_sale('call', 'Dani', 'AK', '+57 300 111 0004', null, 'Cabalgata', current_date + 6, '12:00', null, null, 2, 200000, 0, 100000, 'nequi', null, 'us', 2, 0)$$) as k4 \gset
update bookings set booking_status = 'cancelled' where id = :'k4';
-- Una compra de la web (sin asesor), pagada en línea.
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('9b000001-0000-0000-0000-000000000001', 'cabalgata', current_date + 7, 'afternoon', 'h1', 2, 0, 260000, 52000, 'Eli AK', 'e@x.co', '+573001119999', 'Hotel Sol', 'pending_payment');
update bookings set status = 'paid', paid_at = now(), bold_payment_id = 'TX-AK-1' where id = '9b000001-0000-0000-0000-000000000001';
-- Una reserva sin pagar (link abierto): NO es venta.
insert into bookings (id, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('9b000001-0000-0000-0000-000000000002', 'cabalgata', current_date + 7, 'afternoon', 'h1', 2, 0, 999000, 52000, 'Fer AK', 'f@x.co', '+573001118888', 'Hotel Sol', 'pending_payment');

select pg_temp.ok((select booking_status from bookings where id = :'k1') = 'confirmed', 'K0. (control) la venta manual con anticipo queda confirmada');
select pg_temp.q(:'adm', $$select team_kpis()::text$$) as kadm \gset

select pg_temp.ok((:'kadm'::jsonb->'team'->>'sales_cop')::int - (:'kb'::jsonb->'team'->>'sales_cop')::int = 2010000, 'K1. venta neta del mes = 300.000 + 450.000 + 1.000.000 + 260.000 (descuento aplicado; cancelada y sin pagar no cuentan)');
select pg_temp.ok((:'kadm'::jsonb->'team'->>'bookings')::int - (:'kb'::jsonb->'team'->>'bookings')::int = 4, 'K2. 4 reservas vendidas');
select pg_temp.ok((:'kadm'::jsonb->'team'->>'passengers')::int - (:'kb'::jsonb->'team'->>'passengers')::int = 13, 'K3. 13 pasajeros (2 + 4 + 5 + 2)');
select pg_temp.ok(pg_temp.err(:'asesor', $$select team_kpis()$$) like '%forbidden%', 'K4. un asesor no ve los indicadores (es solo del administrador)');
select pg_temp.ok(pg_temp.err(:'asesor', format($$select team_kpis(%L)$$, :'pm0')) like '%forbidden%', 'K4b. ni los de otro mes');
select pg_temp.ok(not (:'kadm'::jsonb ? 'mine'), 'K5. ya no hay «lo mío»: el desglose por asesor ya muestra lo de cada quien');
select pg_temp.ok((select count(*) from jsonb_array_elements(:'kadm'::jsonb->'by_advisor') x where x->>'name' in ('Asesora AK', 'Admin AK', 'Web (sin asesor)')) = 3, 'K7. el administrador sí: Asesora, Admin y Web');
select pg_temp.ok((select ordinality from jsonb_array_elements(:'kadm'::jsonb->'by_advisor') with ordinality x(v, ordinality) where v->>'name' = 'Admin AK')
                 < (select ordinality from jsonb_array_elements(:'kadm'::jsonb->'by_advisor') with ordinality x(v, ordinality) where v->>'name' = 'Asesora AK'), 'K7b. ordenado de más a menos vendido (el administrador, 1.000.000, antes que la asesora, 750.000)');
select pg_temp.ok(coalesce((select (x->>'sales_cop')::int from jsonb_array_elements(:'kadm'::jsonb->'by_advisor') x where x->>'name' = 'Web (sin asesor)'), 0)
                 - coalesce((select (x->>'sales_cop')::int from jsonb_array_elements(:'kb'::jsonb->'by_advisor') x where x->>'name' = 'Web (sin asesor)'), 0) = 260000, 'K7c. la compra de la web va como «Web (sin asesor)»');
select pg_temp.ok((:'kadm'::jsonb->'goal'->>'sales_cop')::int = 90000000 and (:'kadm'::jsonb->'goal'->>'bookings') is null, 'K8. trae la meta del mes');
select pg_temp.ok((:'kadm'::jsonb->>'month')::date = :'m0'::date and (:'kadm'::jsonb->>'is_current')::boolean and not (:'kadm'::jsonb->>'is_future')::boolean, 'K9. es el mes en curso');
select pg_temp.ok((:'kadm'::jsonb->>'days_in_month')::int = (:'nm0'::date - :'m0'::date), 'K10. días del mes');
select pg_temp.ok((:'kadm'::jsonb->>'days_elapsed')::int = (public.bogota_date(now()) - :'m0'::date + 1), 'K11. días transcurridos (hoy cuenta)');
select pg_temp.ok((:'kadm'::jsonb->>'days_left')::int = (:'nm0'::date - public.bogota_date(now())), 'K12. días que faltan (hoy cuenta)');
select pg_temp.ok(jsonb_array_length(:'kadm'::jsonb->'daily') = (public.bogota_date(now()) - :'m0'::date + 1), 'K13. la serie diaria trae un día por cada día transcurrido');
select pg_temp.ok((:'kadm'::jsonb->'daily'->(-1)->>'day')::date = public.bogota_date(now()) and (:'kadm'::jsonb->'daily'->(-1)->>'sales_cop')::int - (:'kb'::jsonb->'daily'->(-1)->>'sales_cop')::int = 2010000, 'K13b. todo se vendió hoy: el último día de la serie lo suma');
select pg_temp.ok((select sum((x->>'sales_cop')::int) from jsonb_array_elements(:'kadm'::jsonb->'daily') x) - (select sum((x->>'sales_cop')::int) from jsonb_array_elements(:'kb'::jsonb->'daily') x) = 2010000, 'K13c. la serie diaria suma el total del mes');

-- Mes anterior: dos ventas, una el día 1 y otra el último día de ese mes (se mueven de fecha como si se hubieran vendido entonces).
update bookings set created_at = (:'pm0'::date::timestamp + interval '12 hours') at time zone 'America/Bogota' where id = :'k3';       -- 1.000.000 el día 1 del mes anterior
update bookings set created_at = (:'m0'::date::timestamp - interval '12 hours') at time zone 'America/Bogota' where id = :'k2';         -- 450.000 el último día del mes anterior
select pg_temp.q(:'adm', $$select team_kpis()::text$$) as kadm2 \gset
select pg_temp.ok((:'kadm2'::jsonb->'team'->>'sales_cop')::int - (:'kb'::jsonb->'team'->>'sales_cop')::int = 560000, 'M1. las ventas movidas al mes anterior salen del mes en curso (300.000 + 260.000)');
select pg_temp.ok((:'kadm2'::jsonb->'previous'->>'sales_cop')::int - (:'kb'::jsonb->'previous'->>'sales_cop')::int = 1000000 + case when extract(day from public.bogota_date(now())) >= extract(day from :'m0'::date - 1) then 450000 else 0 end, 'M2. «mes anterior a la misma fecha»: cuenta el día 1 y solo cuenta el último día si hoy ya llegó a ese número de día');
select pg_temp.q(:'adm', format($$select team_kpis(%L)::text$$, :'pm0')) as kpast \gset
select pg_temp.ok((:'kpast'::jsonb->'team'->>'sales_cop')::int - (:'kbp'::jsonb->'team'->>'sales_cop')::int = 1450000 and (:'kpast'::jsonb->'team'->>'bookings')::int - (:'kbp'::jsonb->'team'->>'bookings')::int = 2, 'M3. al mirar el mes anterior completo suma las dos');
select pg_temp.ok(not (:'kpast'::jsonb->>'is_current')::boolean and (:'kpast'::jsonb->>'days_left')::int = 0 and (:'kpast'::jsonb->>'days_elapsed')::int = (:'m0'::date - :'pm0'::date), 'M4. un mes pasado: no es el actual, no quedan días y está transcurrido entero');
select pg_temp.ok(jsonb_array_length(:'kpast'::jsonb->'daily') = (:'m0'::date - :'pm0'::date), 'M5. la serie de un mes pasado trae todos sus días');
select pg_temp.ok((:'kpast'::jsonb->'goal') = 'null'::jsonb, 'M6. el mes anterior no tiene meta');

-- Mes futuro: sin ventas, serie vacía, se puede ver para fijarle meta.
select pg_temp.q(:'adm', format($$select team_kpis(%L)::text$$, :'nm0')) as kfut \gset
select pg_temp.ok((:'kfut'::jsonb->>'is_future')::boolean and (:'kfut'::jsonb->'team'->>'sales_cop')::int = 0 and jsonb_array_length(:'kfut'::jsonb->'daily') = 0 and (:'kfut'::jsonb->>'days_elapsed')::int = 0, 'F1. un mes futuro: sin ventas, sin días transcurridos y serie vacía');
select pg_temp.ok((:'kfut'::jsonb->>'days_left')::int = (:'kfut'::jsonb->>'days_in_month')::int, 'F2. y todos sus días por delante');
select pg_temp.ok((:'kfut'::jsonb->'previous'->>'sales_cop')::int = 0, 'F3. no se compara con nada');

-- Fechas inválidas y quién no entra.
select pg_temp.ok(pg_temp.err(:'adm', format($$select team_kpis(%L)$$, (:'m0'::date + interval '14 months')::date)) like '%invalid_date%', 'V1. más de 12 meses adelante no se consulta');
select pg_temp.ok(pg_temp.err(:'adm', format($$select team_kpis(%L)$$, (:'m0'::date - interval '25 months')::date)) like '%invalid_date%', 'V1b. ni más de 24 meses atrás');
select pg_temp.ok(pg_temp.err(:'recep', $$select team_kpis()$$) like '%forbidden%', 'V2. control de disponibilidad no ve los indicadores');
select pg_temp.ok(pg_temp.err(:'prov', $$select team_kpis()$$) like '%forbidden%', 'V2b. el proveedor tampoco');
select pg_temp.ok(pg_temp.err(null, $$select team_kpis()$$) like '%forbidden%', 'V2c. ni sin sesión');
select pg_temp.ok(pg_temp.q(:'adm', format($$select (team_kpis(%L)->>'month')$$, (:'m0'::date + 17))) = :'m0', 'V3. un día cualquiera del mes se normaliza al día 1');

\echo '=== ANUNCIOS Y KPIs: TODAS LAS PRUEBAS PASARON ==='
