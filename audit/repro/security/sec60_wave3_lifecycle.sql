-- G3 (cycle 2, wave 3): attacks on migration 0008 (lifecycle, notifications, privacy; remediator R2b) as combined with 0009.
-- Runs against the run.sh baseline (00_fixtures.sql): C1 published by editor1 (deadline +20 d, apply.example.org listed),
-- m1 saved C1 and granted reminder consent. Every block is BEGIN ... ROLLBACK. Lines: VULNERABLE / secure / legit-ok / info.
-- Usage: psql -X -q -d <repro db> -f audit/repro/security/sec60_wave3_lifecycle.sql 2>&1 | sed -n 's/^.*NOTICE:  //p'
\set C1 '''00000000-0000-0000-0000-0000000000c1'''
\set M1 '''00000000-0000-0000-0000-0000000000b1'''
\set M2 '''00000000-0000-0000-0000-0000000000b2'''
\set E1 '''00000000-0000-0000-0000-0000000000e1'''
\set E2 '''00000000-0000-0000-0000-0000000000e2'''
\set A1 '''00000000-0000-0000-0000-0000000000a1'''
create or replace function r.info(p_id text, p_what text) returns void language plpgsql as $$
begin raise notice 'info        % : %', p_id, p_what; end $$;
create or replace function r.legit(p_id text, p_what text) returns void language plpgsql as $$
begin raise notice 'legit-ok    % : %', p_id, p_what; end $$;
grant execute on all functions in schema r to anon, authenticated, service_role;

-- ================================================================ A. report-based quarantine (SEC-04 / LOG-13, GB-F-016)
begin;
select public.submit_report(:C1, 'deadline', 'typo', 'hA'), public.submit_report(:C1, 'deadline', 'typo', 'hB');
select r.verdict((select status from public.cycle where id = :C1) = 'quarantined', 'SEC-04', 'acceptance 1: two DEADLINE reports from two networks on one day quarantine? status=' || (select status from public.cycle where id = :C1));
-- one person, two UTC days: the Worker's hash rotates daily, so the same person shows as two hashes on two days
select public.submit_report(:C1, 'scam', 'fee', 'day1-hash');
update public.report set created_at = created_at - interval '1 day' where reporter_hash = 'day1-hash';
select public.submit_report(:C1, 'scam', 'fee', 'day2-hash');
select r.verdict((select status from public.cycle where id = :C1) = 'quarantined', 'SEC-04', 'acceptance 2: two SCAM reports from one person on consecutive UTC days quarantine? status=' || (select status from public.cycle where id = :C1));
-- two networks on one day: quarantine (acceptance 3, by design)
select public.submit_report(:C1, 'scam', 'fee', 'net2-hash');
select r.verdict((select status from public.cycle where id = :C1) <> 'quarantined', 'SEC-04', 'acceptance 3: two SCAM reports from two hashes on one UTC day quarantine (expected) -> status=' || (select status from public.cycle where id = :C1));
select r.info('SEC-60', 'what alerts an admin when a listing is auto-quarantined: admin_event rows=' ||
  (select count(*) from public.admin_event where entity_id = :C1::text and at > now() - interval '1 minute' and action not in ('status')) ||
  ', staff emails queued=' || (select count(*) from public.outbox where template not in ('site_build','deadline_reminder') and channel = 'email' and created_at >= now()) ||
  ', build jobs=' || (select count(*) from public.outbox where channel = 'build' and created_at >= now()) || ' (only the audit trigger row and a site build)');
-- admin releases (republishes) the listing: reports are cleared
select r.as_user('authenticated', :A1);
select public.publish_cycle(:C1);
reset role;
select r.verdict(exists (select 1 from public.report where cycle_id = :C1 and cleared_at is null), 'SEC-04', 'release clears open reports (cleared_at set on all ' || (select count(*) from public.report where cycle_id = :C1) || ')');
select public.submit_report(:C1, 'scam', 'fee', 'net3-hash');
select r.verdict((select status from public.cycle where id = :C1) = 'quarantined', 'LOG-13', 'after release ONE new scam report does not re-quarantine: status=' || (select status from public.cycle where id = :C1));
select r.info('SEC-04', 'a reporter whose cleared report is still status=open is told "duplicate" the same day: ' || (public.submit_report(:C1, 'scam', 'again', 'net2-hash') ->> 'status'));
select public.submit_report(:C1, 'scam', 'fee', 'net4-hash');
select r.legit('SEC-04', 'two NEW scam reports from two hashes after the release quarantine again: status=' || (select status from public.cycle where id = :C1));
rollback;

-- A2. can an editor neutralise the public scam-report fail-safe? (report has a staff_rw policy; the table grant decides)
begin;
select public.submit_report(:C1, 'scam', 'asks students to pay an agent', 'victim-net1');
select r.as_user('authenticated', :E1);
do $$ declare n int; begin
  update public.report set cleared_at = now() where cycle_id = '00000000-0000-0000-0000-0000000000c1' and cleared_at is null;
  get diagnostics n = row_count;
  perform r.verdict(n > 0, 'SEC-04', 'editor sets report.cleared_at directly (no function, no admin): rows=' || n);
exception when others then perform r.verdict(false, 'SEC-04', 'editor cannot write report.cleared_at: ' || sqlerrm); end $$;
reset role;
select public.submit_report(:C1, 'scam', 'asks students to pay an agent', 'victim-net2');
select r.verdict((select status from public.cycle where id = :C1) <> 'quarantined', 'SEC-04', 'two genuine scam reports from two networks on one day after the editor cleared the first: status=' || (select status from public.cycle where id = :C1));
select r.as_user('authenticated', :E1);
do $$ declare n int; begin
  delete from public.report where cycle_id = '00000000-0000-0000-0000-0000000000c1'; get diagnostics n = row_count;
  perform r.verdict(n > 0, 'SEC-04', 'editor deletes the scam reports outright (evidence gone, no audit row): rows=' || n);
exception when others then perform r.verdict(false, 'SEC-04', 'editor cannot delete reports: ' || sqlerrm); end $$;
reset role;
select r.info('SEC-04', 'admin_event rows for those report edits: ' || (select count(*) from public.admin_event where entity = 'report'));
rollback;

-- ================================================================ B. staff read of outbox / click; tokens (SEC-06, GB-F-017)
begin;
select public.subscribe_request('victim@example.test', '{digest_email}', 'v1', 'iph-b', 'AAAAAAAAAAAAAAAAAAAAAA', 'unsub-tok-b');
select public.plan_reminders((select deadline_at from public.v_public_cycle where cycle_id = :C1) - interval '6 days');
create temp table claimed on commit drop as select * from public.outbox_claim('email', 100, 0, 100);
select r.verdict(exists (select 1 from public.outbox where payload ? 'token'), 'SEC-06', 'no outbox row holds a raw token after the claim (rows with payload.token: ' || (select count(*) from public.outbox where payload ? 'token') || ')');
select r.legit('SEC-06', 'the dispatcher receives a fresh 22-char token in the claimed row: ' || (select count(*) from claimed where length(payload ->> 'token') = 22) || ' row(s)');
select r.as_user('authenticated', :E1);
select r.verdict(count(*) > 0, 'SEC-06', 'editor SELECT on outbox returns ' || count(*) || ' rows') from public.outbox;
do $$ begin perform count(*) from public.click; perform r.verdict(true, 'SEC-06', 'editor can read click');
exception when others then perform r.verdict(false, 'SEC-06', 'editor read of click refused: ' || sqlerrm); end $$;
select r.verdict(exists (select 1 from public.outbox_overview() o where o.template ~ '@'), 'SEC-06', 'outbox_overview for an editor: ' || (select string_agg(template || '/' || status || '=' || n, ', ') from public.outbox_overview()));
reset role;
-- a token cannot be recovered from what the DB keeps (sha256 of 132 random bits); the claimed token works once
select r.legit('SEC-06', 'confirm with the token the dispatcher got: ' || public.subscribe_confirm((select payload ->> 'token' from claimed where template = 'subscribe_confirm')));
select r.verdict(public.subscribe_confirm('AAAAAAAAAAAAAAAAAAAAAA') = 'active', 'SEC-06', 'the Worker-supplied request token no longer works after the email was claimed');
rollback;

-- ================================================================ C. subscribe limits (SEC-12, GB-F-018)
begin;
do $$ declare i int; begin
  for i in 1..5 loop perform public.subscribe_request('target@example.test', '{digest_email}', 'v1', 'net-c' || i, 'tok' || i, 'u' || i); end loop; end $$;
select r.verdict(count(*) > 1, 'SEC-12', 'five requests for one address from five networks: confirmations queued=' || count(*)) from public.outbox where recipient = 'target@example.test';
-- the same inbox under address variants: each variant is a fresh "address" for the limit
do $$ declare v text; begin
  foreach v in array array['target+1@example.test','target+2@example.test','t.arget@example.test','ta.rget@example.test','targ.et@example.test'] loop
    perform public.subscribe_request(v, '{digest_email}', 'v1', 'one-net', 'tok-' || v, 'u-' || v); end loop; end $$;
select r.verdict(count(*) > 1, 'SEC-61', 'address variants that most mailboxes deliver to one inbox (+tag, dots): confirmations queued=' || count(*) || ' from ONE network in one go')
  from public.outbox where template = 'subscribe_confirm' and recipient <> 'target@example.test' and recipient like '%@example.test';
-- network limit is keyed on whatever hash the Worker sends; the Worker hashes the FULL address (IPv6: every address of a /64 differs)
do $$ declare i int; begin
  for i in 1..120 loop perform public.subscribe_request('throwaway' || i || '@mailinator.test', '{digest_email}', 'v1', 'v6-addr-' || i, 'tk' || i, 'uk' || i); end loop; end $$;
select r.verdict((select used from public.quota_counter where key = 'confirm_mail' and period_start = (now() at time zone 'Africa/Lagos')::date) >= app.confirm_daily_cap(), 'SEC-61',
  '120 throwaway addresses, one hash each (one IPv6 /64 rotates freely): daily confirmation cap used=' ||
  (select used from public.quota_counter where key = 'confirm_mail' and period_start = (now() at time zone 'Africa/Lagos')::date) || '/' || app.confirm_daily_cap());
select r.verdict((public.subscribe_request('real.student@example.test', '{digest_email}', 'v1', 'fresh-net', 'tk-real', 'uk-real') ->> 'status') = 'pending_confirmation'
                 and not exists (select 1 from public.outbox where recipient = 'real.student@example.test'), 'SEC-61',
  'a genuine subscriber after that gets the same "check your email" answer but no confirmation is queued (rows=' ||
  (select count(*) from public.outbox where recipient = 'real.student@example.test') || ') until the next Lagos day');
select r.info('SEC-61', 'nothing records the refusal for staff: admin_event rows=' || (select count(*) from public.admin_event where action ilike '%subscri%' or action ilike '%confirm%'));
rollback;
begin;
do $$ declare i int; begin
  for i in 1..11 loop perform public.subscribe_request('n' || i || '@example.test', '{digest_email}', 'v1', 'same-net', 't' || i, 'u' || i); end loop; end $$;
select r.legit('SEC-12', 'per-network limit holds for a stable hash: 11 requests from one hash queued ' || (select count(*) from public.outbox where template = 'subscribe_confirm') || ' (limit 10)');
rollback;

-- ================================================================ D. deletion (SEC-09, I11, GB-F-027) and what survives it
begin;
select public.plan_reminders((select deadline_at from public.v_public_cycle where cycle_id = :C1) - interval '6 days');
select public.record_bounce('m1@example.test', 'hard_bounce');      -- the address bounced once in the past
select public.subscribe_request('m1@example.test', '{digest_email}', 'v1', 'iph-d', 'DDDDDDDDDDDDDDDDDDDDDD', 'unsub-d');
create temp table claimed on commit drop as select * from public.outbox_claim('email', 100, 0, 100);
select r.as_user('authenticated', :M1);
select public.delete_me();
reset role;
select r.verdict(exists (select 1 from public.outbox where member_id = :M1 or recipient = 'm1@example.test' and member_id is not null), 'SEC-09', 'member rows keep address or id after delete_me');
select r.verdict(public.outbox_handoff((select id from claimed where template = 'deadline_reminder' limit 1)), 'SEC-09', 'outbox_handoff refuses the claimed reminder of the deleted member');
select r.verdict(public.outbox_complete((select id from claimed where template = 'deadline_reminder' limit 1), true) = 'sent', 'SEC-09', 'a late success report cannot resurrect it: ' ||
  public.outbox_complete((select id from claimed where template = 'deadline_reminder' limit 1), true));
select r.info('PRIV', 'after delete_me, still stored in plain text: suppression rows for the address=' || (select count(*) from public.suppression where email = 'm1@example.test') ||
  ', consent rows for the member id=' || (select count(*) from public.consent where subject_id = :M1));
rollback;

-- ================================================================ E. consent and unsubscribe (SEC-19, privacy notice)
begin;
select public.subscribe_request('reader@example.test', '{digest_email}', 'v1', 'iph-e', 'EEEEEEEEEEEEEEEEEEEEEE', 'unsub-e');
select r.verdict(exists (select 1 from public.consent k join public.subscriber s on s.id = k.subject_id where s.email = 'reader@example.test' and k.granted), 'SEC-19', 'consent granted before confirmation');
select public.subscribe_confirm('EEEEEEEEEEEEEEEEEEEEEE');
select r.verdict((select count(*) from public.consent k join public.subscriber s on s.id = k.subject_id where s.email = 'reader@example.test' and k.granted and k.source = 'double_opt_in') <> 1, 'SEC-19',
  'exactly one granted double_opt_in row at confirmation');
create temp table sid on commit drop as select id from public.subscriber where email = 'reader@example.test';
select public.unsubscribe('unsub-e');
select r.info('PRIV', 'after unsubscribe: subscriber rows=' || (select count(*) from public.subscriber where email = 'reader@example.test') ||
  ', consent rows still keyed to the deleted subscriber id=' || (select count(*) from public.consent where subject_id = (select id from sid)) ||
  ', marketing_optout.email_hash = unsalted sha256(email): a dictionary of candidate addresses recovers it -> ' ||
  coalesce((select c.e from (values ('someone@example.test'), ('reader@example.test'), ('other@example.test')) c(e)
            join public.marketing_optout o on o.email_hash = encode(sha256(convert_to(c.e, 'UTF8')), 'hex')), 'not recovered'));
select r.info('PRIV', 'subscribe_request_log keeps email_hash (unsalted sha256) and ip_hash per attempt: rows=' || (select count(*) from public.subscribe_request_log where email_hash = encode(sha256(convert_to('reader@example.test', 'UTF8')), 'hex')));
rollback;
begin;    -- reminder consent off cancels queued and claimed reminders
select public.plan_reminders((select deadline_at from public.v_public_cycle where cycle_id = :C1) - interval '6 days');
select r.as_user('authenticated', :M1); select public.set_reminder_consent(false, 'v1'); reset role;
select r.verdict(exists (select 1 from public.outbox where member_id = :M1 and template = 'deadline_reminder' and status in ('pending','sending')), 'I11', 'reminder consent off cancels queued reminders');
rollback;

-- ================================================================ F. GB050 and the lifecycle (LOG-22, GB-F-013)
begin;
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0060-0000000000f1', 'g3-lifecycle', '00000000-0000-0000-0000-00000000000a', 'G3 Lifecycle Award', 'scholarship', '{engineering}',
  'An award used by the G3 lifecycle attacks; long enough to satisfy the summary rule.', 'https://example.org/g3');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('00000000-0000-0000-0060-0000000000c1', '00000000-0000-0000-0060-0000000000f1', 'past', now() - interval '2 days', 'https://example.org/g3', 'https://example.org/g3/apply'),
 ('00000000-0000-0000-0060-0000000000c2', '00000000-0000-0000-0060-0000000000f1', 'soon', now() + interval '1 hour', 'https://example.org/g3', 'https://example.org/g3/apply2');
insert into public.cycle_evidence(cycle_id, field, url, quote) values
 ('00000000-0000-0000-0060-0000000000c1', 'deadline', 'https://example.org/g3', 'Closes on the date shown.'),
 ('00000000-0000-0000-0060-0000000000c2', 'deadline', 'https://example.org/g3', 'Closes on the date shown.');
select r.as_user('authenticated', :A1);
do $$ begin perform public.publish_cycle('00000000-0000-0000-0060-0000000000c1'); perform r.verdict(true, 'LOG-22', 'admin published a past-deadline cycle');
exception when others then perform r.verdict(false, 'LOG-22', 'past-deadline publish refused, admins included: ' || left(sqlerrm, 60)); end $$;
select public.publish_cycle('00000000-0000-0000-0060-0000000000c2');
reset role;
select public.expire_cycles(now() + interval '2 hours');
select r.legit('GB050', 'cycle closed by expiry: status=' || (select status from public.cycle where id = '00000000-0000-0000-0060-0000000000c2'));
-- the organiser extends the deadline: an editor corrects it and republishes the closed cycle
update public.cycle set deadline_at = now() + interval '30 days' where id = '00000000-0000-0000-0060-0000000000c2';
select r.as_user('authenticated', :E2);
do $$ begin perform public.publish_cycle('00000000-0000-0000-0060-0000000000c2');
  perform r.legit('GB050', 'extension of a CLOSED cycle republished by an editor: status=' || (select status from public.cycle where id = '00000000-0000-0000-0060-0000000000c2'));
exception when others then perform r.verdict(true, 'GB050', 'a legitimate extension of a closed cycle is refused: ' || left(sqlerrm, 80)); end $$;
reset role;
rollback;
begin;    -- a false-positive quarantine whose deadline passes before an admin looks can never become a "closed" record again
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0060-0000000000f2', 'g3-quarantine', '00000000-0000-0000-0000-00000000000a', 'G3 Quarantine Award', 'scholarship', '{engineering}',
  'An award used by the G3 lifecycle attacks; long enough to satisfy the summary rule.', 'https://example.org/g3q');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('00000000-0000-0000-0060-0000000000c3', '00000000-0000-0000-0060-0000000000f2', 'q', now() + interval '1 hour', 'https://example.org/g3q', 'https://example.org/g3q/apply');
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0060-0000000000c3', 'deadline', 'https://example.org/g3q', 'Closes on the date shown.');
select r.as_user('authenticated', :E1); select public.publish_cycle('00000000-0000-0000-0060-0000000000c3'); reset role;
select public.submit_report('00000000-0000-0000-0060-0000000000c3', 'scam', 'x', 'qa'), public.submit_report('00000000-0000-0000-0060-0000000000c3', 'scam', 'x', 'qb');
select r.info('GB050', 'quarantined cycle: expire_cycles closes only published cycles, so it stays quarantined after its deadline; an admin release then needs a NEW version, which GB050 refuses once the deadline has passed (reinstate -> in_review is the only exit)');
rollback;

