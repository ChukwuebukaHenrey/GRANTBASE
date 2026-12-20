#!/usr/bin/env bash
# Run only in the throwaway database created by scripts/db-test.sh.
set -euo pipefail
psql_args=(-X -qAt -v ON_ERROR_STOP=1 -d "${DB:-grantbase_test}")
run=$(psql "${psql_args[@]}" -c "select left(replace(gen_random_uuid()::text, '-', ''), 12)")
group="signup_quota_$run"
shared="$run-shared"
first="$run-first"
second="$run-second"
gmail="quota$run@gmail.com"
alias="quota.$run+digest@googlemail.com"
address_a="quota-$run-a@example.invalid"
address_b="quota-$run-b@example.invalid"
recipients="'$gmail','$alias','$address_a','$address_b'"
scratch=$(mktemp -d)
cleanup() {
  psql "${psql_args[@]}" -c "with removed as (
    delete from public.outbox where template = 'subscribe_confirm' and recipient in ($recipients) returning id
  ) update public.quota_counter set used = greatest(0, used - (select count(*) from removed))
    where key = 'confirm_mail' and period_start = (now() at time zone 'Africa/Lagos')::date;
  delete from public.subscriber where email in ($recipients);
  delete from public.subscribe_request_log where ip_hash in ('$shared','$first','$second');"
  rm -f "$scratch/ready" "$scratch/receipts"
  rmdir "$scratch"
}
trap cleanup EXIT

psql "${psql_args[@]}" -c "insert into public.quota_counter(key, period_start, cap)
    values ('confirm_mail', (now() at time zone 'Africa/Lagos')::date, 100) on conflict do nothing;
  insert into public.subscribe_request_log(email_hash, ip_hash, queued)
    select app.sha256_hex('$shared:' || i), '$shared', true from generate_series(1, 9) i;"

# Hold the global quota row until all clients are waiting. Each request races
# either for its network's final slot or for the first slot for a mailbox.
psql "${psql_args[@]}" >/dev/null <<SQL &
begin;
set local statement_timeout = '10s';
select * from public.quota_counter where key = 'confirm_mail' and period_start = (now() at time zone 'Africa/Lagos')::date for update;
\! touch "$scratch/ready"
do \$\$ begin
  loop
    perform pg_stat_clear_snapshot();
    exit when (select count(*) from pg_stat_activity where datname = current_database()
               and application_name = '$group' and wait_event_type = 'Lock') = 4;
    perform pg_sleep(0.02);
  end loop;
end \$\$;
commit;
SQL
gate=$!
until [[ -e "$scratch/ready" ]]; do kill -0 "$gate"; sleep 0.02; done

request() {
  PGAPPNAME="$group" psql "${psql_args[@]}" -c "set statement_timeout = '12s'; set role service_role;
    select public.subscribe_request('$1','{digest_email}','v1','$2','$1-confirm','$1-unsubscribe') ->> 'status';"
}
request "$address_a" "$shared" >> "$scratch/receipts" & p1=$!
request "$address_b" "$shared" >> "$scratch/receipts" & p2=$!
request "$gmail" "$first" >> "$scratch/receipts" & p3=$!
request "$alias" "$second" >> "$scratch/receipts" & p4=$!
failed=0
for pid in "$gate" "$p1" "$p2" "$p3" "$p4"; do
  wait "$pid" || failed=1
done
if ((failed != 0)); then echo 'FAIL SQ06 concurrent quota requests did not all complete'; exit 1; fi

quota=$(psql "${psql_args[@]}" -c "select count(*) filter (where ip_hash = '$shared' and queued),
    count(*) filter (where ip_hash in ('$first','$second') and queued),
    (select count(*) from public.outbox where template = 'subscribe_confirm' and recipient in ($recipients))
  from public.subscribe_request_log where ip_hash in ('$shared','$first','$second');")
[[ "$quota" == '10|1|2' && $(grep -c '^pending_confirmation$' "$scratch/receipts") == 4 ]] ||
  { echo "FAIL SQ06 unexpected mailbox or network quota: $quota"; exit 1; }
echo 'ok - SQ06 simultaneous requests share mailbox and network limits and keep the same acknowledgment'
