#!/usr/bin/env bash
# G3 (wave 3) SEC-62: delete_me() racing plan_reminders() leaves a reminder addressed to the deleted member.
# EXPECTED SECURE: after delete_me commits, no outbox row holds the member's address or id, and nothing is sent to them.
# Mechanism: plan_reminders() is one INSERT ... SELECT over save JOIN auth.users. Its snapshot is taken when the statement starts;
# it takes no lock on save/auth.users, and outbox.member_id has no foreign key. If delete_me() commits while that statement is
# running, delete_me's outbox scrub has nothing to scrub yet, and the INSERT then writes a row with the old address. Nothing later
# cancels it: the member's consent rows are kept (granted=true) and outbox_claim checks no member for P1 mail.
# To make the window deterministic, session 3 holds an uncommitted row with the same dedupe key, so plan_reminders' INSERT waits
# on it (ON CONFLICT waits for the other transaction) AFTER taking its snapshot. In production the window is the statement's own
# run time (hourly cron); the blocker only widens it. Uses only product functions as the service/owner and the member.
# Usage: PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres DB=gb_g3_race bash audit/repro/security/sec62_delete_me_race.sh
set -euo pipefail
cd "$(dirname "$0")/../../.."
DB=${DB:-gb_g3_race}
PSQL="psql -X -v ON_ERROR_STOP=1 -q"
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null 2>&1
$PSQL -d "$DB" -f db/test/00_supabase_shim.sql >/dev/null
for f in db/migrations/*.sql; do $PSQL -d "$DB" -f "$f" >/dev/null 2>&1; done
$PSQL -d "$DB" -f audit/repro/security/00_fixtures.sql >/dev/null
M1=00000000-0000-0000-0000-0000000000b1; C1=00000000-0000-0000-0000-0000000000c1
AT=$($PSQL -d "$DB" -tAc "select (deadline_at - interval '6 days')::text from public.v_public_cycle where cycle_id = '$C1'")
KEY=$($PSQL -d "$DB" -tAc "select 'rem:$M1:$C1:7:' || floor(extract(epoch from deadline_at))::bigint from public.v_public_cycle where cycle_id = '$C1'")
OUT=$(mktemp); FIFO=$(mktemp -u); mkfifo "$FIFO"; exec 3<>"$FIFO"; rm -f "$FIFO"
# session 3: holds the dedupe key (uncommitted) until told to roll back
psql -X -q -d "$DB" <&3 >/dev/null 2>&1 &
S3=$!
echo "begin; insert into public.outbox(channel, priority, template, dedupe_key) values ('email','P1','deadline_reminder','$KEY');" >&3
sleep 1
# session 1: the hourly reminder job (snapshot taken now; its INSERT then waits on session 3)
psql -X -q -d "$DB" -tAc "select public.plan_reminders('$AT'::timestamptz)" > "$OUT" 2>&1 &
S1=$!
sleep 1
# session 2: the member deletes their account and it commits
$PSQL -d "$DB" -tAc "select set_config('request.jwt.claims', json_build_object('sub', '$M1')::text, false); set role authenticated; select public.delete_me();" >/dev/null
echo "rollback;" >&3; echo "\\q" >&3; wait $S3 || true; wait $S1 || true; exec 3>&-
echo "plan_reminders returned: $(tail -1 "$OUT")"; rm -f "$OUT"
$PSQL -d "$DB" -tA <<SQL
select case when count(*) > 0 then 'VULNERABLE  SEC-62 : ' else 'secure      SEC-62 : ' end ||
       'after delete_me committed, outbox rows addressed to the deleted member: ' || count(*) ||
       coalesce(' (' || string_agg(status || ' ' || recipient || ' member_id=' || coalesce(member_id::text, 'null'), '; ') || ')', '')
  from public.outbox where recipient = 'm1@example.test' or member_id = '$M1';
select 'info        SEC-62 : auth.users row for the member: ' || count(*) from auth.users where id = '$M1';
select 'info        SEC-62 : next plan_reminders run cancels it? ' || public.plan_reminders(now()) || ' planned; status now ' ||
       coalesce((select string_agg(status, ',') from public.outbox where recipient = 'm1@example.test'), 'none');
select 'info        SEC-62 : outbox_claim hands it to the dispatcher: ' ||
       coalesce((select string_agg(recipient || ' ' || template, '; ') from public.outbox_claim('email', 100, 0, 100) where recipient = 'm1@example.test'), 'no');
SQL
