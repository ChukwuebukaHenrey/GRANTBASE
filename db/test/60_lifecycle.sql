-- Lifecycle, notifications and privacy (0008_lifecycle.sql): regression tests derived from each finding's acceptance test.
-- Findings: GB-F-013 (LOG-01, LOG-22, SEC-10a), GB-F-016 (SEC-04, LOG-13), GB-F-017 (SEC-06), GB-F-018 (SEC-12),
-- GB-F-020 (LOG-11, LOG-12, LOG-18, LOG-23; LOG-20 is in packages/distribution/test/emails.test.ts), GB-F-025 (LOG-17),
-- GB-F-027 (SEC-09, SEC-19, I11), GB-F-028 SQL (LOG-19), GB-F-029 (LOG-24).
-- Self-contained: own fixtures under ids 00000000-0000-0008-…; safe to run after 10_tests.sql, 40_sources.sql and
-- 50_integrity.sql. Time is simulated with p_now arguments; ids, not counts, are asserted wherever other files' rows exist.
-- Spec: docs/02-database.md, docs/07-notifications.md, docs/legal/privacy.md, docs/audit/AUDIT-*.md.
\set QUIET on
create schema if not exists t;
create or replace function t.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function t.as_user(p_role text, p_sub uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case when p_sub is null then '' else json_build_object('sub', p_sub)::text end, false);
  execute format('set role %I', p_role);
end $$;
create or replace function t.as_owner() returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', '', false); execute 'reset role'; end $$;
create or replace function t.try(q text) returns text language plpgsql as $$
begin execute q; return 'OK'; exception when others then return sqlstate || ' ' || sqlerrm; end $$;
create or replace function t.refused(q text, p_expect text, msg text) returns void language plpgsql as $$
declare r text := t.try(q);
begin
  if r = 'OK' or position(p_expect in r) = 0 then raise exception 'FAIL: % (expected %, got %)', msg, p_expect, r; end if;
  raise notice 'ok - %', msg;
end $$;
create or replace function t.c8(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0008-0002-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function t.u8(n text) returns uuid language sql immutable as $$
  select ('00000000-0000-0008-0000-0000000000' || n)::uuid $$;
-- programme + cycle + one evidence quote, as the migration owner (authored by nobody)
create or replace function t.mk8(n int, p_deadline timestamptz, p_rolling boolean default false) returns uuid language plpgsql as $$
declare pid uuid := ('00000000-0000-0008-0001-' || lpad(n::text, 12, '0'))::uuid;
begin
  insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url)
  values (pid, 'lifecycle-prog-' || n, '00000000-0000-0008-0000-00000000000a', 'Lifecycle Programme ' || n, 'scholarship', '{engineering}',
          'A yearly scholarship used by the lifecycle regression tests, for engineering students.', 'https://lifecycle.example.org/');
  insert into public.cycle(id, programme_id, label, deadline_at, rolling, official_url, apply_url)
  values (t.c8(n), pid, 'Intake ' || n, p_deadline, p_rolling, 'https://lifecycle.example.org/p' || n, 'https://apply.lifecycle.example.org/c' || n);
  insert into public.cycle_evidence(cycle_id, field, url, quote) values (t.c8(n), 'deadline', 'https://lifecycle.example.org/p' || n, 'Applications close on the date shown on this page.');
  return t.c8(n);
end $$;
create or replace function t.publish8(n int, p_who text default 'e1') returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform t.as_user('authenticated', t.u8(p_who)); r := public.publish_cycle(t.c8(n)); perform t.as_owner(); return r;
exception when others then perform t.as_owner(); raise;
end $$;
create or replace function t.rem8(p_member text, n int) returns setof public.outbox language sql as $$
  select * from public.outbox where template = 'deadline_reminder' and member_id = t.u8(p_member) and payload ->> 'cycle_id' = t.c8(n)::text order by id $$;
grant usage on schema t to anon, authenticated, service_role;
grant execute on all functions in schema t to anon, authenticated, service_role;

-- ------------------------------------------------------------------ fixtures (owner, no signed-in user)
select t.as_owner();
insert into auth.users(id, email, raw_user_meta_data) values
 (t.u8('e1'), 'lc-editor1@grantbase.test', '{"is_adult":"true"}'), (t.u8('e2'), 'lc-editor2@grantbase.test', '{"is_adult":"true"}'),
 (t.u8('a1'), 'lc-admin@grantbase.test',   '{"is_adult":"true"}'),
 (t.u8('b1'), 'lc-m1@example.test', '{"is_adult":"true"}'), (t.u8('b2'), 'lc-m2@example.test', '{"is_adult":"true"}'),
 (t.u8('b3'), 'lc-m3@example.test', '{"is_adult":"true"}'), (t.u8('b4'), 'lc-m4@example.test', '{"is_adult":"true"}');
insert into public.staff(user_id, role) values (t.u8('e1'), 'editor'), (t.u8('e2'), 'editor'), (t.u8('a1'), 'admin');
insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source)
select 'member', t.u8(m), 'reminder_email', true, 'v1', 'fixture' from unnest(array['b1','b2','b3','b4']) m;
-- 0009: subdomains are trusted only when an admin lists them (SEC-44); list the one these fixtures apply through
insert into public.organisation(id, name, official_domain, allowed_subdomains) values ('00000000-0000-0008-0000-00000000000a', 'Lifecycle Foundation', 'lifecycle.example.org', '{apply.lifecycle.example.org}');

-- ================================================================== I. GB-F-013 snapshot drives time (LOG-01, LOG-22, SEC-10a)
select t.mk8(1, now() + interval '20 days'); select t.mk8(2, now() + interval '1 day'); select t.mk8(3, now() + interval '20 days');
select t.publish8(1); select t.publish8(2); select t.publish8(3);
select t.as_user('authenticated', t.u8('e1'));                                        -- unpublished drafts
update public.cycle set deadline_at = now() - interval '1 hour' where id = t.c8(1);    -- typo: past date
update public.cycle set deadline_at = now() + interval '30 days' where id = t.c8(2);   -- extension, not yet approved
update public.cycle set deadline_at = now() + interval '12 hours' where id = t.c8(3);  -- moved earlier, not approved
update public.programme set name = 'UNAPPROVED DRAFT NAME' where id = '00000000-0000-0008-0001-000000000003';
select t.as_owner();
select public.expire_cycles(now());
select t.ok((select status from public.cycle where id = t.c8(1)) = 'published'
            and (select status from public.v_public_cycle where cycle_id = t.c8(1)) = 'published',
            'L01a an unpublished past-date edit does not close a public listing');
select public.expire_cycles(now() + interval '2 days');
select t.ok((select status from public.cycle where id = t.c8(2)) = 'closed'
            and (public.go_resolve(t.c8(2), null, 'ip-l01b', 'browser', false, 'web') ->> 'status') = 'closed',
            'L01b the listing closes when its APPROVED deadline passes, whatever the unpublished draft says');
insert into public.save(member_id, cycle_id, remind_days) values (t.u8('b1'), t.c8(3), '{1,2,7}');
select public.plan_reminders(now());
select t.ok(not exists (select 1 from t.rem8('b1', 3)), 'L01c reminders follow the approved deadline (20 days away), not a draft that moves it to 12 hours');
select t.as_user('authenticated', t.u8('b1')); select public.create_calendar_token('lc-calendar-token-b1'); select t.as_owner();
select t.ok((select deadline_at from public.calendar_feed('lc-calendar-token-b1') where url like '%/lifecycle-prog-3/' || t.c8(3))
              = (select deadline_at from public.v_public_cycle where cycle_id = t.c8(3))
            and (select title from public.calendar_feed('lc-calendar-token-b1') where url like '%/lifecycle-prog-3/' || t.c8(3)) = 'Lifecycle Programme 3',
            'L01d / SEC-10a the calendar feed shows the approved name and deadline, not unpublished edits');

-- rolling cycles with a final date close; past deadlines cannot be published as open
select t.mk8(4, now() + interval '2 days', true); select t.publish8(4);
select t.mk8(5, null, true); select t.publish8(5);
select public.expire_cycles(now() + interval '3 days');
select t.ok((select status from public.cycle where id = t.c8(4)) = 'closed', 'L22a a rolling cycle closes when its final date passes');
select t.ok((select status from public.cycle where id = t.c8(5)) = 'published', 'L22a2 a rolling cycle with no final date stays open');
select t.mk8(6, now() - interval '2 days');
select t.as_user('authenticated', t.u8('e1'));
select t.refused($q$select public.publish_cycle(t.c8(6))$q$, 'GB050', 'L22b publishing a cycle whose deadline has already passed is refused (GB050)');
select t.as_user('authenticated', t.u8('a1'));
select t.refused($q$select public.publish_cycle(t.c8(6))$q$, 'GB050', 'L22c not even an admin can publish a past deadline as open');
select t.as_owner();
select t.ok(not exists (select 1 from public.publication_version where cycle_id = t.c8(6)), 'L22d no version was written for the refused publication');
select t.publish8(2);   -- the drafted extension (+30 days) is approved: closed -> published
select t.ok((select status from public.v_public_cycle where cycle_id = t.c8(2)) = 'published'
            and (select deadline_at from public.v_public_cycle where cycle_id = t.c8(2)) > now() + interval '29 days',
            'L22e a closed listing reopens when its extension is published');

-- ================================================================== II. GB-F-020 reminder planning (LOG-11, LOG-12, LOG-18, I11)
select t.mk8(10, now() + interval '5 hours'); select t.publish8(10);
insert into public.save(member_id, cycle_id, remind_days) values (t.u8('b2'), t.c8(10), '{7,2}');
select public.plan_reminders(now());
select t.ok((select count(*) from t.rem8('b2', 10)) = 1 and (select payload ->> 'days' from t.rem8('b2', 10)) = '2',
            'L11a a save 5 h before the deadline plans exactly one reminder, never the "7 days" one');
select public.plan_reminders(now() + interval '1 hour');
select t.ok((select count(*) from t.rem8('b2', 10)) = 1, 'L11b planning again does not add a second reminder');
select t.mk8(11, now() + interval '3 days'); select t.publish8(11);
insert into public.save(member_id, cycle_id, remind_days) values (t.u8('b2'), t.c8(11), '{7,2}');
select public.plan_reminders(now());
select t.ok(not exists (select 1 from t.rem8('b2', 11)), 'L11c a save 3 days out does not get a stale "7 days" reminder when the 2-day one is due within a day');
select public.plan_reminders(now() + interval '1 day 1 hour');
select t.ok((select string_agg(payload ->> 'days', ',') from t.rem8('b2', 11)) = '2', 'L11d ... and gets the 2-day reminder when its window opens');
select t.mk8(12, now() + interval '20 days'); select t.publish8(12);
insert into public.save(member_id, cycle_id, remind_days) values (t.u8('b2'), t.c8(12), '{7,2}');
select public.plan_reminders(now() + interval '13 days 1 hour'); select public.plan_reminders(now() + interval '18 days 1 hour');
select t.ok((select string_agg(payload ->> 'days', ',' order by id) from t.rem8('b2', 12)) = '7,2', 'L11e an on-time save still gets both the 7-day and the 2-day reminder');
select t.ok((select bool_and(payload ->> 'deadline_at' = (select doc ->> 'deadline_at' from public.v_public_cycle where cycle_id = t.c8(12))) from t.rem8('b2', 12)),
            'L11f each reminder records the approved deadline it was planned for (the dispatcher skips it if that changes)');

-- LOG-12: 7-day reminder sent, then a published 30-day extension
select t.mk8(13, now() + interval '10 days'); select t.publish8(13);
insert into public.save(member_id, cycle_id, remind_days) values (t.u8('b1'), t.c8(13), '{7}');
select public.plan_reminders(now() + interval '3 days 1 hour');
update public.outbox set status = 'sent', sent_at = now() where id in (select id from t.rem8('b1', 13));
select t.as_user('authenticated', t.u8('e1')); update public.cycle set deadline_at = now() + interval '40 days' where id = t.c8(13); select t.as_owner();
select t.publish8(13, 'e2');
select public.plan_reminders(now() + interval '33 days 1 hour');
select t.ok((select count(*) from t.rem8('b1', 13) where status = 'pending'
               and (payload ->> 'deadline_at')::timestamptz = (select deadline_at from public.v_public_cycle where cycle_id = t.c8(13))) = 1,
            'L12a after a published extension, a new 7-day reminder is planned for the NEW deadline');
-- a pending reminder for a deadline that was corrected since is cancelled, and the correction re-plans
select t.mk8(14, now() + interval '6 days'); select t.publish8(14);
insert into public.save(member_id, cycle_id, remind_days) values (t.u8('b1'), t.c8(14), '{7}');
select public.plan_reminders(now());
select t.as_user('authenticated', t.u8('e1')); update public.cycle set deadline_at = now() + interval '20 days' where id = t.c8(14); select t.as_owner();
select t.publish8(14, 'e2');
select public.plan_reminders(now());
select t.ok((select string_agg(status || ':' || coalesce(last_error, ''), ',') from t.rem8('b1', 14)) = 'skipped:deadline changed or listing no longer published',
            'L12b a pending reminder planned for the old deadline is cancelled when the corrected deadline is published');
select t.ok(exists (select 1 from public.outbox where template = 'cycle_corrected' and member_id = t.u8('b1') and payload ->> 'cycle_id' = t.c8(14)::text),
            'L12c savers are told about the correction');

-- I11: withdrawing reminder consent cancels queued and claimed reminders
select t.mk8(15, now() + interval '5 days'); select t.publish8(15);
select t.mk8(16, now() + interval '6 days'); select t.publish8(16);
insert into public.save(member_id, cycle_id, remind_days) values (t.u8('b3'), t.c8(15), '{7}'), (t.u8('b3'), t.c8(16), '{7}');
select public.plan_reminders(now());
update public.outbox set status = 'sending', claimed_at = now() where id in (select id from t.rem8('b3', 16));
select t.as_user('authenticated', t.u8('b3')); select public.set_reminder_consent(false, 'v2'); select t.as_owner();
select t.ok((select count(*) from public.outbox where member_id = t.u8('b3') and template = 'deadline_reminder' and status <> 'skipped') = 0
            and (select count(*) from public.outbox where member_id = t.u8('b3') and template = 'deadline_reminder') = 2,
            'I11a turning reminders off cancels the queued and the claimed reminder');
select t.ok(public.outbox_handoff((select id from t.rem8('b3', 16))) = false, 'I11b the dispatcher''s hand-off check refuses the cancelled claimed reminder');
-- consent withdrawn some other way (any later "no" row) also cancels at the next planning run
insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source) values ('member', t.u8('b2'), 'reminder_email', false, 'v2', 'support_request');
select t.mk8(17, now() + interval '3 days'); select t.publish8(17);
insert into public.outbox(channel, priority, recipient, member_id, template, payload, dedupe_key)
select 'email', 'P1', 'lc-m2@example.test', t.u8('b2'), 'deadline_reminder',
       jsonb_build_object('cycle_id', t.c8(17), 'days', 7, 'deadline_at', doc -> 'deadline_at'), 'lc-i11c' from public.v_public_cycle where cycle_id = t.c8(17);
select public.plan_reminders(now());
select t.ok((select status from public.outbox where dedupe_key = 'lc-i11c') = 'skipped', 'I11c a pending reminder is cancelled once the latest consent decision is "no"');
insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source) values ('member', t.u8('b2'), 'reminder_email', true, 'v3', 'account_settings');

-- LOG-18: the second withdrawal of the same cycle is told
select t.mk8(18, now() + interval '30 days'); select t.publish8(18);
insert into public.save(member_id, cycle_id) values (t.u8('b1'), t.c8(18));
select t.as_user('authenticated', t.u8('e1'));
select t.ok((public.withdraw_cycle(t.c8(18), 'organiser paused intake') ->> 'notified')::int = 1, 'L18a the first withdrawal notifies the saver');
select t.ok((public.withdraw_cycle(t.c8(18), 'organiser paused intake') ->> 'notified')::int = 0, 'L18b a repeated withdraw of the same version does not notify twice');
select t.as_user('authenticated', t.u8('a1'));
select public.reinstate_cycle(t.c8(18), 'organiser confirmed'); select public.publish_cycle(t.c8(18));
select t.as_user('authenticated', t.u8('e1'));
select t.ok((public.withdraw_cycle(t.c8(18), 'now confirmed as a scam') ->> 'notified')::int = 1, 'L18c the second withdrawal (after reinstate and republish) is told too');
select t.as_owner();

-- ================================================================== III. GB-F-016 report-based quarantine (SEC-04, LOG-13)
select t.mk8(20, now() + interval '30 days'); select t.publish8(20);
select t.mk8(21, now() + interval '30 days'); select t.publish8(21);
select t.mk8(22, now() + interval '30 days'); select t.publish8(22);
select t.as_user('service_role', null);
create temp table rep (k text primary key, r jsonb);
insert into rep values ('a', public.submit_report(t.c8(20), 'deadline', 'wrong date', 'lc-rep-a'));
insert into rep values ('b', public.submit_report(t.c8(20), 'other', 'still wrong', 'lc-rep-b'));
select t.ok((select (r ->> 'quarantined')::boolean from rep where k = 'b') = false and (select status from public.cycle where id = t.c8(20)) = 'published',
            'S04a two non-scam reports from different reporters do not quarantine');
insert into rep values ('day1', public.submit_report(t.c8(21), 'scam', 'asks for money', 'lc-rep-day1'));
select t.as_owner();
update public.report set created_at = created_at - interval '1 day' where reporter_hash = 'lc-rep-day1';   -- reported yesterday
select t.as_user('service_role', null);
insert into rep values ('day2', public.submit_report(t.c8(21), 'scam', 'asks for money', 'lc-rep-day2'));
select t.ok((select (r ->> 'quarantined')::boolean from rep where k = 'day2') = false and (select status from public.cycle where id = t.c8(21)) = 'published',
            'S04b / LOG-13b two scam reports on consecutive days (the hash rotates daily: possibly one person) do not quarantine');
insert into rep values ('x', public.submit_report(t.c8(22), 'scam', 'asks for a processing payment', 'lc-rep-x'));
insert into rep values ('y', public.submit_report(t.c8(22), 'scam', 'same here', 'lc-rep-y'));
select t.ok((select (r ->> 'quarantined')::boolean from rep where k = 'y') and (select status from public.cycle where id = t.c8(22)) = 'quarantined'
            and (public.go_resolve(t.c8(22), null, 'ip-s04c', 'browser', false, 'web') ->> 'blocklisted')::boolean,
            'S04c two scam reports from different networks on the same day quarantine (and /go blocks)');
select t.as_owner();
select t.publish8(22, 'a1');   -- an admin reviewed it and puts it back, leaving the reports open for triage
select t.ok((select count(*) from public.report where cycle_id = t.c8(22) and status = 'open' and cleared_at is not null) = 2,
            'L13c1 releasing the quarantine marks its open reports as cleared (still open for triage)');
select t.as_user('service_role', null);
insert into rep values ('z', public.submit_report(t.c8(22), 'scam', 'typo', 'lc-rep-z'));
select t.ok((select (r ->> 'quarantined')::boolean from rep where k = 'z') = false and (select status from public.cycle where id = t.c8(22)) = 'published',
            'L13c2 after an admin clears a quarantine, ONE new report does not re-quarantine');
insert into rep values ('w', public.submit_report(t.c8(22), 'scam', 'confirmed', 'lc-rep-w'));
select t.ok((select (r ->> 'quarantined')::boolean from rep where k = 'w') and (select status from public.cycle where id = t.c8(22)) = 'quarantined',
            'L13c3 ... two new independent same-day scam reports still do');
select t.as_owner();

-- ================================================================== IV. GB-F-029 placements only on live listings (LOG-24)
select t.mk8(30, now() + interval '1 hour'); select t.publish8(30);
select t.mk8(31, now() + interval '30 days'); select t.publish8(31);
insert into public.campaign(id, product, price_ngn, status) values ('00000000-0000-0008-0000-00000000ca01', 'sponsored_listing', 1000, 'active');
insert into public.placement(campaign_id, cycle_id, slot, starts_at, ends_at) values
 ('00000000-0000-0008-0000-00000000ca01', t.c8(30), 'home_featured', now() - interval '1 day', now() + interval '30 days'),
 ('00000000-0000-0008-0000-00000000ca01', t.c8(31), 'browse_inline', now() - interval '1 day', now() + interval '30 days'),
 ('00000000-0000-0008-0000-00000000ca01', t.c8(6),  'browse_inline', now() - interval '1 day', now() + interval '30 days');
select public.expire_cycles(now() + interval '2 hours');
select t.as_user('anon', null);
select t.ok(not exists (select 1 from public.v_active_placement where cycle_id = t.c8(30))
            and exists (select 1 from public.v_active_placement where cycle_id = t.c8(31))
            and not exists (select 1 from public.v_active_placement where cycle_id = t.c8(6)),
            'L24 the "Sponsored" read model (readable by anon) shows only published, unexpired listings: not closed, not never-published');
select t.as_owner();

-- ================================================================== V. GB-F-017 editors cannot read addresses or tokens (SEC-06)
select t.as_user('authenticated', t.u8('e1'));
select t.ok((select count(*) from public.outbox) = 0, 'S06a an editor reads no outbox rows (no recipient addresses or payloads)');
select t.refused($q$select count(*) from public.click$q$, '42501', 'S06b an editor cannot read the click ledger (ip hashes, tokens, member ids)');
select t.ok((select count(*) from public.outbox_overview()) > 0, 'S06c staff get the redacted overview (counts per channel, priority, template, status)');
select t.ok(t.try($q$select * from public.outbox_dead_letters(10)$q$) = 'OK', 'S06d staff can list dead letters (no addresses)');
select t.as_user('authenticated', t.u8('b1'));
select t.refused($q$select * from public.outbox_overview()$q$, 'GB020', 'S06e a member cannot call the outbox overview');
select t.as_owner();
select t.ok(not exists (select 1 from pg_proc p, unnest(coalesce(p.proargnames, '{}')) a
                        where p.pronamespace = 'public'::regnamespace and p.proname in ('outbox_overview', 'outbox_dead_letters')
                          and a in ('recipient', 'payload', 'member_id', 'dedupe_key')),
            'S06f the staff functions return no recipient, payload, member id or dedupe key');

-- ================================================================== VI. GB-F-018 / GB-F-027 subscribe limits and consent (SEC-12, SEC-19)
select t.as_user('service_role', null);
create temp table s12 as
  select public.subscribe_request('Lc-Victim@Example.test', '{digest_email}', 'v1', 'lc-ip-' || g, 'lc-conf-' || g, 'lc-unsub-victim') ->> 'status' as st
  from generate_series(1, 50) g;
select t.ok((select count(*) from public.outbox where recipient = 'lc-victim@example.test' and template = 'subscribe_confirm') = 1,
            'S12a 50 subscribe requests for one address queue exactly one confirmation email in 24 h');
select t.ok((select count(distinct st) from s12) = 1 and (select min(st) from s12) = 'pending_confirmation',
            'S12b every request gets the same answer (rate limiting reveals nothing)');
select t.ok(not exists (select 1 from public.consent c join public.subscriber s on s.id = c.subject_id
                        where s.email = 'lc-victim@example.test' and c.granted),
            'S19a an unconfirmed address has no granted consent row');
select t.ok(not exists (select 1 from public.outbox where payload ? 'token'), 'S06g no outbox row holds a raw confirmation token');
create temp table s12n as
  select public.subscribe_request('lc-net-' || g || '@example.test', '{digest_email}', 'v1', 'lc-ip-shared', 'x', 'lc-unsub-n' || g) ->> 'status' as st
  from generate_series(1, 12) g;
select t.ok((select count(*) from public.outbox where recipient like 'lc-net-%@example.test' and template = 'subscribe_confirm') = 10,
            'S12c one network can trigger at most 10 confirmation emails per 24 h');
select t.as_owner();
update public.quota_counter set used = cap where key = 'confirm_mail';      -- the global daily confirmation budget is spent
select t.as_user('service_role', null);
create temp table s12d as select public.subscribe_request('lc-late@example.test', '{digest_email}', 'v1', 'lc-ip-late', 'x', 'lc-unsub-late') ->> 'status' as st;
select t.ok((select st from s12d) = 'pending_confirmation' and not exists (select 1 from public.outbox where recipient = 'lc-late@example.test'),
            'S12d once the daily confirmation budget is spent, no more confirmations are queued (same answer)');
select t.as_owner();
update public.quota_counter set used = 0 where key = 'confirm_mail';

-- starvation: 1000 pending confirmations never keep a P1 safety email from being claimed (rows of other files are set aside)
update public.outbox set status = 'skipped', last_error = 'test isolation (60_lifecycle)' where status in ('pending','sending');
insert into public.outbox(channel, priority, recipient, template, payload, dedupe_key)
select 'email', 'P0', 'flood' || g || '@example.test', 'subscribe_confirm', '{}', 'lc-flood-' || g from generate_series(1, 1000) g;
insert into public.outbox(channel, priority, recipient, member_id, template, payload, dedupe_key)
values ('email', 'P1', 'lc-m1@example.test', t.u8('b1'), 'cycle_withdrawn', jsonb_build_object('cycle_id', t.c8(18)), 'lc-s12-p1');
select t.as_user('service_role', null);
create temp table s12c as select * from public.outbox_claim('email', 300, 45, 300);
select t.ok(exists (select 1 from s12c where dedupe_key = 'lc-s12-p1'), 'S12e a P1 safety email is claimed although 1000 confirmations are pending');
select t.as_owner();
update public.outbox set status = 'skipped', last_error = 'test isolation (60_lifecycle)' where status in ('pending','sending');

-- confirmation: the token is issued at send time, consent is recorded at confirmation
select t.as_user('service_role', null);
select public.subscribe_request('lc-reader@example.test', '{digest_email}', 'v7', 'lc-ip-reader', 'lc-worker-token', 'lc-unsub-reader');
create temp table s19 as select * from public.outbox_claim('email', 100, 0, 100);
select t.ok((select payload ->> 'token' from s19 where recipient = 'lc-reader@example.test') ~ '^[A-Za-z0-9_-]{22}$'
            and not exists (select 1 from public.outbox where recipient = 'lc-reader@example.test' and payload ? 'token'),
            'S06h the confirmation token travels only in the claimed row returned to the dispatcher, never in the stored outbox row');
select t.ok(public.subscribe_confirm('lc-worker-token') = 'invalid_or_used', 'S06i a token known before sending (or read elsewhere) no longer confirms');
select public.outbox_handoff((select id from s19 where recipient = 'lc-reader@example.test'));
select public.outbox_complete((select id from s19 where recipient = 'lc-reader@example.test'), true);
select t.ok(public.subscribe_confirm((select payload ->> 'token' from s19 where recipient = 'lc-reader@example.test')) = 'active', 'S19b the emailed link confirms');
select t.ok((select count(*) from public.consent c join public.subscriber s on s.id = c.subject_id where s.email = 'lc-reader@example.test' and c.granted) = 1
            and (select source || ':' || text_version || ':' || ip_hash from public.consent c join public.subscriber s on s.id = c.subject_id
                 where s.email = 'lc-reader@example.test') = 'double_opt_in:v7:lc-ip-reader'
            and (select c.at >= s.confirmed_at - interval '1 second' from public.consent c join public.subscriber s on s.id = c.subject_id
                 where s.email = 'lc-reader@example.test'),
            'S19c a confirmed address has exactly one granted consent row, from double opt-in, timestamped at confirmation');
select t.ok(public.subscribe_confirm((select payload ->> 'token' from s19 where recipient = 'lc-reader@example.test')) = 'invalid_or_used', 'S19d the link is single-use');
select t.as_owner();
update public.subscriber set confirm_sent_at = now() - interval '8 days', confirm_token_hash = app.sha256_hex('lc-old-link') where email = 'lc-victim@example.test';
select t.as_user('service_role', null);
select t.ok(public.subscribe_confirm('lc-old-link') = 'invalid_or_used', 'S19e a confirmation link older than 7 days no longer works (the email says so)');
-- unsubscribe keeps only a hash on the do-not-email list
create temp table s19id as select id from public.subscriber where email = 'lc-reader@example.test';
select t.ok(public.unsubscribe('lc-unsub-reader') = 'unsubscribed', 'S19f unsubscribe works');
select t.ok(not exists (select 1 from public.subscriber where email = 'lc-reader@example.test')
            and exists (select 1 from public.marketing_optout where email_hash = app.sha256_hex('lc-reader@example.test'))
            and exists (select 1 from public.consent c where c.subject_id = (select id from s19id) and c.purpose = 'digest_email'
                        and not c.granted and c.source = 'unsubscribe_link'),
            'S19g unsubscribing records the withdrawal and keeps only a hash of the address on the do-not-email list');
select t.ok(public.unsubscribe('lc-unsub-reader') = 'unsubscribed', 'S19h an old unsubscribe link still answers "unsubscribed"');
select t.as_owner();
select t.ok(not exists (select 1 from public.outbox where recipient = 'lc-reader@example.test' and status in ('pending','sending')),
            'S19i nothing is left queued for the unsubscribed address');

-- ================================================================== VII. GB-F-027 deletion propagates (SEC-09)
select t.mk8(40, now() + interval '5 days'); select t.publish8(40);
select t.mk8(41, now() + interval '6 days'); select t.publish8(41);
insert into public.save(member_id, cycle_id, remind_days) values (t.u8('b4'), t.c8(40), '{7}'), (t.u8('b4'), t.c8(41), '{7}');
select public.plan_reminders(now());
update public.outbox set status = 'sending', claimed_at = now() where id in (select id from t.rem8('b4', 41));   -- claimed, not handed yet
insert into public.outbox(channel, priority, recipient, member_id, template, payload, dedupe_key, status, sent_at) values
 ('email', 'P1', 'lc-m4@example.test', t.u8('b4'), 'cycle_corrected', '{"cycle_id":"x"}', 'lc-s09-sent', 'sent', now() - interval '2 days'),
 ('email', 'P1', 'lc-m4@example.test', t.u8('b4'), 'cycle_corrected', '{"cycle_id":"x"}', 'lc-s09-dead', 'dead', null);
create temp table s09 as select id from t.rem8('b4', 41);
select t.as_user('authenticated', t.u8('b4')); select public.delete_me(); select t.as_owner();
select t.ok(not exists (select 1 from public.outbox where recipient = 'lc-m4@example.test' or member_id = t.u8('b4')),
            'S09a after delete_me no outbox row holds the address or the member id (sent and dead logs included)');
create temp table s09r as select public.outbox_handoff((select id from s09)) as handed, public.outbox_complete((select id from s09), true) as completed;
select t.ok((select status from public.outbox where id = (select id from s09)) = 'skipped'
            and (select not handed and completed = 'ignored' from s09r),
            'S09b an in-flight (claimed) reminder is cancelled: the hand-off refuses it and a late completion cannot mark it sent');
select t.ok(exists (select 1 from public.consent where subject_id = t.u8('b4')), 'S09c consent evidence is retained (subject id only), as privacy.md states');

-- ================================================================== VIII. GB-F-020 outbox completion (LOG-23)
update public.outbox set status = 'skipped', last_error = 'test isolation (60_lifecycle)' where status in ('pending','sending');
insert into public.outbox(channel, priority, recipient, template, payload, dedupe_key) values
 ('email', 'P1', 'lc-x@example.test', 'cycle_withdrawn', '{}', 'lc-l23-handed'),
 ('email', 'P1', 'lc-y@example.test', 'cycle_withdrawn', '{}', 'lc-l23-not-handed');
select t.as_user('service_role', null);
create temp table l23 as select id, dedupe_key from public.outbox_claim('email', 1000, 0, 1000);
select t.ok(public.outbox_handoff((select id from l23 where dedupe_key = 'lc-l23-handed')), 'L23a the hand-off succeeds for a claimed row');
select t.ok(public.outbox_handoff((select id from l23 where dedupe_key = 'lc-l23-handed')) = false, 'L23b a row is handed to the provider only once');
select t.as_owner();
update public.outbox set claimed_at = now() - interval '16 minutes' where dedupe_key like 'lc-l23-%';   -- completion lost
select public.outbox_recover_stuck();
select t.ok((select status from public.outbox where dedupe_key = 'lc-l23-handed') = 'dead'
            and (select last_error from public.outbox where dedupe_key = 'lc-l23-handed') like 'delivery unknown%',
            'L23c a message handed to the provider whose completion was lost is not re-sent (dead letter: delivery unknown)');
select t.ok((select status from public.outbox where dedupe_key = 'lc-l23-not-handed') = 'pending',
            'L23d a claimed message never handed to the provider is safely re-queued');
select t.as_user('service_role', null);
create temp table l23b as select dedupe_key from public.outbox_claim('email', 1000, 0, 1000);
select t.ok(not exists (select 1 from l23b where dedupe_key = 'lc-l23-handed') and exists (select 1 from l23b where dedupe_key = 'lc-l23-not-handed'),
            'L23e only the never-handed message is claimed again');
select t.ok(public.outbox_complete((select id from public.outbox where dedupe_key = 'lc-l23-handed'), true) = 'sent',
            'L23f a late success report resolves a "delivery unknown" dead letter');
select t.ok(public.outbox_complete((select id from public.outbox where dedupe_key = 'lc-l23-handed'), false, 'late timeout') = 'ignored'
            and (select status from public.outbox where dedupe_key = 'lc-l23-handed') = 'sent',
            'L23g a late failure report cannot turn a sent message back into pending');
select t.ok(public.outbox_complete((select id from public.outbox where dedupe_key = 'lc-l23-not-handed'), true) = 'sent'
            and public.outbox_complete((select id from public.outbox where dedupe_key = 'lc-l23-not-handed'), true) = 'ignored',
            'L23h completion is idempotent');
select t.as_owner();

-- ================================================================== IX. GB-F-025 digest "New this week" (LOG-17)
select t.mk8(50, now() + interval '60 days'); select t.publish8(50);
update public.publication_version set approved_at = now() - interval '60 days' where cycle_id = t.c8(50);   -- first approved 60 days ago
select t.as_user('authenticated', t.u8('e1')); update public.cycle set benefit = 'Re-checked: tuition and a stipend.' where id = t.c8(50); select t.as_owner();
select t.publish8(50, 'e2');                                                                               -- routine re-check today
select t.mk8(51, now() + interval '3 days'); select t.publish8(51);                                       -- new AND closing
select t.mk8(52, now() + interval '40 days'); select t.publish8(52);                                      -- new
insert into public.subscriber(id, email, status, unsubscribe_token_hash, confirmed_at)
values ('00000000-0000-0008-0000-00000000d1d1', 'lc-digest@example.test', 'active', 'lc-digest-unsub', now());
select public.build_weekly_digest(now(), 1);
create temp table l17 as select payload from public.outbox where dedupe_key like 'digest:00000000-0000-0008-0000-00000000d1d1:%';
select t.ok(not ((select payload -> 'new' from l17) ? t.c8(50)::text), 'L17a a re-checked listing first published 60 days ago is not "New this week"');
select t.ok((select payload -> 'new' from l17) ? t.c8(52)::text and (select payload -> 'closing' from l17) ? t.c8(51)::text
            and not ((select payload -> 'new' from l17) ? t.c8(51)::text),
            'L17b a listing that is new and closing is listed once, under "Closing"');
select t.ok(not exists (select 1 from l17, jsonb_array_elements_text(payload -> 'new') n where (payload -> 'closing') ? n),
            'L17c no item counts twice toward the thin-week threshold');

-- ================================================================== X. GB-F-028 (SQL) payments (LOG-19)
insert into public.campaign(id, product, price_ngn, status) values
 ('00000000-0000-0008-0000-00000000ca11', 'sponsored_listing', 50000, 'awaiting_payment'),
 ('00000000-0000-0008-0000-00000000ca12', 'sponsored_listing', 50000, 'awaiting_payment');
select t.as_user('service_role', null);
create temp table pay (k text primary key, r text);
insert into pay values ('1', public.record_payment('lc-pay-1', '00000000-0000-0008-0000-00000000ca11', 25000, '{"data":{"currency":"NGN"}}'));
select t.ok((select r from pay where k = '1') = 'recorded' and (select status from public.campaign where id = '00000000-0000-0008-0000-00000000ca11') = 'awaiting_payment',
            'L19a a part payment is recorded without activating the campaign');
insert into pay values ('2', public.record_payment('lc-pay-2', '00000000-0000-0008-0000-00000000ca11', 25000, '{"data":{"currency":"NGN"}}'));
select t.ok((select r from pay where k = '2') = 'activated' and (select status from public.campaign where id = '00000000-0000-0008-0000-00000000ca11') = 'active',
            'L19b two instalments that together cover the price activate the campaign');
insert into pay values ('3', public.record_payment('lc-pay-3', '00000000-0000-0008-0000-00000000ca12', 50000, '{"data":{"currency":"USD"}}'));
select t.ok((select r from pay where k = '3') = 'flagged'
            and (select status from public.campaign where id = '00000000-0000-0008-0000-00000000ca12') = 'awaiting_payment'
            and (select amount_ngn || ':' || currency from public.payment where reference = 'lc-pay-3') = '0:USD',
            'L19c a non-NGN payment is flagged, not counted as naira, and does not activate');
select t.ok(public.record_payment('lc-pay-4', '00000000-0000-0008-0000-00000000ca11', 9000, '{}') = 'flagged'
            and public.record_payment('lc-pay-5', '00000000-0000-0008-0000-0000000fffff', 9000, '{}') = 'flagged'
            and public.record_payment('lc-pay-6', '00000000-0000-0008-0000-00000000ca12', 0, '{}') = 'flagged',
            'L19d payments for an already active or unknown campaign, or of no amount, are flagged');
select t.ok(public.record_payment('lc-pay-3', '00000000-0000-0008-0000-00000000ca12', 50000, '{"data":{"currency":"USD"}}') = 'duplicate',
            'L19e a repeated webhook is idempotent');
select t.as_owner();
select t.ok((select count(*) from public.admin_event where action = 'payment_review' and entity_id in ('lc-pay-3','lc-pay-4','lc-pay-5','lc-pay-6')) = 4
            and exists (select 1 from public.admin_event where action = 'payment_partial' and entity_id = 'lc-pay-1'),
            'L19f every flagged or part payment is logged for an admin');

-- ================================================================== XI. grants and retention (privacy.md "How long we keep it")
select t.ok(not has_function_privilege('authenticated', 'public.outbox_handoff(bigint)', 'execute')
            and not has_function_privilege('anon', 'public.outbox_overview()', 'execute')
            and not has_function_privilege('authenticated', 'app.random_token()', 'execute')
            and has_function_privilege('service_role', 'public.outbox_handoff(bigint)', 'execute'),
            'G01 the new service functions are not callable by API roles; the redacted overview is not callable by anon');
select t.as_user('service_role', null);
select public.subscribe_request('lc-never@example.test', '{digest_email}', 'v1', 'lc-ip-never', 'x', 'lc-unsub-never');
select public.retention_purge(now() + interval '31 days');
select t.ok(not exists (select 1 from public.subscriber where email in ('lc-never@example.test', 'lc-victim@example.test')),
            'R01 never-confirmed subscription requests are removed after 30 days');
select t.ok(not exists (select 1 from public.subscribe_request_log), 'R02 subscribe attempt logs (hashes) are removed after 7 days');
select t.ok(not exists (select 1 from public.outbox where status in ('sent','skipped','dead')), 'R03 send logs are removed 30 days after sending');
select t.as_owner();
-- the SEC-04 change only narrows WHEN quarantine happens; a quarantined listing still needs an admin (GB032, 0007)
select t.as_user('authenticated', t.u8('e2'));
select t.refused($q$select public.publish_cycle(t.c8(22))$q$, 'GB032', 'S04d an editor still cannot republish a report-quarantined listing');
select t.as_owner();
