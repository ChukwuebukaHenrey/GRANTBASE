-- SEC-06  Every editor can read every outbox row (policy staff_read, 0002_security.sql:180): all digest-subscriber and
-- member email addresses, and the RAW double-opt-in confirmation token in payload->>'token' until the mail is sent
-- (failed/dead rows keep it). With the token an editor can confirm a subscription on someone's behalf (forged consent).
-- docs/02 access matrix says consent/subscriber/suppression are "service only"; the outbox leaks the same data.
-- EXPECTED SECURE: editors see no recipient addresses or tokens (no outbox access, or a view without recipient/payload).
-- OBSERVED: below.
begin;
select public.subscribe_request('victim@example.test', '{digest_email}', 'v1', 'iph', 'AAAAAAAAAAAAAAAAAAAAAA', 'unsub-tok');
select public.plan_reminders(now() + interval '13 days');   -- m1's reminder for C1 (7-day) is queued with m1's address
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select r.verdict(count(*) > 0, 'SEC-06', 'editor reads ' || count(*) || ' outbox rows with recipient addresses: ' || string_agg(distinct recipient, ', '))
  from public.outbox where recipient is not null;
select r.verdict(count(*) > 0, 'SEC-06', 'editor reads raw confirmation token(s): ' || string_agg(payload ->> 'token', ', '))
  from public.outbox where payload ? 'token';
reset role;
-- the token read by the editor activates the victim's subscription (via the public /confirm?token= link)
select r.verdict(public.subscribe_confirm((select payload ->> 'token' from public.outbox where recipient = 'victim@example.test')) = 'active', 'SEC-06',
                 'subscription confirmed with the token an editor read: double opt-in evidence forged');
-- click rows are also staff-readable (ip_hash, token, member_id before 90 days)
select r.verdict(has_table_privilege('authenticated', 'public.click', 'select'), 'SEC-06', 'authenticated has SELECT on click (RLS: any staff)');
rollback;
