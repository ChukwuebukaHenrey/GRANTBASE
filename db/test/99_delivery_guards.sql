-- Exercise changes committed between claim and handoff. The lifecycle fixtures
-- are isolated in a rollback so other test counts and dates remain unchanged.
begin;
select t.mk8(81, now() + interval '6 days');
select t.publish8(81);
insert into public.save(member_id, cycle_id) values (t.u8('b1'), t.c8(81));
select public.plan_reminders();
create temp table claimed81 as select id from public.outbox_claim('email', 10000, 0, 10000)
  where member_id = t.u8('b1') and template = 'deadline_reminder' and payload ->> 'cycle_id' = t.c8(81)::text;
select t.ok((select count(*) from claimed81) = 1, 'DQ01 exactly one reminder claimed');
savepoint claimed;

select public.record_bounce('lc-m1@example.test', 'hard_bounce');
select t.ok(not public.outbox_handoff((select id from claimed81)), 'DQ02 post-claim bounce blocks delivery');
select t.ok((select status = 'skipped' and handed_at is null from t.rem8('b1', 81)), 'DQ03 blocked mail cannot be recovered for a retry');
rollback to claimed;

delete from public.save where member_id = t.u8('b1') and cycle_id = t.c8(81);
select t.ok(not public.outbox_handoff((select id from claimed81)), 'DQ04 removing a save cancels an outstanding reminder');
rollback to claimed;

update public.save set remind_days = '{2}' where member_id = t.u8('b1') and cycle_id = t.c8(81);
select t.ok(not public.outbox_handoff((select id from claimed81)), 'DQ05 a disabled reminder offset is respected');
rollback to claimed;

insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source)
values ('member', t.u8('b1'), 'reminder_email', false, 'v3', 'support');
select t.ok(not public.outbox_handoff((select id from claimed81)), 'DQ06 a later support withdrawal also blocks a claimed reminder');
rollback to claimed;

update auth.users set email = 'changed@example.test' where id = t.u8('b1');
select t.ok(not public.outbox_handoff((select id from claimed81)), 'DQ07 a claimed reminder never goes to a former email address');
select t.ok((select recipient is null and payload = '{}' and member_id is null from public.outbox where id = (select id from claimed81)),
            'DQ08 stale member details are scrubbed');
rollback to claimed;

select t.ok(public.outbox_handoff((select id from claimed81)), 'DQ09 a valid reminder reaches handoff');
select t.ok(public.outbox_complete((select id from claimed81), false, 'connection reset') = 'dead',
            'DQ10 a timeout after handoff cannot enqueue a duplicate');
select t.ok((select last_error like 'delivery unknown%' from t.rem8('b1', 81)), 'DQ11 staff can identify uncertain delivery');
select t.ok(public.outbox_complete((select id from claimed81), true) = 'sent', 'DQ12 late success resolves unknown delivery');
rollback to claimed;

select public.outbox_handoff((select id from claimed81));
select t.ok(public.outbox_complete((select id from claimed81), false, 'brevo 503') = 'retry', 'DQ13 explicit rejection allows retry');
rollback to claimed;

select public.submit_report(t.c8(81), 'scam', 'check', 'guard-a');
select public.submit_report(t.c8(81), 'scam', 'check', 'guard-b');
select t.ok(not public.outbox_handoff((select id from claimed81)), 'DQ14 quarantine after rendering still cancels delivery');
select t.publish8(81, 'a1');
select public.plan_reminders();
select public.plan_reminders();
select t.ok((select count(*) = 1 and bool_and(status = 'pending') from t.rem8('b1', 81)),
            'DQ15 an approved release restores exactly one unsent reminder');
rollback to claimed;

update public.outbox set status = 'pending' where id = (select id from claimed81);
select public.submit_report(t.c8(81), 'scam', 'check', 'guard-a');
select public.submit_report(t.c8(81), 'scam', 'check', 'guard-b');
select public.plan_reminders();
select t.ok((select status = 'skipped' from t.rem8('b1', 81)), 'DQ16 no reminder while quarantined');
select t.publish8(81, 'a1');
select public.plan_reminders();
select t.ok((select count(*) = 1 and bool_and(status = 'pending') from t.rem8('b1', 81)),
            'DQ17 a pending reminder survives temporary quarantine');
rollback;

-- Mail was paused through two reminder windows. Neither has been sent.
begin;
select t.mk8(82, now() + interval '39 hours');
select t.publish8(82);
insert into public.save(member_id, cycle_id, remind_days) values (t.u8('b1'), t.c8(82), '{7,2}');
select public.plan_reminders(now() - interval '5 days');
select public.plan_reminders(now());
create temp table claimed82 as select id, (payload ->> 'days')::int as days
  from public.outbox_claim('email', 10000, 0, 10000)
 where member_id = t.u8('b1') and template = 'deadline_reminder' and payload ->> 'cycle_id' = t.c8(82)::text;
select t.ok((select count(*) from claimed82) = 2, 'DQ18 both offsets remained queued during the outage');
savepoint offsets;
select t.ok(public.outbox_handoff((select id from claimed82 where days = 2)), 'DQ19 current offset can be sent');
select t.ok(not public.outbox_handoff((select id from claimed82 where days = 7)), 'DQ20 older offset cannot send the same reminder');
select t.ok((select status = 'skipped' and handed_at is null from t.rem8('b1', 82) where payload ->> 'days' = '7'),
            'DQ21 stale reminder stays out of recovery');
rollback to offsets;
update public.save set remind_days = '{7}' where member_id = t.u8('b1') and cycle_id = t.c8(82);
select t.ok(public.outbox_handoff((select id from claimed82 where days = 7)), 'DQ22 a single enabled offset can still catch up');
rollback;
