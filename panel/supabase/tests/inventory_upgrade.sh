#!/usr/bin/env bash
# Prueba de ACTUALIZACIÓN de una base EN USO (como producción) con el control de disponibilidad, usando los MISMOS archivos que se pegan
# en Supabase (docs/dashboard/*.sql). La usa run.sh: inventory_upgrade.sh
#   1. Base con todas las migraciones ANTERIORES y llena de datos reales de los demás escenarios (reservas web y manuales, pagos,
#      reembolsos, cierres de mes, liquidaciones, visitas, potenciales, usuarios de todos los roles…).
#   2. verificar-antes → todo ✅.   3. probar (ensayo) → corre sin error y no deja NADA.
#   4. aplicar → no cambia ni un dato existente.   5. revertir → todo vuelve a como estaba.   6. aplicar otra vez (después de revertir).
#   7. Con los datos existentes y sin capacidad: todo funciona como antes. Con capacidad: el tablero cuadra con las reservas reales.
#   8. Orden: el SQL se puede aplicar aunque falten las migraciones de Anuncios (no depende de ellas).
set -euo pipefail
cd "$(dirname "$0")/.."
export PGTZ=America/Bogota
DB=parasail_upgrade
D=../docs/dashboard
q() { psql -qtA -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
quiet() { q "$@" 2>&1 | { grep -v '^$' | grep -v 'NOTICE:' || true; }; }
fail() { echo "FALLÓ: $*" >&2; exit 1; }
ok() { echo "ok  U$1"; }

new_db() {
  psql -q -c "drop database if exists $DB" postgres
  psql -q -c "create database $DB" postgres
  for f in tests/00_supabase_stub.sql "$@"; do quiet -f "$f"; done
}

# Huella de TODOS los datos que existían antes (si cambia un solo valor, cambia la huella).
SNAP="select string_agg(t || '=' || h, ' ' order by t) from (
  select 'bookings' t, md5(coalesce(string_agg(x::text, '|' order by x.id), '')) h from public.bookings x union all
  select 'payments', md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.payments x union all
  -- (sin availability_level: columna nueva y vacía de 20261224000000; no es un dato que cambie)
  select 'staff', md5(coalesce(string_agg((to_jsonb(x) - 'availability_level')::text, '|' order by x.user_id), '')) from public.staff x union all
  select 'booking_changes', md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.booking_changes x union all
  select 'providers', md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.providers x union all
  select 'commission_rules', md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.commission_rules x union all
  select 'provider_settlements', md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.provider_settlements x union all
  select 'month_closings', md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.month_closings x union all
  select 'whatsapp_recipients', md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.whatsapp_recipients x union all
  select 'sale_products', md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.sale_products x union all
  select 'club_visits', md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.club_visits x union all
  select 'prospects', md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.prospects x union all
  select 'booking_leads', md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.booking_leads x union all
  select 'audit_log', count(*)::text from public.audit_log union all
  select 'integration_log', count(*)::text from public.integration_log) s"
NEW_OBJECTS="select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'
  and c.relname in ('staff_products', 'inventory_turns', 'inventory_overrides', 'inventory_movements', 'whatsapp_recipient_products', 'availability_bookings', 'my_inventory_movements')"
NEW_FUNCS="select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (p.proname like 'inventory%'
  or p.proname in ('app_products', 'bookings_inventory_guard', 'availability_board', 'public_availability', 'availability_profile', 'availability_set_attendance',
  'record_inventory_units', 'correct_inventory_movement', 'admin_inventory_config', 'admin_save_inventory_turn', 'admin_set_inventory_override',
  'admin_availability_users', 'admin_set_staff_products', 'admin_set_recipient_product'))"

# ---------- 1. Base en uso: migraciones anteriores + datos de los demás escenarios ----------
# BEFORE: todo lo que NO es de disponibilidad (como estaba producción antes), sin importar su número: las de Anuncios posteriores
# (detalle de la atribución, tablero por periodo, ads_*…) solo dependen de Anuncios. LATER: las de disponibilidad posteriores a la base
# (hotel de recogida, nombre del cliente…), que sí dependen de ella. Así una migración nueva de otro módulo no exige tocar esta lista.
# El rol Conductor (driver_role) depende de disponibilidad: tampoco va en la base «antigua» (tiene sus propias pruebas).
mapfile -t BEFORE < <(ls migrations/*.sql | grep -v -E '_availability_|_driver_|_hotel_names')
mapfile -t LATER < <(ls migrations/*.sql | grep '_availability_' | grep -v '20261208000000_availability_control')
# Migraciones de Anuncios (los pasos 8 y 9 arman la base SIN ellas): por su nombre o por su encabezado «-- Anuncios ·», porque no todas
# llevan «ads» en el nombre (p. ej. 20270207000000_lead_origin_label, que agrega una columna a superchat_leads).
mapfile -t ADS < <({ ls migrations/*.sql | grep -E 'announcements_kpis|ad_attribution|_ads_'; grep -l '^-- Anuncios ·' migrations/*.sql; } | sort -u)
not_ads() { grep -v -x -F -f <(printf '%s\n' "${ADS[@]}"); }
new_db "${BEFORE[@]}"
for s in admin_scenarios booking_time_scenarios booking_people_scenarios booking_document_scenarios manual_sale_infants_scenarios visits_scenarios visit_reschedule_scenarios \
         booking_leads_scenarios prospects_scenarios prospect_reminder_scenarios ad_attribution_scenarios; do
  quiet -f "tests/$s.sql" >/dev/null
done
[ "$(q -c "select count(*) >= 40 and count(*) filter (where source = 'manual' and start_time is null) > 0 and count(*) filter (where booking_status = 'cancelled') > 0 from bookings")" = t ] \
  || fail "la base de prueba no tiene datos variados"
[ "$(q -c "select count(distinct role) >= 4 from staff")" = t ] && [ "$(q -c "select count(*) > 0 from month_closings")" = t ] || fail "faltan usuarios o cierres"
ok "1. base en uso: $(q -c "select count(*) from bookings") reservas, $(q -c "select count(*) from payments") pagos, $(q -c "select count(*) from staff") usuarios, $(q -c "select count(*) from month_closings") cierres"
before=$(q -c "$SNAP")

# ---------- 2. Verificación previa (solo lee) ----------
check=$(q -f "$D/verificar-antes-control-de-disponibilidad.sql")
echo "$check" | grep -q '❌' && { echo "$check" >&2; fail "la verificación previa marcó algo"; }
[ "$(echo "$check" | grep -c '✅ OK')" = 10 ] || { echo "$check" >&2; fail "la verificación previa no devolvió sus 10 filas"; }
echo "$check" | grep -q 'No: es la primera vez' || fail "la verificación previa no detectó que es la primera vez"
[ "$(q -c "$SNAP")" = "$before" ] || fail "la verificación previa cambió datos"
ok "2. verificar-antes: 10 de 10 en ✅ y no cambia nada"

# ---------- 3. Ensayo: corre todo y lo deshace ----------
quiet -f "$D/probar-control-de-disponibilidad.sql"
[ "$(q -c "$NEW_OBJECTS")" = 0 ] && [ "$(q -c "$NEW_FUNCS")" = 0 ] || fail "el ensayo dejó objetos creados"
[ "$(q -c "select count(*) from pg_trigger where tgname = 'bookings_zz_inventory_guard_t'")" = 0 ] || fail "el ensayo dejó el disparador"
q -c "select pg_get_constraintdef(oid) from pg_constraint where conname = 'staff_role_check'" | grep -q availability && fail "el ensayo dejó el rol nuevo"
[ "$(q -c "$SNAP")" = "$before" ] || fail "el ensayo cambió datos"
ok "3. probar (ensayo): corre de principio a fin sin error y no deja nada"

# ---------- 4. Aplicar ----------
quiet -f "$D/aplicar-control-de-disponibilidad.sql"
[ "$(q -c "$NEW_OBJECTS")" = 7 ] || fail "aplicar no creó las 7 tablas/vistas"
[ "$(q -c "$SNAP")" = "$before" ] || { echo "antes:   $before" >&2; echo "después: $(q -c "$SNAP")" >&2; fail "aplicar cambió datos existentes"; }
again=$(q -f "$D/verificar-antes-control-de-disponibilidad.sql")
echo "$again" | grep -q 'Ya existen' || fail "la verificación no detecta que ya se aplicó"
echo "$again" | grep -q '❌' && { echo "$again" >&2; fail "ya aplicado, la verificación no debe marcar nada (sus propias funciones no son un choque)"; }
ok "4. aplicar: crea todo y no cambia ni un dato existente (reservas, pagos, usuarios, cierres, auditoría…)"

# ---------- 5. Revertir ----------
quiet -f "$D/revertir-control-de-disponibilidad.sql"
[ "$(q -c "$NEW_OBJECTS")" = 0 ] && [ "$(q -c "$NEW_FUNCS")" = 0 ] || fail "revertir dejó objetos"
[ "$(q -c "select count(*) from pg_trigger where tgname = 'bookings_zz_inventory_guard_t'")" = 0 ] || fail "revertir dejó el disparador"
[ "$(q -c "$SNAP")" = "$before" ] || fail "revertir cambió datos existentes"
adm=$(q -c "select user_id from staff where role = 'admin' and active limit 1")
q -c "select set_config('request.jwt.claim.sub', '$adm', false), set_config('request.jwt.claim.role', 'authenticated', false)" >/dev/null
[ "$(q -c "set role authenticated; select set_config('request.jwt.claim.sub', '$adm', true); select coalesce((select 'ok' from (select public.admin_create_staff(gen_random_uuid(), 'availability', 'X')) z), 'ok')" 2>&1 | grep -c invalid_role)" = 1 ] \
  || fail "después de revertir, admin_create_staff no volvió a su versión anterior"
quiet -f "$D/revertir-control-de-disponibilidad.sql"   # dos veces: sin error
ok "5. revertir: quita todo, deja los datos exactamente como estaban y se puede ejecutar dos veces"

# ---------- 6. Aplicar otra vez (después de revertir) y una tercera (idempotente) ----------
quiet -f "$D/aplicar-control-de-disponibilidad.sql"
quiet -f "$D/aplicar-control-de-disponibilidad.sql"
[ "$(q -c "$NEW_OBJECTS")" = 7 ] && [ "$(q -c "$SNAP")" = "$before" ] || fail "re-aplicar después de revertir falló"
ok "6. aplicar de nuevo tras revertir, y otra vez más: sin error y sin tocar datos"
# Producción tiene la vista de reservas del guía SIN el hotel (versión anterior de 20261208): se recrea así, como está allá.
q -c "drop view public.availability_bookings" >/dev/null
q >/dev/null <<'SQL'
create view public.availability_bookings as
select b.id, b.date, b.experience_id, b.slot_id, b.start_time, public.inventory_turn(b.experience_id, b.slot_id, b.start_time) as turn,
  b.plan_name, b.holder_name, b.holder_phone, b.adults, b.children, b.infants, (b.adults + b.children) as pax, b.booking_status, b.attendance_status,
  (b.total_cop - b.discount_cop) as payable_cop, greatest(f.received_cop - f.refunded_cop, 0) as paid_cop,
  greatest(b.total_cop - b.discount_cop - greatest(f.received_cop - f.refunded_cop, 0), 0) as balance_cop, b.created_at
from public.bookings b join public.booking_finance_def f on f.booking_id = b.id
where public.app_role() = 'availability' and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and b.experience_id = any(public.app_products());
grant select on public.availability_bookings to authenticated;
-- …y sin el nombre del cliente: historial sin la columna y la función de registrar con 5 parámetros.
drop view public.my_inventory_movements;
drop function public.record_inventory_units(text, date, text, int, text, text);
alter table public.inventory_movements drop column customer_name;
create view public.my_inventory_movements with (security_invoker = true) as
select m.id, m.created_at, m.experience_id, m.activity_date, m.turn, m.units, m.kind, m.corrects_id, m.note,
       case when m.kind = 'sale' then m.units + coalesce((select sum(a.units) from public.inventory_movements a where a.corrects_id = m.id), 0) end::int as net_units
  from public.inventory_movements m;
grant select on public.my_inventory_movements to authenticated;
create function public.record_inventory_units(p_experience text, p_date date, p_turn text, p_units int, p_note text default null) returns json
  language sql as $f$ select null::json $f$;
SQL
# Las migraciones posteriores (hotel de recogida…) sobre esa base en uso, dos veces; y después volver a aplicar disponibilidad y otra vez
# las posteriores: los archivos se pueden ejecutar en cualquier orden, sin error y sin tocar datos.
for f in "${LATER[@]}"; do quiet -f "$f"; quiet -f "$f"; done
quiet -f "$D/aplicar-control-de-disponibilidad.sql"
for f in "${LATER[@]}"; do quiet -f "$f"; done
[ "$(q -c "$NEW_OBJECTS")" = 7 ] && [ "$(q -c "$SNAP")" = "$before" ] || fail "las migraciones posteriores cambiaron datos"
[ "$(q -c "select count(*) from information_schema.columns where table_name = 'availability_bookings' and column_name = 'lodging'")" = 1 ] || fail "falta la columna del hotel de recogida"
[ "$(q -c "select string_agg(pg_get_function_identity_arguments(oid), ' | ') from pg_proc where proname = 'record_inventory_units'")" = "p_experience text, p_date date, p_turn text, p_units integer, p_note text, p_customer text" ] \
  || fail "debe quedar UNA sola función de registrar, la que recibe el nombre del cliente"
[ "$(q -c "select count(*) from information_schema.columns where table_name = 'my_inventory_movements' and column_name = 'customer_name'")" = 1 ] || fail "falta el nombre del cliente en el historial"
ok "6b. sobre la base como está en producción (sin hotel ni nombre del cliente): las migraciones posteriores (${#LATER[@]}: hotel de recogida y nombre del cliente) y volver a aplicar todo en cualquier orden, sin error, sin funciones duplicadas y sin tocar datos"

# ---------- 7. Con los datos existentes ----------
as_admin() { q -c "set role authenticated; select set_config('request.jwt.claim.sub', '$adm', true), set_config('request.jwt.claim.role', 'authenticated', true); $1" | tail -1; }
web=$(q -c "select id from bookings where source = 'web' and booking_status in ('confirmed', 'completed') and booking_status <> 'cancelled' order by date desc limit 1")
manual=$(q -c "select id from bookings where source = 'manual' and booking_status = 'confirmed' and experience_id = 'cabalgata' and start_time is null order by date desc limit 1")
# 7a. Sin capacidad configurada, todo lo de siempre funciona sobre reservas existentes.
q -c "update bookings set attendance_status = 'attended' where id = '$web'" >/dev/null
q -c "update bookings set notes = coalesce(notes, '') || ' prueba' where id = '$manual'" >/dev/null
q -c "update bookings set date = date + 1 where id = '$manual'" >/dev/null
q -c "insert into bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
      values ('cabalgata', current_date + 40, 'afternoon_1730', 'h1', 45, 0, 5850000, 1170000, 'Grupo grande', 'g@x.co', '+573', 'Hotel', 'pending_payment') returning id" >/dev/null
[ "$(as_admin "select create_manual_sale('whatsapp', 'Sin', 'Hora', '3001231234', null, 'Cabalgata', current_date + 41, null, null, null, 30, 3900000, 0, 0, null)::text")" != "" ] \
  || fail "sin capacidad, una venta manual sin hora debía funcionar como antes"
ok "7a. sin capacidad configurada: asistencia, notas, reprogramar, una reserva web de 45 y una venta manual sin hora funcionan como antes"
# 7b. El tablero cuadra con las reservas reales que ya estaban: capacidad en TODOS los horarios y se compara, horario por horario y día
#     por día (30 días atrás a 31 adelante), lo que dice el tablero contra contar las reservas directamente en la tabla.
q -c "update inventory_turns set capacity = 1000" >/dev/null
board=$(as_admin "select string_agg(k || '=' || v, ' ' order by k) from (select (s->>'experience_id') || '|' || (s->>'date') || '|' || (s->>'turn') as k,
                    ((s->>'company')::int + (s->>'held')::int)::text as v from json_array_elements(availability_board(current_date - 30, current_date + 31)->'slots') s
                    where (s->>'company')::int + (s->>'held')::int > 0) x")
direct=$(q -c "select string_agg(k || '=' || v, ' ' order by k) from (select b.experience_id || '|' || b.date || '|' || t.turn as k, sum(b.adults + b.children)::text as v
               from bookings b join inventory_turns t on t.experience_id = b.experience_id and t.active and t.turn = inventory_turn(b.experience_id, b.slot_id, b.start_time)
               where b.date between current_date - 30 and current_date + 31 and inventory_holds(b.status, b.booking_status, b.created_at) group by 1) x")
[ -n "$board" ] && [ "$board" = "$direct" ] || { echo "tablero: $board" >&2; echo "directo: $direct" >&2; fail "el tablero no cuadra con las reservas reales"; }
ok "7b. con capacidad: el tablero cuadra, horario por horario, con las reservas que ya existían ($(echo "$board" | wc -w) horarios con reservas)"
# 7c. Capacidad menor a lo ya vendido (cerrar con 0 un día que ya tiene reservas): las reservas existentes siguen funcionando; solo se
#     bloquea vender más.
read -r exp day turn existing < <(q -F ' ' -c "select b.experience_id, b.date, inventory_turn(b.experience_id, b.slot_id, b.start_time), b.id from bookings b
  join inventory_turns t on t.experience_id = b.experience_id and t.active and t.turn = inventory_turn(b.experience_id, b.slot_id, b.start_time)
  where b.booking_status in ('confirmed', 'completed') and b.date >= current_date and b.source = 'web' order by b.date limit 1")
[ -n "${existing:-}" ] || fail "no hay una reserva futura confirmada para probar el sobrecupo"
q -c "insert into inventory_overrides (experience_id, date, turn, capacity, reason) values ('$exp', '$day', '$turn', 0, 'prueba')" >/dev/null
q -c "update bookings set attendance_status = 'pending', notes = 'sigue funcionando' where id = '$existing'" >/dev/null
[ "$(as_admin "select (s->>'available') || '/' || ((s->>'over')::int > 0) from json_array_elements(availability_board('$day', '$day', '$exp')->'slots') s where s->>'turn' = '$turn'")" = "0/true" ] \
  || fail "con sobrecupo el tablero debía mostrar 0 libres y el sobrecupo aparte"
slot=$(q -c "select slot_id from bookings where id = '$existing'")
err=$(q -c "insert into bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
            values ('$exp', '$day', '$slot', 'h1', 1, 0, 130000, 26000, 'Uno más', 'u@x.co', '+573', 'Hotel', 'pending_payment')" 2>&1 || true)
echo "$err" | grep -q sold_out || fail "debía rechazar una venta nueva con sold_out: $err"
ok "7c. cerrar con 0 un día que ya tiene reservas no rompe esas reservas: muestra 0 libres + sobrecupo y solo bloquea ventas nuevas"

# ---------- 8. No depende de las migraciones de Anuncios ----------
mapfile -t BASE < <(printf '%s\n' "${BEFORE[@]}" | not_ads)
new_db "${BASE[@]}"
q -f "$D/verificar-antes-control-de-disponibilidad.sql" | grep -q '❌' && fail "sin Anuncios la verificación marcó algo"
quiet -f "$D/aplicar-control-de-disponibilidad.sql"
for f in "${LATER[@]}"; do quiet -f "$f"; done
# El buscador de hoteles del proveedor usa el catálogo de alojamientos (que ya está en BASE).
quiet -f migrations/20261222000000_hotel_names_catalog.sql
quiet -f tests/inventory_scenarios.sql | grep -q 'TODAS PASARON' || fail "sin las migraciones de Anuncios las pruebas de inventario fallan"
ok "8. se puede aplicar antes o después de las migraciones de Anuncios (no depende de ellas)"

# ---------- 9. Sin una actualización anterior, la verificación lo dice y el SQL no aplica NADA a medias ----------
mapfile -t OLD < <(printf '%s\n' "${BEFORE[@]}" | grep -v '20261118000000_whatsapp_sales_recipients' | not_ads)
new_db "${OLD[@]}"
q -f "$D/verificar-antes-control-de-disponibilidad.sql" | grep -q '❌ REVISAR|.*whatsapp_recipients' || fail "la verificación debía avisar que falta whatsapp_recipients"
q -f "$D/aplicar-control-de-disponibilidad.sql" >/dev/null 2>&1 && fail "debía fallar sin la tabla de avisos"
[ "$(q -c "$NEW_OBJECTS")" = 0 ] && [ "$(q -c "$NEW_FUNCS")" = 0 ] || fail "un error a mitad de camino dejó cosas aplicadas"
ok "9. si falta una actualización anterior, verificar-antes la señala y aplicar falla sin dejar nada a medias"

echo "=== ACTUALIZACIÓN DE UNA BASE EN USO: TODAS LAS PRUEBAS PASARON ==="
