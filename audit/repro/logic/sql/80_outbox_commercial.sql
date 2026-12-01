-- LOG-23 outbox: a lost completion re-sends; a late failure report un-sends
-- Spec docs/07 rule 2 "concurrent dispatchers never double-send"; invariant 10 (no duplicate notifications, retries after partial send).
insert into public.outbox(channel, priority, recipient, template, payload, dedupe_key)
values ('email', 'P1', 'x@example.test', 'deadline_reminder', '{"cycle_id":"00000000-0000-0000-0002-000000000005","days":7}', 'l23-a');
select id from public.outbox_claim('email', 1000, 0, 1000);                     -- dispatcher 1 claims and sends (provider accepted)
-- the outbox_complete(true) call is lost (network/timeout); 16 minutes later the recovery job runs
update public.outbox set claimed_at = now() - interval '16 minutes' where dedupe_key = 'l23-a';
select public.outbox_recover_stuck();
create temp table l23 as select dedupe_key from public.outbox_claim('email', 1000, 0, 1000);
select r.check('LOG-23a a message the provider already accepted must not be claimed (sent) again',
  not exists (select 1 from l23 where dedupe_key = 'l23-a'),
  format('row re-claimed for a 2nd send; attempts=%s', (select attempts from public.outbox where dedupe_key = 'l23-a')));
-- second dispatcher sends successfully; then dispatcher 1's late failure report arrives
select public.outbox_complete((select id from public.outbox where dedupe_key = 'l23-a'), true);
select public.outbox_complete((select id from public.outbox where dedupe_key = 'l23-a'), false, 'late timeout');
select r.check('LOG-23b a late failure report must not turn a sent message back into pending',
  (select status from public.outbox where dedupe_key = 'l23-a') = 'sent',
  format('status=%s (will be sent a third time)', (select status from public.outbox where dedupe_key = 'l23-a')));

-- LOG-19 payments: a campaign paid in two instalments never activates; nothing flags it
insert into public.campaign(id, product, price_ngn, status) values ('00000000-0000-0000-0000-00000000cafe', 'sponsored_listing', 50000, 'awaiting_payment');
select public.record_payment('pay-1', '00000000-0000-0000-0000-00000000cafe', 25000, '{}');
select r.check('LOG-19b two payments that together cover the price must activate the campaign (or flag it for review)',
  public.record_payment('pay-2', '00000000-0000-0000-0000-00000000cafe', 25000, '{}') = 'activated',
  format('campaign status=%s after 2 x 25,000 for a 50,000 price', (select status from public.campaign where id = '00000000-0000-0000-0000-00000000cafe')));

-- LOG-24 a paid placement keeps promoting a cycle after it closed
select set_config('request.jwt.claims', '', false);
select r.mk(80, now() + interval '1 hour');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1'); select public.publish_cycle(r.c(80)); reset role;
update public.campaign set status = 'active' where id = '00000000-0000-0000-0000-00000000cafe';
insert into public.placement(campaign_id, cycle_id, slot, starts_at, ends_at) values ('00000000-0000-0000-0000-00000000cafe', r.c(80), 'home_featured', now() - interval '1 day', now() + interval '30 days');
select public.expire_cycles(now() + interval '2 hours');
select r.check('LOG-24 a closed cycle must not remain in the active "Sponsored" read model',
  not exists (select 1 from public.v_active_placement where cycle_id = r.c(80)),
  format('cycle status=%s, active placement rows=%s', (select status from public.cycle where id = r.c(80)), (select count(*) from public.v_active_placement where cycle_id = r.c(80))));

-- SOUND checks (independent expectations that hold)
select r.check('SOUND payment never touches catalogue or eligibility: v_public_cycle has no sponsor fields',
  not exists (select 1 from public.v_public_cycle where doc ?| array['sponsored','placement','campaign','paid']), 'no sponsor keys in any public doc');
select r.check('SOUND consume_quota allows exactly cap under sequential calls',
  (select count(*) filter (where public.consume_quota('l-q', 3, '2027-01-01')) from generate_series(1, 7)) = 3, 'exactly 3 of 7');
select r.check('SOUND a never-published cycle is not resolvable at /go',
  (select (public.go_resolve(r.mk(81, now() + interval '9 days'), null, 'ip-81', 'browser', false, 'web') ->> 'found')::boolean) = false, 'found=false');
