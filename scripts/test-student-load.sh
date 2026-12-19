#!/usr/bin/env bash
# Isolated PostgreSQL drill. No network, external identities, mail or production data.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${PGHOST:-}" == /* && -S "$PGHOST/.s.PGSQL.${PGPORT:-5432}" ]] || { echo 'Set PGHOST to a local PostgreSQL socket directory.' >&2; exit 1; }
unset PGHOSTADDR PGSERVICE PGDATABASE
target="grantbase_rehearsal_${BASHPID}_${RANDOM}"
createdb -T template0 "$target"
trap 'dropdb "$target"' EXIT
db() { psql -X -v ON_ERROR_STOP=1 -qAt -d "$target" "$@"; }
db -f db/test/00_supabase_shim.sql
for f in db/migrations/*.sql; do db -f "$f"; done
# Create one published example using the same editor and publication paths as the SQL suite.
sed '/^-- .*T05-T06 members/,$d' db/test/10_tests.sql | db
[[ "$(db -c "select count(*) from public.v_public_cycle where status='published'")" = 1 ]]
export PGOPTIONS='-c client_min_messages=warning'
pgbench -M extended -n -c 25 -j 4 -t 40 -f tests/load/student.sql "$target"
db <<'SQL'
select t.ok((select count(*)=1000 and count(distinct member_id)=1000 and bool_and(application_stage='preparing') from public.save), 'all unique saves');
select public.plan_reminders(now()+interval '13 days 1 minute');
select public.plan_reminders(now()+interval '13 days 1 minute');
select t.ok((select count(*)=1000 and count(distinct member_id)=1000 from public.outbox where template='deadline_reminder'), '1000 reminders, no duplicates');
SQL
echo 'PASS 1000 synthetic members, 1000 private saves, 1000 queued reminders. No mail sent.'
