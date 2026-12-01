#!/usr/bin/env bash
# Concurrency tests against real Postgres (ADR-13): parallel dispatchers and parallel quota consumers.
set -euo pipefail
DB=${DB:-grantbase_test}
P="psql -X -q -t -A -d $DB"
$P -c "truncate public.outbox; truncate public.quota_counter;
       insert into public.subscriber(email, status, unsubscribe_token_hash)
         select 'c' || g || '@example.test', 'active', 'ch' || g from generate_series(1, 300) g on conflict do nothing;
       insert into public.outbox(channel, priority, recipient, template, dedupe_key)
         select 'email', 'P3', 'c' || g || '@example.test', 'weekly_digest', 'conc:' || g from generate_series(1, 300) g;"
# 12 dispatchers each claim up to 40 rows at the same time (480 requested > 300 available)
seq 12 | xargs -P 12 -I{} $P -c "set role service_role; select id from public.outbox_claim('email', 1000, 0, 40);" > /tmp/gb_claims.txt
total=$(grep -c . /tmp/gb_claims.txt); uniq=$(sort -u /tmp/gb_claims.txt | grep -c .)
[ "$total" = "300" ] && [ "$uniq" = "300" ] && echo "ok - C1 12 parallel dispatchers claimed 300 rows, no row twice" || { echo "FAIL C1 total=$total unique=$uniq"; exit 1; }
# 200 parallel quota consumers against a cap of 50
seq 200 | xargs -P 50 -I{} $P -c "set role service_role; select public.consume_quota('api:conc', 50);" > /tmp/gb_quota.txt
yes=$(grep -c '^t$' /tmp/gb_quota.txt); used=$($P -c "select used from public.quota_counter where key = 'api:conc'")
[ "$yes" = "50" ] && [ "$used" = "50" ] && echo "ok - C2 200 parallel consumers, exactly 50 allowed" || { echo "FAIL C2 allowed=$yes used=$used"; exit 1; }
echo "ALL CONCURRENCY TESTS PASSED"
