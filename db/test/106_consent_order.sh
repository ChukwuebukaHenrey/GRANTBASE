#!/usr/bin/env bash
# Run only in the throwaway database created by scripts/db-test.sh.
# An uncommitted first grant must be visible to a racing provider opt-out
# once the provider acquires the member lock. Never guess the overlap by sleeping.
set -euo pipefail
psql_args=(-X -qAt -v ON_ERROR_STOP=1 -d "${DB:-grantbase_test}")
member=$(psql "${psql_args[@]}" -c 'select gen_random_uuid()')
address="order-$member@example.invalid"
callback="consent_callback_$$"
scratch=$(mktemp -d)
cleanup() {
  psql "${psql_args[@]}" -c "delete from public.consent where subject_type = 'member' and subject_id = '$member';
    delete from auth.users where id = '$member' and email = '$address';"
  rm -f "$scratch/event" "$scratch/result"
  rmdir "$scratch"
}
trap cleanup EXIT
psql "${psql_args[@]}" -c "insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at)
  values ('$member', '$address', '{\"is_adult\":true}', now());"

# Use the exact same second as the grant. The callback must win this tie.
psql "${psql_args[@]}" >/dev/null <<SQL &
begin;
set local statement_timeout = '10s';
set local role authenticated;
set local request.jwt.claim.sub = '$member';
select public.set_reminder_consent(true, 'v1');
reset role;
select date_trunc('second', now()) \g $scratch/event
do \$\$ begin
  loop
    perform pg_stat_clear_snapshot();
    exit when exists (select 1 from pg_stat_activity where datname = current_database()
      and application_name = '$callback' and pg_backend_pid() = any(pg_blocking_pids(pid)));
    perform pg_sleep(0.02);
  end loop;
end \$\$;
commit;
SQL
grant_pid=$!
until [[ -s "$scratch/event" ]]; do kill -0 "$grant_pid"; sleep 0.02; done
event=$(cat "$scratch/event")
PGAPPNAME="$callback" psql "${psql_args[@]}" -c "set role service_role;
  select public.record_email_unsubscribe('$address', '$event');" > "$scratch/result"
wait "$grant_pid"
state=$(psql "${psql_args[@]}" -c "set role service_role;
  select public.record_email_unsubscribe('$address', '$event');
  reset role;
  select string_agg(source || '=' || granted, ',' order by at, id)
    from public.consent where subject_type = 'member' and subject_id = '$member' and purpose = 'reminder_email';")
[[ $(cat "$scratch/result") == t && "$state" == $'f\naccount_settings=true,brevo_webhook=false' ]] ||
  { echo "FAIL CO01 expected one grant and one withdrawal, got $state"; exit 1; }
echo 'ok - CO01 a concurrent provider withdrawal waits for the first grant, wins a tie and stays idempotent'

# The provider reports whole seconds. Make the next choice unambiguously later.
psql "${psql_args[@]}" -c "select pg_sleep(greatest(0, extract(epoch from
  (timestamptz '$event' + interval '1 second' - clock_timestamp()))));" >/dev/null
state=$(psql "${psql_args[@]}" <<SQL
set role authenticated;
set request.jwt.claim.sub = '$member';
select public.set_reminder_consent(true, 'v2') \g /dev/null
set role service_role;
select public.record_email_unsubscribe('$address', '$event');
set role authenticated;
select public.my_settings() ->> 'reminders';
SQL
)
[[ "$state" == $'f\ntrue' ]] || { echo "FAIL CO02 expected a preserved re-grant, got $state"; exit 1; }
echo 'ok - CO02 a replay cannot revoke a later explicit reminder grant'
