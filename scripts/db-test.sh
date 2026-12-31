#!/usr/bin/env bash
# Applies the Supabase test shim + all migrations to a throwaway database, then runs the SQL test suite
# and the concurrency tests. Usage: PGHOST=... PGUSER=... scripts/db-test.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${TEST_DB:-grantbase_test}
PSQL="psql -X -v ON_ERROR_STOP=1 -q"
# Match Supabase even when initdb --no-locale left the cluster at SQL_ASCII.
# Byte-wise character classes there misidentify UTF-8 punctuation as controls.
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB template template0 encoding 'UTF8'"
$PSQL -d $DB -f db/test/00_supabase_shim.sql
for f in db/migrations/*.sql; do echo "migrate: $f"; $PSQL -d $DB -f "$f"; done
echo "sql tests:"; $PSQL -d $DB -f db/test/10_tests.sql
echo "concurrency tests:"; DB=$DB bash db/test/20_concurrency.sh

echo "== cron schedule (stubbed pg_cron/pg_net/vault)"
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/25_cron_stub.sql
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f db/cron.sql > /dev/null
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f db/cron.sql > /dev/null   # idempotent
psql -v ON_ERROR_STOP=1 -qtA -d "$DB" -c "select count(*) from cron.jobs" | grep -qx 7
psql -v ON_ERROR_STOP=1 -qtA -d "$DB" <<'SQL'
do $$ declare j record; begin
  for j in select * from cron.jobs loop execute j.command; end loop;   -- every job command runs against the real schema
  raise notice 'ok - CR1 all 7 scheduled commands execute';
end $$;
SQL
echo "ALL CRON TESTS PASSED"

echo "== index usage"
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/30_explain.sql

echo "== sources, re-check queue, duplicate candidates"
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/40_sources.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/50_integrity.sql

echo "== lifecycle, notifications and privacy (0008)"
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/60_lifecycle.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/70_prelaunch.sql

psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/80_source_collection.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/96_registration_dates.sql

psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/90_google_signup.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/95_staging_dispatch.sql

psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/97_editor_draft.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/98_editor_eligibility.sql

psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/99_delivery_guards.sql

psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/101_member_export.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/102_health.sql

psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/103_eligibility_review_recovery.sql

psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/104_email_unsubscribe.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/105_staging_digest.sql
DB="$DB" bash db/test/106_consent_order.sh
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/107_editorial_integrity.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/108_unsubscribe_handoff.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/109_subscription_quota.sql
DB="$DB" bash db/test/109_subscription_quota.sh
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/110_fixture_guard.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/111_shared_hosts.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/112_rpc_boundaries.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/113_staging_link_checks.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/114_staging_daily_review.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/115_staging_operations.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/116_staging_daily_digest.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/117_staging_watchdog_alerts.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/118_staging_api_sources.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/119_staging_email_context.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/120_staging_go.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/121_daily_preview.sql

psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/122_delivery_budget.sql
DB="$DB" bash db/test/123_delivery_race.sh
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/124_cycle_routes.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/125_scholarship_approval.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/126_digest_rotation.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/127_automation.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/128_staging_research.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/129_usage.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/130_telegram_intake.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/131_prose_approval.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/132_owner_sources.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/133_owner_alternatives.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/134_intake_discovery.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/135_research_intake.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/136_verified_path.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/137_active_catalogue.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/138_public_evidence.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/139_telegram_cycle_review.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/140_listing_feedback.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/141_review_steps.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/142_review_preparation.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/143_publish_reviewed.sql
psql -X -v ON_ERROR_STOP=1 -q -d "$DB" -f db/test/144_review_inbox.sql
