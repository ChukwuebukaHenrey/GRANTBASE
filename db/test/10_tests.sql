-- SQL test suite. Runs as the migration owner, switching roles to emulate Supabase's anon/authenticated/service_role.
-- Any failed assertion raises and stops psql (ON_ERROR_STOP).
\set QUIET on
create schema if not exists t;
create or replace function t.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function t.as_user(p_role text, p_sub uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case when p_sub is null then '' else json_build_object('sub', p_sub)::text end, false);
  execute format('set role %I', p_role);
end $$;
-- Match both the SQLSTATE and the application error code from the statement under test.
create or replace function t.expect_publish_error(q text, code text, msg text, expected_state text default 'P0001') returns void language plpgsql as $$
begin
  begin
    execute q;
  exception when raise_exception or insufficient_privilege then
    if sqlstate <> expected_state or split_part(sqlerrm, ' ', 1) <> code then raise; end if;
    raise notice 'ok - %', msg;
    return;
  end;
  raise exception 'FAIL: % (expected %)', msg, code;
end $$;
grant usage on schema t to anon, authenticated, service_role;
grant execute on all functions in schema t to anon, authenticated, service_role;

-- ------------------------------------------------------------------ fixtures
insert into auth.users(id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000e1', 'editor@grantbase.test', '{"is_adult":"true"}'),
 ('00000000-0000-0000-0000-0000000000a1', 'admin@grantbase.test',  '{"is_adult":"true"}'),
 ('00000000-0000-0000-0000-0000000000b1', 'm1@example.test',       '{"is_adult":"true"}'),
 ('00000000-0000-0000-0000-0000000000b2', 'm2@example.test',       '{"is_adult":"true"}');
insert into public.staff(user_id, role) values
 ('00000000-0000-0000-0000-0000000000e1', 'editor'), ('00000000-0000-0000-0000-0000000000a1', 'admin');
-- 0009: subdomains are trusted only when an admin lists them (SEC-44); the fixture organisation lists the one its listings use
insert into public.organisation(id, name, official_domain, allowed_subdomains) values ('00000000-0000-0000-0000-00000000000a', 'Example Foundation', 'example.org', '{apply.example.org}');
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0000-0000000000f1', 'example-undergrad-scholarship', '00000000-0000-0000-0000-00000000000a',
  'Example Undergraduate Scholarship', 'scholarship', '{engineering}',
  'An annual tuition scholarship for Nigerian engineering undergraduates in 200 to 400 level.', 'https://example.org/scholarship');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, eligible_nationalities, levels) values
 ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000f1', '2027 intake', now() + interval '20 days',
  'https://example.org/scholarship', 'https://apply.example.org/form', '{NG}', '{200L,300L,400L}'),
 ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000f1', '2028 intake', now() + interval '380 days',
  'https://example.org/scholarship', 'https://apply.example.org/form', '{NG}', '{200L}');
insert into public.cycle_evidence(cycle_id, field, url, quote) values
 ('00000000-0000-0000-0000-0000000000c1', 'deadline', 'https://example.org/scholarship', 'Applications close on the date shown.');

-- ------------------------------------------------------------------ T01-T04 publishing and public visibility
select t.as_user('anon', null);
select t.ok((select count(*) from public.v_public_cycle) = 0, 'T01a nothing public before publishing');
do $$ begin perform 1 from public.cycle; raise exception 'FAIL: anon read cycle table'; exception when insufficient_privilege then raise notice 'ok - T01b anon cannot read the raw cycle table'; end $$;
reset role;

select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000b1');
do $$ begin perform public.publish_cycle('00000000-0000-0000-0000-0000000000c1'); raise exception 'FAIL: member published';
exception when insufficient_privilege then raise notice 'ok - T02 a member cannot publish'; end $$;
do $$ begin update public.cycle set status = 'published' where id = '00000000-0000-0000-0000-0000000000c1';
  if found then raise exception 'FAIL: member updated cycle'; end if; raise notice 'ok - T02b a member update touches no rows (RLS)'; end $$;
reset role;

select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select t.expect_publish_error($q$update public.cycle set status = 'published' where id = '00000000-0000-0000-0000-0000000000c1'$q$,
  'GB010', 'T03 editors cannot bypass publish_cycle() with a direct status update');
select t.expect_publish_error($q$select public.publish_cycle('00000000-0000-0000-0000-0000000000c2')$q$,
  'GB023', 'T04a publishing without evidence is refused');
select t.ok((public.publish_cycle('00000000-0000-0000-0000-0000000000c1') ->> 'version_id') is not null, 'T04b editor publishes with evidence');
-- an unpublished edit must not leak to the public catalogue
update public.cycle set benefit = 'SECRET DRAFT EDIT' where id = '00000000-0000-0000-0000-0000000000c1';
reset role;
select t.as_user('anon', null);
select t.ok((select count(*) from public.v_public_cycle) = 1, 'T04c published cycle is public');
select t.ok((select doc ->> 'benefit' from public.v_public_cycle) is distinct from 'SECRET DRAFT EDIT', 'T04d unpublished edits stay private until republished');
select t.ok((select doc ? 'risk_score' from public.v_public_cycle) = false, 'T04e internal fields (risk_score) are not exposed');
reset role;

-- ------------------------------------------------------------------ T05-T06 members, saves, 18+
do $$
begin
  begin
    insert into auth.users(email, raw_user_meta_data) values ('minor@example.test', '{}');
  exception when raise_exception then
    if sqlerrm not like 'GB001 %' then raise; end if;
    raise notice 'ok - T06a signup without the 18+ declaration is refused with GB001';
    return;
  end;
  raise exception 'FAIL: T06a signup without the 18+ declaration was accepted';
end $$;
select t.ok(exists (select 1 from public.member where id = '00000000-0000-0000-0000-0000000000b1'), 'T06b member row created at signup');

select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000b1');
insert into public.save(member_id, cycle_id) values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000c1');
do $$ begin insert into public.save(member_id, cycle_id) values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000c2');
  raise exception 'FAIL: saved an unpublished cycle'; exception when insufficient_privilege then raise notice 'ok - T05a cannot save an unpublished cycle'; end $$;
do $$ begin insert into public.save(member_id, cycle_id) values ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000c1');
  raise exception 'FAIL: saved for another member'; exception when insufficient_privilege then raise notice 'ok - T05b cannot create a save for someone else'; end $$;
select t.ok((select application_stage from public.save) = 'considering', 'Tracker starts in considering');
update public.save set application_stage='preparing';
select t.ok((select application_stage from public.save) = 'preparing', 'Owner can update progress');
do $$ begin update public.save set application_stage='accepted';
  raise exception 'unexpected tracker stage accepted'; exception when check_violation then null; end $$;
select public.set_reminder_consent(true, 'v1');
reset role;
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000b2');
do $$ begin update public.save set application_stage='submitted';
  if found then raise exception 'a different member changed tracker data'; end if; end $$;
select t.ok((select count(*) from public.save) = 0, 'T05c member B cannot see member A''s saves');
insert into public.save(member_id, cycle_id, remind_days) values ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000c1', '{7}');
reset role;

-- ------------------------------------------------------------------ T07 reminders (dedupe + consent)
select t.as_user('service_role', null);
select t.ok(public.plan_reminders(now() + interval '14 days') = 1, 'T07a 7-day reminder planned only for the member who consented');
select t.ok(public.plan_reminders(now() + interval '14 days') = 0, 'T07b planning twice does not duplicate (dedupe key)');
reset role;

-- ------------------------------------------------------------------ T08 /go resolution, allowlist, filtering
select t.as_user('service_role', null);
select t.ok((public.go_resolve('00000000-0000-0000-0000-0000000000c1', 'tok1', 'ip1', 'browser', false, 'email') ->> 'allowed')::boolean, 'T08a apply subdomain of the organisation is allowed');
select t.ok((public.go_resolve('00000000-0000-0000-0000-0000000000c2', 'tok2', 'ip2', 'browser', false, 'email') ->> 'found')::boolean = false, 'T08b a never-published cycle is not resolvable at /go');
select t.ok(app.host_allowed('https://scholarships-portal.net/apply', 'example.org', '{}') = false
        and app.host_allowed('https://apply.example.org/x', 'example.org', '{}') = false          -- 0009: a subdomain is trusted only when listed
        and app.host_allowed('https://apply.example.org/x', 'example.org', '{apply.example.org}')
        and app.host_allowed('https://www.example.org/x', 'example.org', '{}')
        and app.host_allowed('https://example.org.evil.net/x', 'example.org', '{}') = false
        and app.host_allowed('https://forms.office.com/r/1', 'example.org', '{forms.office.com}') = false,   -- 0009: a shared host is never trusted by host
        'T08e allowlist: exact domain, www. and listed subdomains only; suffix tricks and shared hosts rejected');
select public.go_resolve('00000000-0000-0000-0000-0000000000c1', 'tok3', 'ip3', 'scanner', false, 'email');
select t.ok((select is_filtered from public.click where token = 'tok3'), 'T08c scanner click is logged but filtered');
select public.go_resolve('00000000-0000-0000-0000-0000000000c1', 'tok4', 'ip1', 'browser', false, 'email');
select t.ok((select filter_reason from public.click where token = 'tok4') = 'burst', 'T08d repeat click within 10 s is filtered as burst');
reset role;

-- ------------------------------------------------------------------ T20 publish-time link and quarantine rules
update public.cycle set apply_url='https://evil.example.net/phish' where id = '00000000-0000-0000-0000-0000000000c2';
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0000-0000000000c2', 'deadline', 'https://example.org/scholarship', 'Closes in 2028.');
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select t.expect_publish_error($q$select public.publish_cycle('00000000-0000-0000-0000-0000000000c2')$q$,
  'GB031', 'T20a an editor cannot publish an off-domain apply link', '42501');
reset role;
delete from public.cycle_evidence where cycle_id = '00000000-0000-0000-0000-0000000000c2';

-- ------------------------------------------------------------------ T19 /go follows the approved snapshot, not unpublished edits
reset role;
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
update public.cycle set apply_url = 'https://evil.example.net/pay', allowed_domains = '{evil.example.net}' where id = '00000000-0000-0000-0000-0000000000c1';
reset role;
select t.as_user('service_role', null);
select t.ok((public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'ip19', 'browser', false, 'web') ->> 'url') not like '%evil%', 'T19 an unpublished edit to the apply link cannot redirect anyone');
reset role;
update public.cycle set apply_url = (select snapshot ->> 'apply_url' from public.publication_version where cycle_id = '00000000-0000-0000-0000-0000000000c1' order by id desc limit 1),
  allowed_domains = '{}' where id = '00000000-0000-0000-0000-0000000000c1';

-- ------------------------------------------------------------------ T09 withdrawal blocks /go immediately and notifies savers
-- Clear the fixture build debounce bucket so this assertion must observe the withdrawal itself.
delete from public.outbox where channel='build';
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select t.ok((public.withdraw_cycle('00000000-0000-0000-0000-0000000000c1', 'organiser cancelled') ->> 'notified')::int = 2, 'T09a both savers get a withdrawal notice');
reset role;
select t.as_user('service_role', null);
select t.ok((public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'ip9', 'browser', false, 'web') ->> 'blocklisted')::boolean, 'T09b /go sees the block before any rebuild');
select t.ok(exists (select 1 from public.outbox where channel = 'build' and payload->>'reason' = 'withdraw 00000000-0000-0000-0000-0000000000c1'), 'T09c a site rebuild is queued');
reset role;
-- republish for later tests
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1');
select t.expect_publish_error($q$select public.publish_cycle('00000000-0000-0000-0000-0000000000c1')$q$,
  'GB022', 'T09d a withdrawn cycle cannot be silently republished');
reset role;
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
do $$ begin perform public.reinstate_cycle('00000000-0000-0000-0000-0000000000c1', 'x'); raise exception 'FAIL: editor reinstated';
exception when insufficient_privilege then raise notice 'ok - T09e only admins can reinstate'; end $$;
reset role;
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1');
select public.reinstate_cycle('00000000-0000-0000-0000-0000000000c1', 'organiser reopened applications');
select t.ok((select status from public.cycle where id = '00000000-0000-0000-0000-0000000000c1') = 'in_review'
            and not exists (select 1 from public.edge_blocklist), 'T09f reinstatement returns to review and lifts the block');
select public.publish_cycle('00000000-0000-0000-0000-0000000000c1');
reset role;

-- ------------------------------------------------------------------ T10 reports: two independent reporters quarantine
select t.as_user('service_role', null);
select t.ok((public.submit_report('00000000-0000-0000-0000-0000000000c1', 'scam', 'asks for a fee', 'r1') ->> 'quarantined')::boolean = false, 'T10a one report does not quarantine');
select t.ok((public.submit_report('00000000-0000-0000-0000-0000000000c1', 'scam', 'again', 'r1') ->> 'status') = 'duplicate', 'T10b same reporter twice is a duplicate');
select t.ok((public.submit_report('00000000-0000-0000-0000-0000000000c1', 'scam', 'asks for money too', 'r2') ->> 'quarantined')::boolean, 'T10c second independent scam reporter (same day, other network) quarantines');
select t.ok((public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'ip10', 'browser', false, 'web') ->> 'blocklisted')::boolean, 'T10d quarantined cycle is blocked at /go');
reset role;
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select t.expect_publish_error($q$select public.publish_cycle('00000000-0000-0000-0000-0000000000c1')$q$,
  'GB032', 'T20b an editor cannot republish a quarantined cycle', '42501');
reset role;
select t.as_user('service_role', null);
reset role;

-- ------------------------------------------------------------------ T11 outbox: priority, reserve, suppression, retries
truncate public.outbox;
insert into public.subscriber(email, status, unsubscribe_token_hash)
  select 'd' || g || '@example.test', 'active', 'h' || g from generate_series(1, 500) g;
insert into public.outbox(channel, priority, recipient, template, dedupe_key)
  select 'email', 'P3', 'd' || g || '@example.test', 'weekly_digest', 'digest:' || g from generate_series(1, 500) g;
insert into public.outbox(channel, priority, recipient, template, dedupe_key) values
  ('email', 'P1', 'm1@example.test', 'deadline_reminder', 'u1'), ('email', 'P1', 'm2@example.test', 'deadline_reminder', 'u2'),
  ('email', 'P0', 'm1@example.test', 'magic_link', 'u3');
select t.as_user('service_role', null);
create temp table claimed as select * from public.outbox_claim('email', 300, 45, 1000);
select t.ok((select count(*) from claimed where priority in ('P0','P1')) = 3, 'T11a all urgent messages claimed under quota pressure');
select t.ok((select count(*) from claimed where priority = 'P3') = 200, 'T11b the digest subcap holds even with a larger requested budget');
reset role;
insert into public.suppression(email, reason) values ('bounced@example.test', 'hard_bounce');
insert into public.outbox(channel, priority, recipient, template, dedupe_key) values
  ('email', 'P1', 'bounced@example.test', 'deadline_reminder', 'b1'), ('email', 'P0', 'bounced@example.test', 'magic_link', 'b2'),
  ('email', 'P3', 'stranger@example.test', 'weekly_digest', 'b3');
select t.as_user('service_role', null);
create temp table claimed2 as select * from public.outbox_claim('email', 1000, 0, 1000);
select t.ok((select status from public.outbox where dedupe_key = 'b1') = 'skipped', 'T11c suppressed address gets no reminder');
select t.ok((select status from public.outbox where dedupe_key = 'b2') = 'sending', 'T11d suppressed address still gets P0 security mail');
select t.ok((select status from public.outbox where dedupe_key = 'b3') = 'skipped', 'T11e digest to a non-subscriber is skipped');
select t.ok(public.outbox_complete((select id from public.outbox where dedupe_key = 'u1'), false, 'timeout') = 'retry', 'T11f failure schedules a retry');
update public.outbox set attempts = 5, status = 'sending' where dedupe_key = 'u1';
select t.ok(public.outbox_complete((select id from public.outbox where dedupe_key = 'u1'), false, 'timeout') = 'dead', 'T11g fifth failure is dead-lettered');
reset role;

-- ------------------------------------------------------------------ T12 subscription lifecycle
select t.as_user('service_role', null);
select t.ok(public.subscribe_request('New@Example.test', '{digest_email}', 'v1', 'iph', 'conf-raw', 'unsub-raw') ->> 'status' = 'pending_confirmation', 'T12a subscribe needs confirmation');
select t.ok((select confirm_token_hash from public.subscriber where email = 'new@example.test') <> 'conf-raw', 'T12b raw token is not stored');
select t.ok(public.subscribe_confirm('conf-raw') = 'active', 'T12c confirm activates');
select t.ok(public.subscribe_confirm('conf-raw') = 'invalid_or_used', 'T12d token is single-use');
select t.ok(public.unsubscribe('unsub-raw') = 'unsubscribed', 'T12e unsubscribe works');
select t.ok(public.subscribe_request('bounced@example.test', '{digest_email}', 'v1', 'iph', 'x', 'y') ->> 'status' = 'suppressed', 'T12f suppressed addresses cannot resubscribe silently');
reset role;

-- ------------------------------------------------------------------ T13 publication verification (ADR-14)
select t.ok(not app.cycle_is_public('00000000-0000-0000-0000-0000000000c1'),
  'T13 blocked cycle stays out of the verification queue before admin review');
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1');
select public.publish_cycle('00000000-0000-0000-0000-0000000000c1');
reset role;
select t.as_user('service_role', null);
select version_id, snapshot_hash from public.pending_versions()
 where programme_slug='example-undergrad-scholarship/00000000-0000-0000-0000-0000000000c1' \gset
select t.ok(public.mark_version_live(:version_id, 'wrong') = 'mismatch', 'T13a hash mismatch marks the version failed');
select t.ok((select build_status='failed' from public.publication_version where id=:version_id)
            and exists (select from public.pending_versions() where version_id=:version_id and snapshot_hash=:'snapshot_hash'),
            'T13b failed current version remains in the verification queue');
select t.ok((select public.mark_version_live(version_id, snapshot_hash)
             from public.pending_versions() where version_id=:version_id)='live', 'T13c retry processes the failed version');
select t.ok(not exists (select from public.pending_versions() where version_id=:version_id)
            and (select build_status='live' from public.publication_version where id=:version_id), 'T13d verified version leaves the queue');
reset role;

-- ------------------------------------------------------------------ T14 placements never change the organic catalogue (ADR-15)
create temp table before_pl as select doc from public.v_public_cycle order by cycle_id;
insert into public.campaign(id, product, price_ngn, status) values ('00000000-0000-0000-0000-0000000000d1', 'sponsored_listing', 12000, 'active');
insert into public.placement(campaign_id, cycle_id, slot, starts_at, ends_at)
  values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', 'home_featured', now() - interval '1 hour', now() + interval '7 days');
select t.ok((select count(*) from public.v_active_placement) = 1, 'T14a placement visible in its own read model');
select t.ok((select array_agg(doc::text order by doc::text) from public.v_public_cycle) = (select array_agg(doc::text order by doc::text) from before_pl), 'T14b organic catalogue identical with and without a placement');

-- ------------------------------------------------------------------ T15 quotas, payments, calendar, deletion, expiry
select t.as_user('service_role', null);
select t.ok((select count(*) filter (where public.consume_quota('api:k1', 3)) from generate_series(1, 10)) = 3, 'T15a quota allows exactly the cap');
update public.campaign set status = 'awaiting_payment' where id = '00000000-0000-0000-0000-0000000000d1';
select t.ok(public.record_payment('ref-1', '00000000-0000-0000-0000-0000000000d1', 12000, '{}') = 'activated', 'T15b payment activates campaign');
select t.ok(public.record_payment('ref-1', '00000000-0000-0000-0000-0000000000d1', 12000, '{}') = 'duplicate', 'T15c duplicate webhook is idempotent');
reset role;
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000b1');
select public.create_calendar_token('cal-1');
select public.create_calendar_token('cal-2');
reset role;
select t.as_user('service_role', null);
select t.ok((select count(*) from public.calendar_feed('cal-1')) = 0, 'T15d revoked calendar token returns nothing');
select t.ok((select count(*) from public.calendar_feed('cal-2')) = 1, 'T15e current calendar token returns saved deadlines');
reset role;
update public.click set member_id = '00000000-0000-0000-0000-0000000000b1' where token = 'tok1';
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000b1');
select public.delete_me();
reset role;
select t.ok(not exists (select 1 from public.save where member_id = '00000000-0000-0000-0000-0000000000b1'), 'T15f deleting the account removes saves');
select t.ok((select member_id from public.click where token = 'tok1') is null, 'T15g clicks are de-linked from the deleted member');
select t.ok(exists (select 1 from public.consent where subject_id = '00000000-0000-0000-0000-0000000000b1'), 'T15h consent evidence is retained');
select t.as_user('service_role', null);
select t.ok((select count(*) from public.calendar_feed('cal-2')) = 0, 'T15f2 deleting the account empties its previously active calendar feed');
select t.ok((public.expire_cycles(now() + interval '30 days') ->> 'closed')::int = 1, 'T15i expiry closes past-deadline cycles');
select t.ok((public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'ip99', 'browser', false, 'web') ->> 'status') = 'closed', 'T15j /go sees closed status');
reset role;

-- ------------------------------------------------------------------ T16 privilege boundaries
select t.as_user('anon', null);
do $$ begin perform public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'x', 'browser', false, 'web'); raise exception 'FAIL: anon called service RPC';
exception when insufficient_privilege then raise notice 'ok - T16a anon cannot call service functions (Turnstile cannot be bypassed via the API)'; end $$;
do $$ begin perform public.submit_report('00000000-0000-0000-0000-0000000000c1', 'scam', 'x', 'y'); raise exception 'FAIL: anon reported directly';
exception when insufficient_privilege then raise notice 'ok - T16b anon cannot submit reports directly'; end $$;
do $$ begin perform 1 from public.consent; raise exception 'FAIL: anon read consent';
exception when insufficient_privilege then raise notice 'ok - T16c consent ledger is not readable by the public'; end $$;
reset role;
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000b2');
do $$ begin perform 1 from public.subscriber; raise exception 'FAIL: member read subscribers';
exception when insufficient_privilege then raise notice 'ok - T16d members cannot read the subscriber list'; end $$;
select t.ok((select count(*) from public.outbox) = 0, 'T16e members see no outbox rows');
reset role;

-- ------------------------------------------------------------------ T17 digest, email context, verification queue
select app.set_status('00000000-0000-0000-0000-0000000000c1', 'published');
select t.as_user('service_role', null);
select t.ok(public.build_weekly_digest(now(), 5) = 0, 'T17a a thin week (fewer than 5 items) sends no digest');
select t.ok(public.build_weekly_digest(now(), 1) = (select count(*) from public.subscriber where status = 'active'), 'T17b one digest per active subscriber');
select t.ok(public.build_weekly_digest(now(), 1) = 0, 'T17c digest is idempotent within the ISO week');
select t.ok((public.email_context('00000000-0000-0000-0000-0000000000c1') ->> 'page_url') like 'https://%/p/example-undergrad-scholarship/00000000-0000-0000-0000-0000000000c1', 'T17d email context exposes public fields and links');
select t.ok((public.email_context('00000000-0000-0000-0000-0000000000c1') ? 'risk_score') = false, 'T17e email context does not leak internal fields');
reset role;
-- A new admin approval should supersede the earlier one in the verification queue.
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1');
select public.publish_cycle('00000000-0000-0000-0000-0000000000c1');
reset role;
select t.as_user('service_role', null);
select t.ok((select count(*) from public.pending_versions() where programme_slug = 'example-undergrad-scholarship/00000000-0000-0000-0000-0000000000c1') = 1, 'T17f a new publication waits in the verification queue until the deployed page matches');
reset role;

select t.as_user('service_role', null);
insert into public.outbox(channel, priority, recipient, template, payload, dedupe_key) values ('email','P1','x@example.test','deadline_reminder','{"cycle_id":"00000000-0000-0000-0000-0000000000c1"}','T18-skip');
select public.outbox_skip((select id from public.outbox_claim('email', 1000, 0, 1000) where dedupe_key = 'T18-skip'), 'skip: cycle is withdrawn');
select t.ok((select status from public.outbox where dedupe_key = 'T18-skip') = 'skipped', 'T18 a message that no longer applies is skipped, not retried');
reset role;

select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000b2');
select public.set_reminder_consent(true, 'v1'); select public.set_reminder_consent(false, 'v1');
select t.ok((public.my_settings() ->> 'reminders')::boolean = false, 'T21a account page shows the latest consent (withdrawn)');
do $$ begin perform 1 from public.consent; raise exception 'FAIL: member read the consent ledger';
exception when insufficient_privilege then raise notice 'ok - T21b members cannot read the consent ledger directly'; end $$;
reset role;

-- ------------------------------------------------------------------ T22 risk cannot be lowered or omitted by an editor
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, fee_required, fee_note, risk_score) values
 ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000f1', 'fee cycle', now() + interval '30 days',
  'https://example.org/scholarship', 'https://apply.example.org/f', true, 'N5,000 processing fee', 30);
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0000-0000000000c3', 'fee', 'https://example.org/scholarship', 'A N5,000 processing fee applies.');
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
do $$ begin update public.cycle set risk_score = 0 where id = '00000000-0000-0000-0000-0000000000c3'; raise exception 'FAIL: editor lowered risk';
exception when insufficient_privilege then raise notice 'ok - T22a an editor cannot lower a risk score'; end $$;
select t.expect_publish_error($q$select public.publish_cycle('00000000-0000-0000-0000-0000000000c3')$q$,
  'GB025', 'T22b a fee-charging cycle needs an admin even if the editor scored it low', '42501');
reset role;
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1');
select t.ok((public.publish_cycle('00000000-0000-0000-0000-0000000000c3') ->> 'version_id') is not null, 'T22c an admin can publish it');
reset role;

-- ------------------------------------------------------------------ T23 four-eyes rule for medium risk
insert into auth.users(id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000e2', 'editor2@grantbase.test', '{"is_adult":"true"}');
insert into public.staff(user_id, role) values ('00000000-0000-0000-0000-0000000000e2', 'editor');
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score) values
 ('00000000-0000-0000-0000-0000000000c4', '00000000-0000-0000-0000-0000000000f1', 'medium risk', now() + interval '30 days',
  'https://example.org/scholarship', 'https://apply.example.org/m', 25);
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0000-0000000000c4', 'deadline', 'https://example.org/scholarship', 'Closes next month.');
do $$ begin perform public.publish_cycle('00000000-0000-0000-0000-0000000000c4'); raise exception 'FAIL: author published own medium-risk listing';
exception when insufficient_privilege then raise notice 'ok - T23a the editor who wrote a medium-risk listing cannot publish it'; end $$;
reset role;
select t.as_user('authenticated', '00000000-0000-0000-0000-0000000000e2');
select t.ok((public.publish_cycle('00000000-0000-0000-0000-0000000000c4') ->> 'version_id') is not null, 'T23b a second editor can publish it');
reset role;

\echo 'ALL SQL TESTS PASSED'
