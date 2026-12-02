-- G3 (cycle 2, wave 3): logic re-checks of 0008 (R2b) on top of 0009. Autocommit, like the other files. Cycles 90-99.
-- Every publish here is by the admin so that four-eyes does not interfere; links are distinct so no risk is inherited.

-- LOG-22a (re-test: the cycle-1 repro now stops at GB050 before it can show expiry): a ROLLING cycle with a final date closes
select r.mk(90, now() + interval '1 hour', 'https://apply.example.org/g3-90', 0, true);
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1'); select public.publish_cycle(r.c(90)); reset role;
select public.expire_cycles(now() + interval '2 hours');
select r.check('LOG-22a a rolling cycle whose final deadline passed must close', (select status from public.cycle where id = r.c(90)) = 'closed',
               'status=' || (select status from public.cycle where id = r.c(90)) || '; /go status=' || (public.go_resolve(r.c(90), null, 'g3', 'browser', false, 'web') ->> 'status'));
-- LOG-22b (re-test as an ADMIN, so GB034 cannot be what refuses it)
select r.mk(91, now() - interval '2 days', 'https://apply.example.org/g3-91');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1');
select r.check('LOG-22b publishing a cycle whose deadline has already passed must be refused (admins too)', r.try($q$select public.publish_cycle('00000000-0000-0000-0002-000000000091')::text$q$) like 'ERROR GB050%',
               r.try($q$select public.publish_cycle('00000000-0000-0000-0002-000000000091')::text$q$));
reset role;

-- LOG-23a (re-test WITH the dispatcher's handoff): a handed-over message whose completion is lost is not sent again
select r.mk(92, now() + interval '5 days', 'https://apply.example.org/g3-92');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1'); select public.publish_cycle(r.c(92)); reset role;
insert into public.save(member_id, cycle_id) values ('00000000-0000-0000-0000-0000000000b1', r.c(92)), ('00000000-0000-0000-0000-0000000000b2', r.c(92));
select public.plan_reminders(now());
create table r.claimed92 as select o.* from public.outbox_claim('email', 1000, 0, 1000) o where o.payload ->> 'cycle_id' = r.c(92)::text;
select public.outbox_handoff((select min(id) from r.claimed92));                        -- b1's row: handed to the provider
update public.outbox set claimed_at = now() - interval '20 minutes' where id in (select id from r.claimed92);
select public.outbox_recover_stuck();
select r.check('LOG-23a a message the provider already accepted must not be claimed (sent) again',
  (select status from public.outbox where id = (select min(id) from r.claimed92)) = 'dead'
  and not exists (select 1 from public.outbox_claim('email', 1000, 0, 1000) c where c.id = (select min(id) from r.claimed92)),
  'handed row: ' || (select status || ' / ' || last_error from public.outbox where id = (select min(id) from r.claimed92)) ||
  '; never-handed row: ' || (select status from public.outbox where id = (select max(id) from r.claimed92)));
-- residual: the dispatcher's catch path. A network error AFTER the provider accepted is reported as a failure: the row is re-queued
select r.mk(93, now() + interval '5 days', 'https://apply.example.org/g3-93');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1'); select public.publish_cycle(r.c(93)); reset role;
insert into public.save(member_id, cycle_id) values ('00000000-0000-0000-0000-0000000000b1', r.c(93));
select public.plan_reminders(now());
create table r.claimed93 as select o.* from public.outbox_claim('email', 1000, 0, 1000) o where o.payload ->> 'cycle_id' = r.c(93)::text;
select public.outbox_handoff((select id from r.claimed93));
select public.outbox_complete((select id from r.claimed93), false, 'TypeError: fetch failed (connection reset after the request was sent)');
select r.check('LOG-40 a message handed to the provider must not be re-sent when the provider call throws (accepted or not is unknown)',
  (select status from public.outbox where id = (select id from r.claimed93)) <> 'pending',
  'status after handoff + complete(false): ' || (select status from public.outbox where id = (select id from r.claimed93)) || ' (re-claimed after ' ||
  (select round(extract(epoch from next_attempt_at - now()) / 60) from public.outbox where id = (select id from r.claimed93)) || ' min; dispatch.ts catch path calls complete(false) for any throw)');

-- LOG-11 (attack the stale-window rule): a save 3 days out with {7,2} gets the 2-day reminder only, a day later; 4 days out gets both, a day apart
select r.mk(94, now() + interval '30 days', 'https://apply.example.org/g3-94');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1'); select public.publish_cycle(r.c(94)); reset role;
insert into public.save(member_id, cycle_id) values ('00000000-0000-0000-0000-0000000000b1', r.c(94));
select public.plan_reminders((select deadline_at from public.v_public_cycle where cycle_id = r.c(94)) - interval '3 days');
select public.plan_reminders((select deadline_at from public.v_public_cycle where cycle_id = r.c(94)) - interval '2 days');
select r.check('LOG-11 one offset at a time: a save 3 days out plans only the 2-day reminder (at D-2)',
  (select count(*) from public.outbox where payload ->> 'cycle_id' = r.c(94)::text and template = 'deadline_reminder') = 1,
  (select string_agg(dedupe_key, ', ') from public.outbox where payload ->> 'cycle_id' = r.c(94)::text and template = 'deadline_reminder'));

-- LOG-41 (new): a TRANSIENT non-published state cancels pending reminders for good (the dedupe key is reused on re-plan)
select r.mk(95, now() + interval '6 days', 'https://apply.example.org/g3-95');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1'); select public.publish_cycle(r.c(95)); reset role;
insert into public.save(member_id, cycle_id) values ('00000000-0000-0000-0000-0000000000b1', r.c(95));
select public.plan_reminders(now());                                                       -- 7-day reminder queued (window open)
select public.submit_report(r.c(95), 'scam', 'x', 'g3-net-a'), public.submit_report(r.c(95), 'scam', 'x', 'g3-net-b');   -- two reports (one person, two networks: SEC-60)
select public.plan_reminders(now());                                                       -- hourly job while quarantined: reminder skipped
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1'); select public.publish_cycle(r.c(95)); reset role;   -- admin releases: same deadline
select public.plan_reminders(now() + interval '1 hour');
select r.check('LOG-41 after a quarantine is released (same approved deadline), the saver still gets the reminder',
  exists (select 1 from public.outbox where payload ->> 'cycle_id' = r.c(95)::text and template = 'deadline_reminder' and status = 'pending'),
  'reminders for the cycle: ' || (select string_agg(status || ' (' || coalesce(last_error, '') || ')', ', ') from public.outbox where payload ->> 'cycle_id' = r.c(95)::text and template = 'deadline_reminder') ||
  '; status=' || (select status from public.cycle where id = r.c(95)));
-- same for a correction that is reverted (deadline A -> B -> A)
select r.mk(96, now() + interval '6 days', 'https://apply.example.org/g3-96');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1'); select public.publish_cycle(r.c(96)); reset role;
insert into public.save(member_id, cycle_id) values ('00000000-0000-0000-0000-0000000000b1', r.c(96));
select public.plan_reminders(now());
create table r.d96 as select deadline_at from public.cycle where id = r.c(96);
update public.cycle set deadline_at = deadline_at + interval '1 day' where id = r.c(96);
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1'); select public.publish_cycle(r.c(96)); reset role;
select public.plan_reminders(now());
update public.cycle set deadline_at = (select deadline_at from r.d96) where id = r.c(96);
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1'); select public.publish_cycle(r.c(96)); reset role;
select public.plan_reminders(now());
select r.check('LOG-41 a deadline correction that is reverted (A -> B -> A) still leaves one live reminder for A',
  exists (select 1 from public.outbox where payload ->> 'cycle_id' = r.c(96)::text and template = 'deadline_reminder' and status = 'pending'),
  (select string_agg(status, ', ' order by id) from public.outbox where payload ->> 'cycle_id' = r.c(96)::text and template = 'deadline_reminder'));

-- LOG-19 (SQL): record_payment flags
insert into public.campaign(id, product, price_ngn, status) values ('00000000-0000-0000-0090-0000000000c1', 'sponsored_listing', 50000, 'awaiting_payment');
select r.check('LOG-19c non-NGN, zero, unknown campaign and duplicate are flagged, never counted',
  public.record_payment('g3-usd', '00000000-0000-0000-0090-0000000000c1', 50000, '{"data":{"currency":"USD"}}') = 'flagged'
  and public.record_payment('g3-zero', '00000000-0000-0000-0090-0000000000c1', 0, '{"data":{"currency":"NGN"}}') = 'flagged'
  and public.record_payment('g3-unknown', null, 50000, '{"data":{"currency":"NGN"}}') = 'flagged'
  and public.record_payment('g3-usd', '00000000-0000-0000-0090-0000000000c1', 50000, '{"data":{"currency":"NGN"}}') = 'duplicate'
  and (select status from public.campaign where id = '00000000-0000-0000-0090-0000000000c1') = 'awaiting_payment',
  'campaign ' || (select status from public.campaign where id = '00000000-0000-0000-0090-0000000000c1') || ', flagged rows=' ||
  (select count(*) from public.payment where review_reason is not null and reference like 'g3-%'));
select public.record_payment('g3-full', '00000000-0000-0000-0090-0000000000c1', 50000, '{"data":{"currency":"NGN"}}');
select r.check('LOG-19d a payment after activation is flagged (campaign is active), not silently counted',
  public.record_payment('g3-extra', '00000000-0000-0000-0090-0000000000c1', 50000, '{"data":{"currency":"NGN"}}') = 'flagged', 'second full payment flagged for an admin');
