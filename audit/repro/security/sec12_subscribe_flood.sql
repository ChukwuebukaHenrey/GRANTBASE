-- SEC-12  /api/subscribe has no per-address or global limit in the database: every request for the same address queues a
-- NEW P0 confirmation email (dedupe key includes the fresh token hash) and appends granted=true consent rows for an
-- address nobody has verified. P0 is claimed before P1 and uses the whole daily cap, so a Turnstile-solving attacker can
-- mail-bomb a victim and starve P1 mail (withdrawn-scam warnings, deadline reminders).
-- EXPECTED SECURE (docs/03 "The database enforces the real limits"): repeated requests for one address within a window
--   reuse/refuse the pending confirmation; consent is recorded on confirmation, not on request.
-- OBSERVED: below (50 requests for one address).
begin;
do $$ begin
  for i in 1..50 loop
    perform public.subscribe_request('victim@example.test', '{digest_email}', 'v1', 'iph-' || i, 'tok' || i || 'xxxxxxxxxxxxxxxxxx', 'unsub');
  end loop; end $$;
select r.verdict(count(*) = 50, 'SEC-12', count(*) || ' pending P0 confirmation emails queued for one address')
  from public.outbox where recipient = 'victim@example.test' and priority = 'P0' and status = 'pending';
select r.verdict(count(*) = 50, 'SEC-12', count(*) || ' consent rows granted=true recorded for an UNCONFIRMED address')
  from public.consent c join public.subscriber s on s.id = c.subject_id where s.email = 'victim@example.test' and c.granted;
-- starvation: with a 300/day cap and 300 queued P0s, the P1 reminder is not claimed
select public.plan_reminders(now() + interval '13 days');
do $$ begin for i in 51..300 loop
  perform public.subscribe_request('victim' || i || '@example.test', '{digest_email}', 'v1', 'iph', 'tok' || i || 'xxxxxxxxxxxxxxxxxx', 'unsub'); end loop; end $$;
create temp table claimed as select * from public.outbox_claim('email', 300, 45, 300);
select r.verdict(not exists (select 1 from claimed where priority = 'P1'), 'SEC-12',
                 'with the daily cap consumed by forged P0 confirmations, the P1 reminder was not claimed (claimed P0=' ||
                 (select count(*) from claimed where priority = 'P0') || ', P1=' || (select count(*) from claimed where priority = 'P1') || ')');
rollback;
