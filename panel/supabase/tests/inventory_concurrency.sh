#!/usr/bin/env bash
# Prueba de CONCURRENCIA del inventario contra Postgres real: muchas ventas a la vez, desde conexiones distintas, por los últimos cupos.
# La usa run.sh con una base ya migrada: inventory_concurrency.sh <base>
# Parasail, un solo horario (17:30) con capacidad 5; 12 reservas web + 8 reportes de proveedor de 1 cupo cada uno, todos al mismo tiempo (cada uno en su transacción, con una
# pausa dentro para forzar que se crucen). Deben entrar EXACTAMENTE 5 y el resto recibir sold_out; nunca disponibilidad negativa.
set -euo pipefail
db="$1"
run() { psql -qtA -v ON_ERROR_STOP=1 -d "$db" "$@"; }

prov='ec000000-0000-0000-0000-000000000001'
admin='ec000000-0000-0000-0000-000000000002'
run <<SQL
insert into auth.users (id, email) values ('$prov', 'conc-prov@x.co'), ('$admin', 'conc-admin@x.co');
insert into staff (user_id, role, full_name) values ('$prov', 'availability', 'Proveedor Concurrente'), ('$admin', 'admin', 'Admin Concurrente');
insert into staff_products (user_id, experience_id) values ('$prov', 'parasail');
-- La base trae las 4 salidas reales de Parasail (sin cupo): la prueba deja una sola, la de 17:30.
delete from inventory_turns where experience_id = 'parasail';
insert into inventory_turns (experience_id, turn, capacity) values ('parasail', '17:30', 5)
  on conflict (experience_id, turn) do update set capacity = 5, active = true;
SQL

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for i in $(seq 1 12); do
  ( psql -qtA -d "$db" >"$tmp/web$i" 2>&1 <<SQL
begin;
insert into bookings (experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging, status)
values ('parasail', current_date + 30, 'afternoon_1730', 'h2', 1, 0, 210000, 42000, 'Concurrente $i', 'c$i@x.co', '+5730000$i', 'Hotel', 'pending_payment');
select pg_sleep(0.3);
commit;
SQL
  ) &
done
for i in $(seq 1 8); do
  ( psql -qtA -d "$db" >"$tmp/prov$i" 2>&1 <<SQL
begin;
select set_config('request.jwt.claim.sub', '$prov', true), set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select record_inventory_units('parasail', current_date + 30, null, 1);
select pg_sleep(0.3);
commit;
SQL
  ) &
done
wait

ok_web=$(grep -L "sold_out" "$tmp"/web* | wc -l)
ok_prov=$(grep -L "sold_out" "$tmp"/prov* | wc -l)
sold_out=$(grep -l "sold_out" "$tmp"/* | wc -l)
other=$(grep -L "sold_out" "$tmp"/* | xargs -r grep -l "ERROR" | wc -l || true)
used=$(run -c "select (select coalesce(sum(adults + children), 0) from bookings where experience_id = 'parasail' and date = current_date + 30)
                     + (select coalesce(sum(units), 0) from inventory_movements where experience_id = 'parasail' and activity_date = current_date + 30)")
web_seen=$(run -c "select (public_availability('parasail', current_date + 30, current_date + 30) -> (current_date + 30)::text ->> '17:30')")

echo "concurrencia: entraron $ok_web reservas web + $ok_prov reportes de proveedor; $sold_out rechazados con sold_out; otros errores: $other; ocupados: $used; la web ve: $web_seen"
if [ "$((ok_web + ok_prov))" -ne 5 ] || [ "$used" -ne 5 ] || [ "$sold_out" -ne 15 ] || [ "$other" -ne 0 ] || [ "$web_seen" -ne 0 ]; then
  echo "FALLÓ: la concurrencia permitió sobreventa o falló de otra forma" >&2
  for f in "$tmp"/*; do echo "--- $f"; cat "$f"; done >&2
  exit 1
fi
echo "ok  P4-concurrencia. 20 ventas simultáneas por 5 cupos: entran exactamente 5, sin sobreventa ni disponibilidad negativa"
