#!/usr/bin/env bash
# Concurrency tests against real Postgres (ADR-13): dispatchers, quota consumers and reports.
set -euo pipefail
DB=${DB:-grantbase_test}
P="psql -X -v ON_ERROR_STOP=1 -q -t -A -d $DB"
scratch=$(mktemp -d)
trap 'rm -f "$scratch"/{claims,quota,locked,a1,a2,b}; rmdir "$scratch"' EXIT
$P -c "truncate public.outbox; truncate public.quota_counter;
       insert into public.subscriber(email, status, unsubscribe_token_hash)
         select 'c' || g || '@example.test', 'active', 'ch' || g from generate_series(1, 300) g on conflict do nothing;
       insert into public.outbox(channel, priority, recipient, template, dedupe_key)
         select 'email', 'P3', 'c' || g || '@example.test', 'weekly_digest', 'conc:' || g from generate_series(1, 300) g;"
# 12 dispatchers each claim up to 40 rows at the same time (480 requested > 300 available)
seq 12 | xargs -P 12 -I{} $P -c "set role service_role; select id from public.outbox_claim('email', 1000, 0, 40);" > "$scratch/claims"
total=$(grep -c . "$scratch/claims"); uniq=$(sort -u "$scratch/claims" | grep -c .)
[ "$total" = "300" ] && [ "$uniq" = "300" ] && echo "ok - C1 12 parallel dispatchers claimed 300 rows, no row twice" || { echo "FAIL C1 total=$total unique=$uniq"; exit 1; }
# 200 parallel quota consumers against a cap of 50
seq 200 | xargs -P 50 -I{} $P -c "set role service_role; select public.consume_quota('api:conc', 50);" > "$scratch/quota"
yes=$(grep -c '^t$' "$scratch/quota"); used=$($P -c "select used from public.quota_counter where key = 'api:conc'")
[ "$yes" = "50" ] && [ "$used" = "50" ] && echo "ok - C2 200 parallel consumers, exactly 50 allowed" || { echo "FAIL C2 allowed=$yes used=$used"; exit 1; }
# Force three overlapping requests for T23b's published listing. Before 0019
# all three could pass the duplicate check and then wait at the foreign key.
# Hold the parent row until all sessions are waiting, without guessing timing.
cycle=00000000-0000-0000-0000-0000000000c4
group=report_test_$$
$P >/dev/null <<SQL &
begin;
set local statement_timeout = '10s';
select id from public.cycle where id = '$cycle' for update;
\! touch "$scratch/locked"
do \$\$ begin
  loop
    perform pg_stat_clear_snapshot();
    exit when (select count(*) from pg_stat_activity
               where datname = current_database() and application_name = '$group' and wait_event_type = 'Lock') = 3;
    perform pg_sleep(0.02);
  end loop;
end \$\$;
commit;
SQL
gate=$!
until [[ -e "$scratch/locked" ]]; do kill -0 "$gate"; sleep 0.02; done
clients=()
for request in a1 a2 b; do
  PGAPPNAME=$group $P -c "set role service_role;
      select public.submit_report('$cycle','scam','fixture','net-${request:0:1}')->>'status';" > "$scratch/$request" &
  clients+=("$!")
done
wait "$gate"
for client in "${clients[@]}"; do wait "$client"; done
results=$(sort "$scratch"/{a1,a2,b} | paste -sd, -)
state=$($P -c "select status, (select count(*) from public.report where cycle_id = '$cycle'),
  exists (select 1 from public.edge_blocklist where cycle_id = '$cycle' and reason = 'reports:scam')
  from public.cycle where id = '$cycle'")
[[ "$results" = "duplicate,received,received" && "$state" = "quarantined|2|t" ]] ||
  { echo "FAIL C3 responses=$results state=$state"; exit 1; }
echo "ok - C3 concurrent repeat report deduplicated and two distinct reports quarantine and block the listing"
$P -c "select app.set_status('$cycle','published');
       delete from public.edge_blocklist where cycle_id = '$cycle';
       delete from public.report where cycle_id = '$cycle' and reporter_hash in ('net-a','net-b');" > /dev/null
echo "ALL CONCURRENCY TESTS PASSED"
