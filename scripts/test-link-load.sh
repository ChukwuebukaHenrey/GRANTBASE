#!/usr/bin/env bash
# Measure staging /go with synthetic fixtures on an isolated PostgreSQL instance.
set -euo pipefail
cd "$(dirname "$0")/.."
mode=${1:---sql}
if (( $# > 1 )) || [[ "$mode" != --sql && "$mode" != --http && "$mode" != --http-smoke ]]; then
  echo 'Usage: bash scripts/test-link-load.sh [--sql|--http|--http-smoke]' >&2
  exit 2
fi
[[ "${PGHOST:-}" == /* && -S "$PGHOST/.s.PGSQL.${PGPORT:-5432}" ]] || { echo 'Local Unix socket required.' >&2; exit 1; }
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGDATABASE PGPASSWORD
logdir=$(mktemp -d)
export LC_ALL=C PGPASSFILE="$logdir/pgpass"
name="gb_links_${BASHPID}_${RANDOM}"
created=0
cleanup() {
  if (( created )); then dropdb -w "$name"; fi
  rm -f "$logdir"/links.* "$logdir"/summary
  rmdir "$logdir"
}
trap cleanup EXIT
createdb -w -T template0 "$name"
created=1
db() { psql -X -w -v ON_ERROR_STOP=1 -qAt -d "$name" "$@"; }
db -f db/test/00_supabase_shim.sql
for f in db/migrations/*.sql; do db -f "$f"; done
db -f db/test/25_cron_stub.sql
db -f db/staging-dispatch.sql
db -f db/staging-go.sql
sed -e '/^-- .*T05-T06 members/,$d' -e "s@'https://apply.example.org/form'@null@" db/test/10_tests.sql | db
db <<'SQL'
update public.organisation set verified_at=now() where official_domain='example.org';
create function t.check_link() returns void language plpgsql as $$
begin
  if public.staging_destination('00000000-0000-0000-0000-0000000000c1')->>'url'
     is distinct from 'https://example.org/scholarship' then raise exception 'Unexpected redirect'; end if;
  if public.staging_destination('00000000-0000-0000-0000-0000000000c2') is not null then
    raise exception 'Draft was visible';
  end if;
end $$;
grant execute on function t.check_link() to anon;
set role anon;
select t.check_link();
SQL
if [[ "$mode" == --http* ]]; then
  duration=300
  if [[ "$mode" == --http-smoke ]]; then duration=5; fi
  node tests/load/links-http.mjs "$name" "$duration"
  exit
fi
pgbench -M prepared -n -c 12 -j 2 -R 50 -T 300 -l --log-prefix="$logdir/links" -f tests/load/links.sql "$name" | tee "$logdir/summary"
awk '$1 == "number" && $3 == "failed" && $4 == "transactions:" { found = ($5 == 0) } END { exit !found }' "$logdir/summary"
# Column three includes any queueing delay with a rate-limited pgbench run.
awk '{print $3}' "$logdir"/links.* | sort -n | awk '
  $1 !~ /^[0-9]+$/ { bad=1 }
  { us[NR]=$1 }
  END { if (bad || NR < 1) exit 1
        printf "%d transactions, p95 %.2f ms, p99 %.2f ms\n", NR, us[int((NR*95+99)/100)]/1000, us[int((NR*99+99)/100)]/1000 }'
