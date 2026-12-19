#!/usr/bin/env bash
# Measure the database half of /go using synthetic fixtures and no external connections.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${PGHOST:-}" == /* && -S "$PGHOST/.s.PGSQL.${PGPORT:-5432}" ]] || { echo 'Local Unix socket required.' >&2; exit 1; }
unset PGHOSTADDR PGSERVICE PGDATABASE
name="gb_links_${BASHPID}_${RANDOM}"
createdb -T template0 "$name"
trap 'dropdb "$name"' EXIT
db() { psql -X -v ON_ERROR_STOP=1 -qAt -d "$name" "$@"; }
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
logdir=$(mktemp -d)
trap 'dropdb "$name"; find "$logdir" -maxdepth 1 -type f -name "links.*" -delete; rmdir "$logdir"' EXIT
pgbench -M prepared -n -c 12 -j 2 -R 50 -T 300 -l --log-prefix="$logdir/links" -f tests/load/links.sql "$name"
# Column three includes any queueing delay with a rate-limited pgbench run.
LC_ALL=C awk '{print $3}' "$logdir"/links.* | sort -n | awk '
  $1 !~ /^[0-9]+$/ { bad=1 }
  { us[NR]=$1 }
  END { if (bad || NR < 1) exit 1
        printf "%d transactions, p95 %.2f ms, p99 %.2f ms\n", NR, us[int((NR-1)*.95)+1]/1000, us[int((NR-1)*.99)+1]/1000 }'
