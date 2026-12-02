-- LOG-01 unpublished deadline edits drive expiry, reminders and the calendar feed
-- Spec docs/02 core idea 2: "Nothing reaches the public until publish_cycle writes a publication_version ...
-- the public view, the /go redirect target and the emails all read the snapshot, so an unpublished edit cannot leak".
-- LOG-11 late saves plan several reminders at once; LOG-12 reminders are not re-planned when the deadline moves.
select r.mk(1, now() + interval '20 days'); select r.mk(2, now() + interval '1 day'); select r.mk(3, now() + interval '20 days');
select r.mk(4, now() + interval '5 hours'); select r.mk(5, now() + interval '10 days');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select public.publish_cycle(r.c(1)); select public.publish_cycle(r.c(2)); select public.publish_cycle(r.c(3));
select public.publish_cycle(r.c(4)); select public.publish_cycle(r.c(5));
-- editor drafts (does NOT publish) deadline changes
update public.cycle set deadline_at = now() - interval '1 hour' where id = r.c(1);      -- typo: past date
update public.cycle set deadline_at = now() + interval '30 days' where id = r.c(2);     -- extension not yet approved
update public.cycle set deadline_at = now() + interval '12 hours' where id = r.c(3);    -- draft moves it earlier
reset role;

insert into public.save(member_id, cycle_id, remind_days) values ('00000000-0000-0000-0000-0000000000b1', r.c(3), '{1,2,7}');
select public.plan_reminders(now());
select r.check('LOG-01c reminders must follow the approved deadline (20 days away), not a draft',
  not exists (select 1 from public.outbox where template = 'deadline_reminder' and payload->>'cycle_id' = r.c(3)::text),
  (select string_agg(dedupe_key, ', ') from public.outbox where template = 'deadline_reminder' and payload->>'cycle_id' = r.c(3)::text));
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000b1'); select public.create_calendar_token('caltok-l01-aaaaaaaaaa'); reset role;
select r.check('LOG-01d calendar feed must show the approved deadline',
  (select deadline_at from public.calendar_feed('caltok-l01-aaaaaaaaaa') where title = 'Programme 3') = (select (doc->>'deadline_at')::timestamptz from public.v_public_cycle where cycle_id = r.c(3)),
  format('feed=%s snapshot=%s', (select deadline_at from public.calendar_feed('caltok-l01-aaaaaaaaaa') where title = 'Programme 3'),
         (select doc->>'deadline_at' from public.v_public_cycle where cycle_id = r.c(3))));

-- LOG-11: saved 5 hours before the deadline with the default {7,2}
insert into public.save(member_id, cycle_id, remind_days) values ('00000000-0000-0000-0000-0000000000b2', r.c(4), '{7,2}');
select public.plan_reminders(now());
select r.check('LOG-11 a save 5 h before the deadline must not plan a "7 days" reminder (or two reminders at once)',
  (select count(*) from public.outbox where payload->>'cycle_id' = r.c(4)::text and template = 'deadline_reminder') <= 1
  and not exists (select 1 from public.outbox where payload->>'cycle_id' = r.c(4)::text and payload->>'days' = '7'),
  (select string_agg(dedupe_key || ' days=' || (payload->>'days'), ', ') from public.outbox where payload->>'cycle_id' = r.c(4)::text and template = 'deadline_reminder'));

select public.expire_cycles(now());
select r.check('LOG-01a unpublished past-date edit must not close a public listing',
  (select status from public.v_public_cycle where cycle_id = r.c(1)) = 'published',
  format('v_public_cycle status=%s while its approved snapshot deadline=%s',
         (select status from public.cycle where id = r.c(1)), (select doc->>'deadline_at' from public.v_public_cycle where cycle_id = r.c(1))));

select public.expire_cycles(now() + interval '2 days');
select r.check('LOG-01b public listing must close when its APPROVED deadline passes',
  (select status from public.cycle where id = r.c(2)) = 'closed',
  format('2 days after the approved deadline status=%s; go_resolve status=%s (redirects)',
         (select status from public.cycle where id = r.c(2)),
         public.go_resolve(r.c(2), null, 'ip-l01', 'browser', false, 'web') ->> 'status'));

-- LOG-12: 7-day reminder sent, then the organiser extends the deadline by 30 days (published correction)
insert into public.save(member_id, cycle_id, remind_days) values ('00000000-0000-0000-0000-0000000000b1', r.c(5), '{7}');
select public.plan_reminders(now() + interval '3 days 1 hour');
update public.outbox set status = 'sent', sent_at = now() where payload->>'cycle_id' = r.c(5)::text and template = 'deadline_reminder';
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
update public.cycle set deadline_at = now() + interval '40 days' where id = r.c(5);
select public.publish_cycle(r.c(5));
reset role;
select r.check('LOG-12 after a published extension, a new 7-day reminder must be planned for the NEW deadline',
  public.plan_reminders(now() + interval '33 days 1 hour') = 1,
  format('reminders for cycle 5: %s (dedupe key rem:{member}:{cycle}:7 already used by the old deadline)',
         (select string_agg(dedupe_key || ' ' || status, ', ') from public.outbox where payload->>'cycle_id' = r.c(5)::text and template = 'deadline_reminder')));
