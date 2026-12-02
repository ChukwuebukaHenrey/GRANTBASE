-- SEC-09  delete_me() leaves the member's email address (and member_id) in outbox rows that are not pending/failed,
-- and a row being sent ('sending') is still delivered after deletion. retention_purge removes them only after 30 days.
-- docs/02 §Retention: "Account data ... delete_me removes it immediately"; docs/04 §Account deletion.
-- EXPECTED SECURE: after delete_me no row anywhere holds the member's email; nothing is sent to them afterwards.
-- OBSERVED: below.
begin;
select public.plan_reminders(now() + interval '13 days');                       -- 7-day reminder for m1
select public.outbox_claim('email', 100, 0, 100);                               -- dispatcher claims it -> 'sending'
insert into public.outbox(channel, priority, recipient, member_id, template, payload, dedupe_key, status, sent_at)
values ('email', 'P1', 'm1@example.test', '00000000-0000-0000-0000-0000000000b1', 'cycle_corrected', '{}', 'old-sent-1', 'sent', now() - interval '2 days'),
       ('email', 'P1', 'm1@example.test', '00000000-0000-0000-0000-0000000000b1', 'cycle_corrected', '{}', 'old-dead-1', 'dead', null);
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000b1');
select public.delete_me();
reset role;
select r.verdict(count(*) > 0, 'SEC-09', count(*) || ' outbox rows still hold m1@example.test after delete_me (statuses: ' || string_agg(status, ',') || ')')
  from public.outbox where recipient = 'm1@example.test';
select r.verdict(exists (select 1 from public.outbox where recipient = 'm1@example.test' and status = 'sending'), 'SEC-09',
                 'a claimed (sending) reminder is still addressed to the deleted member; outbox_complete will mark it sent');
select r.verdict(count(*) > 0, 'SEC-09', count(*) || ' outbox rows still carry the deleted member_id')
  from public.outbox where member_id = '00000000-0000-0000-0000-0000000000b1';
select r.verdict(count(*) > 0, 'SEC-09', count(*) || ' consent rows keep subject_id (documented as intentional evidence; legal to confirm)')
  from public.consent where subject_id = '00000000-0000-0000-0000-0000000000b1';
rollback;
