#!/usr/bin/env bash
# Test fixtures only. Pipe the dump directly into a new, disposable local DB.
set -euo pipefail
case "${PGHOST:-}" in ''|localhost|127.0.0.1|/*) ;; *) echo 'Local Postgres required' >&2; exit 1;; esac
unset PGHOSTADDR PGSERVICE
source_db=${TEST_DB:-grantbase_test}
target="grantbase_drill_${BASHPID}_${RANDOM}"
sql() { psql -X -v ON_ERROR_STOP=1 -qAt -d "$1" -c "$2"; }
[[ "$(sql "$source_db" "select to_regprocedure('t.ok(boolean,text)') is not null and to_regclass('cron.jobs') is not null")" == t ]] ||
  { echo 'Run npm run test:db first' >&2; exit 1; }
snapshot() {
  sql "$1" "set timezone='UTC';
    select count(*), md5(string_agg(to_jsonb(c)::text,',' order by id)) from public.cycle c;
    select count(*) from public.publication_version;
    select count(*) from public.member;
    select count(*) from public.outbox;
    select count(*) from cron.jobs;
    set role anon;
    select count(*), md5(string_agg(doc::text,',' order by version_id)) from public.v_public_cycle;"
}
before=$(snapshot "$source_db")
[[ "$before" =~ ^[1-9] ]] || { echo 'Empty fixture catalogue' >&2; exit 1; }
createdb -T template0 "$target"
trap 'dropdb "$target"' EXIT
pg_dump -Fc "$source_db" | pg_restore --exit-on-error --single-transaction -d "$target"
diff -u <(echo "$before") <(snapshot "$target")
echo "Restored and matched ${before%%|*} fixture cycles, publications, members, outbox, cron jobs and anonymous catalogue."
