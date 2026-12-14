#!/usr/bin/env bash
# Prueba del control de disponibilidad sobre una base EN USO (como producción). La usa run.sh: DB=<base> inventory_upgrade.sh
# Parasail Cartagena se instala con las migraciones (supabase/migrations): no hay scripts para pegar en el panel de Supabase como en el
# panel original (verificar-antes / probar / aplicar / revertir), así que esos pasos ya no existen y aquí se prueban las migraciones mismas.
#   1. Base con TODAS las migraciones y llena de datos reales de los demás escenarios (reservas web y manuales, pagos, reembolsos,
#      cierres de mes, liquidaciones, potenciales, usuarios de varios roles…).
#   2. Volver a aplicar el control de disponibilidad y sus migraciones posteriores (dos veces) → no cambia ni un dato existente.
#   7. Con los datos existentes y sin capacidad: todo funciona como antes. Con capacidad: el tablero cuadra con las reservas reales.
#   8. Las migraciones se aplican sin las de Anuncios y las pruebas de inventario pasan (no depende de ellas).
#   9. Si falta una migración anterior, la del control de disponibilidad falla sin dejar nada a medias (corre en una transacción).
set -euo pipefail
cd "$(dirname "$0")/.."
export PGTZ=America/Bogota
DB=${DB:-parasail_upgrade}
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

# ---------- 1. Base en uso: todas las migraciones + datos de los demás escenarios ----------
# ALL: todas las migraciones, en orden (como una instalación nueva de Parasail). AVAIL: el control de disponibilidad (20261208000000) y
# sus migraciones posteriores (hotel de recogida, nombre del cliente…), que se vuelven a aplicar sobre la base en uso.
mapfile -t ALL < <(ls migrations/*.sql)
mapfile -t LATER < <(ls migrations/*.sql | grep '_availability_' | grep -v '20261208000000_availability_control')
AVAIL=(migrations/20261208000000_availability_control.sql "${LATER[@]}")
# Migraciones de Anuncios (los pasos 8 y 9 arman la base SIN ellas): por su nombre o por su encabezado «-- Anuncios ·», porque no todas
# llevan «ads» en el nombre (p. ej. 20270207000001_lead_origin_label, que agrega una columna a superchat_leads).
mapfile -t ADS < <({ ls migrations/*.sql | grep -E 'announcements_kpis|ad_attribution|_ads_'; grep -l '^-- Anuncios ·' migrations/*.sql; } | sort -u)
not_ads() { grep -v -x -F -f <(printf '%s\n' "${ADS[@]}"); }
new_db "${ALL[@]}"
for s in admin_scenarios booking_time_scenarios booking_people_scenarios booking_document_scenarios manual_sale_infants_scenarios \
         booking_leads_scenarios prospects_scenarios prospect_reminder_scenarios ad_attribution_scenarios; do
  quiet -f "tests/$s.sql" >/dev/null
done
[ "$(q -c "select count(*) >= 40 and count(*) filter (where source = 'manual' and start_time is null) > 0 and count(*) filter (where booking_status = 'cancelled') > 0 from bookings")" = t ] \
  || fail "la base de prueba no tiene datos variados"
[ "$(q -c "select count(distinct role) >= 4 from staff")" = t ] && [ "$(q -c "select count(*) > 0 from month_closings")" = t ] || fail "faltan usuarios o cierres"
[ "$(q -c "$NEW_OBJECTS")" = 7 ] || fail "la instalación no creó las 7 tablas/vistas del control de disponibilidad"
ok "1. base en uso: $(q -c "select count(*) from bookings") reservas, $(q -c "select count(*) from payments") pagos, $(q -c "select count(*) from staff") usuarios, $(q -c "select count(*) from month_closings") cierres"
before=$(q -c "$SNAP")

# ---------- 2. Volver a aplicar el control de disponibilidad sobre la base en uso (dos veces) ----------
for f in "${AVAIL[@]}"; do quiet -f "$f"; done
[ "$(q -c "$NEW_OBJECTS")" = 7 ] || fail "volver a aplicar dejó de tener las 7 tablas/vistas"
[ "$(q -c "$SNAP")" = "$before" ] || { echo "antes:   $before" >&2; echo "después: $(q -c "$SNAP")" >&2; fail "volver a aplicar cambió datos existentes"; }
for f in "${AVAIL[@]}"; do quiet -f "$f"; done
[ "$(q -c "$NEW_OBJECTS")" = 7 ] && [ "$(q -c "$SNAP")" = "$before" ] || fail "aplicar por tercera vez falló o cambió datos"
[ "$(q -c "select count(*) from pg_trigger where tgname = 'bookings_zz_inventory_guard_t'")" = 1 ] || fail "falta (o se duplicó) el disparador del inventario"
[ "$(q -c "select string_agg(pg_get_function_identity_arguments(oid), ' | ') from pg_proc where proname = 'record_inventory_units'")" = "p_experience text, p_date date, p_turn text, p_units integer, p_note text, p_customer text" ] \
  || fail "debe quedar UNA sola función de registrar, la que recibe el nombre del cliente"
ok "2. volver a aplicar el control de disponibilidad y sus ${#LATER[@]} migraciones posteriores, dos veces: sin error, sin duplicados y sin tocar datos (reservas, pagos, usuarios, cierres, auditoría…)"

adm=$(q -c "select user_id from staff where role = 'admin' and active limit 1")

# ---------- 7. Con los datos existentes ----------
as_admin() { q -c "set role authenticated; select set_config('request.jwt.claim.sub', '$adm', true), set_config('request.jwt.claim.role', 'authenticated', true); $1" | tail -1; }
web=$(q -c "select id from bookings where source = 'web' and booking_status in ('confirmed', 'completed') and booking_status <> 'cancelled' order by date desc limit 1")
manual=$(q -c "select id from bookings where source = 'manual' and booking_status = 'confirmed' and experience_id = 'parasail' and start_time is null order by date desc limit 1")
[ -n "$web" ] && [ -n "$manual" ] || fail "faltan una reserva web confirmada y una venta manual de parasail sin hora en los datos"
# 7a. Sin capacidad configurada, todo lo de siempre funciona sobre reservas existentes.
q -c "update bookings set attendance_status = 'attended' where id = '$web'" >/dev/null
q -c "update bookings set notes = coalesce(notes, '') || ' prueba' where id = '$manual'" >/dev/null
q -c "update bookings set date = date + 1 where id = '$manual'" >/dev/null
q -c "insert into bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
      values ('parasail', current_date + 40, 'afternoon_1730', 'h1', 45, 0, 5850000, 1170000, 'Grupo grande', 'g@x.co', '+573', 'Hotel', 'pending_payment') returning id" >/dev/null
[ "$(as_admin "select create_manual_sale('whatsapp', 'Sin', 'Hora', '3001231234', null, 'Parasail', current_date + 41, null, null, null, 30, 3900000, 0, 0, null)::text")" != "" ] \
  || fail "sin capacidad, una venta manual sin hora debía funcionar como antes"
ok "7a. sin capacidad configurada: asistencia, notas, reprogramar, una reserva web de 45 y una venta manual sin hora funcionan como antes"
# 7b. El tablero cuadra con las reservas reales que ya estaban: se configura capacidad y se compara, horario por horario y día por día
#     (30 días atrás a 31 adelante), lo que dice el tablero contra contar las reservas directamente en la tabla.
#     Parasail trae sus 4 salidas reales SIN cupo (no se inventa la capacidad). Aquí se dejan en un solo horario activo: así todas las
#     reservas de parasail (web y manuales, tengan la hora que tengan) cuentan en él.
[ "$(q -c "select string_agg(turn || '=' || coalesce(capacity::text, 'sin cupo') || '/' || active, ' ' order by turn) from inventory_turns")" = "09:00=sin cupo/true 11:00=sin cupo/true 14:00=sin cupo/true 16:00=sin cupo/true" ] \
  || fail "Parasail debía traer sus 4 salidas sin cupo"
q -c "delete from inventory_turns where experience_id = 'parasail'" >/dev/null
q -c "insert into inventory_turns (experience_id, turn, capacity) values ('parasail', '17:30', 1000)" >/dev/null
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
mapfile -t BASE < <(printf '%s\n' "${ALL[@]}" | not_ads)
new_db "${BASE[@]}"
[ "$(q -c "$NEW_OBJECTS")" = 7 ] || fail "sin Anuncios no se creó el control de disponibilidad"
quiet -f tests/inventory_scenarios.sql | grep -q 'TODAS PASARON' || fail "sin las migraciones de Anuncios las pruebas de inventario fallan"
ok "8. sin las ${#ADS[@]} migraciones de Anuncios, el control de disponibilidad se instala y sus pruebas pasan (no depende de ellas)"

# ---------- 9. Sin una migración anterior, la del control de disponibilidad no aplica NADA a medias ----------
# Base: lo que había ANTES del control de disponibilidad (migraciones anteriores a 20261208000000) sin la tabla de avisos de WhatsApp.
mapfile -t OLD < <(ls migrations/*.sql | awk -F/ '$2 < "20261208000000"' | grep -v '20261118000000_whatsapp_sales_recipients' | not_ads)
new_db "${OLD[@]}"
[ "$(q -c "select to_regclass('public.whatsapp_recipients') is null")" = t ] || fail "la base del paso 9 no debía tener whatsapp_recipients"
q -f migrations/20261208000000_availability_control.sql >/dev/null 2>&1 && fail "debía fallar sin la tabla de avisos"
[ "$(q -c "$NEW_OBJECTS")" = 0 ] && [ "$(q -c "$NEW_FUNCS")" = 0 ] || fail "un error a mitad de camino dejó cosas aplicadas"
[ "$(q -c "select count(*) from pg_trigger where tgname = 'bookings_zz_inventory_guard_t'")" = 0 ] || fail "un error a mitad de camino dejó el disparador"
ok "9. si falta una migración anterior, la del control de disponibilidad falla sin dejar nada a medias"
psql -q -c "drop database if exists $DB" postgres

echo "=== ACTUALIZACIÓN DE UNA BASE EN USO: TODAS LAS PRUEBAS PASARON ==="
