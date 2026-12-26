#!/usr/bin/env bash
# Disposable local test clone. Hold the common reservation lock until both
# independent dispatchers are waiting, then commit a completion before they read.
set -euo pipefail
clone="gb_delivery_$$"
scratch=$(mktemp -d)
createdb -T "${DB:?test database required}" "$clone"
trap 'dropdb "$clone"; rm -f "$scratch"/{ready,a,b}; rmdir "$scratch"' EXIT
psql_args=(-X -qAt -v ON_ERROR_STOP=1 -d "$clone")
psql "${psql_args[@]}" >/dev/null <<'SQL'
\i db/staging-dispatch.sql
\i db/staging-reminder-delivery.sql
\i db/staging-digest-delivery.sql
\i db/staging-daily-digest.sql
\i db/staging-digest-delivery.sql
truncate public.outbox, app.direct_email_charge;
update app.staging_mail_controls set digest_enabled=true where singleton;
insert into public.subscriber(email,status,confirmed_at,unsubscribe_token_hash)
select 'race-'||i||'@example.invalid','active',now(),app.sha256_hex('race:'||i) from generate_series(1,2) i;
insert into public.consent(subject_type,subject_id,purpose,granted,text_version,source)
select 'subscriber',id,'digest_email',true,'digest-daily-v1','double_opt_in'
from public.subscriber where email in ('race-1@example.invalid','race-2@example.invalid');
with k as (select to_char(now() at time zone 'Africa/Lagos','YYYY-MM-DD') as d)
insert into public.outbox(channel,priority,template,recipient,dedupe_key,payload)
select 'email','P3','daily_digest',s.email,'daily:'||s.id||':'||k.d,jsonb_build_object('day',k.d)
  from public.subscriber s cross join k where s.email in ('race-1@example.invalid','race-2@example.invalid');
insert into public.outbox(channel,priority,template,recipient,dedupe_key,status,claimed_at,handed_at)
values ('email','P1','deadline_reminder','urgent@example.invalid','inflight','sending',now(),now());
SQL
psql "${psql_args[@]}" >/dev/null <<SQL &
begin;
set local statement_timeout = '12s';
select * from app.mail_capacity();
\! touch "$scratch/ready"
do \$\$ begin
  loop
    perform pg_stat_clear_snapshot();
    exit when (select count(*) from pg_stat_activity
               where datname=current_database() and application_name='$clone' and wait_event_type='Lock')=2;
    perform pg_sleep(0.02);
  end loop;
end \$\$;
select public.outbox_complete(id,true) from public.outbox where dedupe_key='inflight';
commit;
SQL
gate=$!
until [[ -e "$scratch/ready" ]]; do kill -0 "$gate"; sleep 0.02; done
for name in a b; do
  PGAPPNAME=$clone psql "${psql_args[@]}" -c "set role service_role;
    select count(*) from public.claim_budgeted_email('digest',2,2,300,1,0)" >"$scratch/$name" &
  clients+=("$!")
done
wait "$gate"
for pid in "${clients[@]}"; do wait "$pid"; done
claims=$(sort "$scratch"/{a,b} | paste -sd, -)
state=$(psql "${psql_args[@]}" -c "select string_agg(status,',' order by status) from public.outbox")
[[ "$claims" == '0,1' && "$state" == 'pending,sending,sent' ]] ||
  { echo "FAIL MQ10 claims=$claims state=$state"; exit 1; }
echo 'ok - MQ10 two concurrent dispatchers share the final slot after an in-flight completion'
