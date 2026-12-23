#!/usr/bin/env bash
# Pruebas de la base: necesita un Postgres local (PGHOST/PGPORT/PGUSER) con permiso para crear bases.
#   PGHOST=/tmp PGPORT=5433 PGUSER=pgtest supabase/tests/run.sh
# Cada archivo de escenarios corre en una base RECIÉN creada (stub de Supabase + todas las migraciones): así un escenario no
# depende de los datos de otro (varios crean cuentas con los mismos ids de prueba).
set -euo pipefail
cd "$(dirname "$0")/.."
# El sistema cuenta los días en hora de Colombia: las pruebas también (si no, de 7 p. m. a medianoche el «hoy» de la base ya es mañana).
export PGTZ=America/Bogota
DB=parasail_test

fresh_db() {
  psql -q -c "drop database if exists $DB" postgres
  psql -q -c "create database $DB" postgres
  for f in tests/00_supabase_stub.sql migrations/*.sql; do
    psql -qtA -v ON_ERROR_STOP=1 -d "$DB" -f "$f" 2>&1 | { grep -v '^$' | grep -v 'NOTICE:.*does not exist, skipping' || true; }
  done
}

for s in tests/admin_scenarios.sql tests/announcements_kpis_scenarios.sql tests/ad_attribution_scenarios.sql tests/ads_dashboard_scenarios.sql tests/ads_leads_scenarios.sql tests/ads_changelog_scenarios.sql tests/ads_title_codes_scenarios.sql tests/ads_sale_marks_scenarios.sql tests/sale_origin_scenarios.sql tests/lead_origin_scenarios.sql tests/sales_recipients_scenarios.sql tests/booking_time_scenarios.sql tests/parasail_horarios_scenarios.sql tests/booking_people_scenarios.sql tests/booking_document_scenarios.sql tests/manual_sale_infants_scenarios.sql tests/ops_summary_product_scenarios.sql tests/booking_leads_scenarios.sql tests/prospects_scenarios.sql tests/prospect_reminder_scenarios.sql tests/prospects_v2_scenarios.sql tests/prospect_sale_scenarios.sql tests/customers_scenarios.sql tests/delete_customer_scenarios.sql tests/pending_marks_scenarios.sql tests/customer_trips_scenarios.sql tests/auto_cross_sell_scenarios.sql tests/crm_funnel_scenarios.sql tests/crm_today_scenarios.sql tests/quote_wa_username_scenarios.sql tests/reviews_scenarios.sql tests/advisor_commissions_scenarios.sql tests/referrals_scenarios.sql tests/auto_rebuy_scenarios.sql tests/ai_assistant_scenarios.sql tests/prospect_owner_superchat_scenarios.sql tests/copilot_superchat_card_scenarios.sql tests/craby_actions_scenarios.sql tests/craby_telegram_scenarios.sql tests/craby_whatsapp_scenarios.sql tests/craby_sale_report_scenarios.sql tests/craby_stage3_scenarios.sql tests/onsite_sales_scenarios.sql tests/roles_seller_operations_scenarios.sql tests/inventory_scenarios.sql tests/driver_scenarios.sql tests/lodgings_scenarios.sql tests/availability_levels_scenarios.sql tests/custom_reports_scenarios.sql tests/campaigns_scenarios.sql tests/quotes_scenarios.sql tests/quote_renew_scenarios.sql tests/product_provider_net_scenarios.sql tests/delete_rules_scenarios.sql tests/owner_payments_scenarios.sql tests/chat_radar_scenarios.sql tests/booking_lodging_scenarios.sql tests/transfer_provider_money_scenarios.sql tests/payment_gateways_scenarios.sql tests/settlement_review_scenarios.sql tests/settle_one_booking_scenarios.sql tests/unpaid_balance_provider_scenarios.sql tests/payment_correction_scenarios.sql tests/payment_receipts_scenarios.sql; do
  echo "=== $s"
  fresh_db
  psql -qtA -v ON_ERROR_STOP=1 -d "$DB" -f "$s" 2>&1 | { grep -v '^$' | grep -v 'NOTICE:.*does not exist, skipping' || true; }
done

echo "=== tests/inventory_concurrency.sh"
fresh_db
tests/inventory_concurrency.sh "$DB"
echo "=== tests/inventory_upgrade.sh"
DB=parasail_upgrade tests/inventory_upgrade.sh
echo '=== TODAS LAS PRUEBAS DE BASE DE DATOS TERMINARON ==='
