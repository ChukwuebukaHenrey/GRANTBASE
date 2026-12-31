-- Publishing integrity (0007_integrity.sql): regression tests derived from the audit acceptance tests.
-- Findings: GB-F-010 (status machine), 011 (canonical links), 012 (self-certification: org domain, four-eyes, risk floor,
-- verified rules), 021/022 (/go outcomes, returned keys, placement, click ledger), 026 (function grants), 033-036 (source
-- registry), SEC-10b (save repoint), SEC-16 (click burst and cap).
-- Self-contained: own fixtures under ids 00000000-0000-0007-…; safe to run after 10_tests.sql and 40_sources.sql.
-- Spec: docs/02-database.md, docs/CANONICAL_SPEC.md §6.1, docs/audit/AUDIT-SECURITY.md, docs/audit/AUDIT-LOGIC.md.
\set QUIET on
create schema if not exists t;
create or replace function t.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function t.as_user(p_role text, p_sub uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case when p_sub is null then '' else json_build_object('sub', p_sub)::text end, false);
  execute format('set role %I', p_role);
end $$;
-- back to the migration owner with no signed-in user (so fixture writes are authored by nobody)
create or replace function t.as_owner() returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', '', false); execute 'reset role'; end $$;
-- run a statement as the current role: 'OK' or '<sqlstate> <message>'
create or replace function t.try(q text) returns text language plpgsql as $$
begin execute q; return 'OK'; exception when others then return sqlstate || ' ' || sqlerrm; end $$;
-- the statement must fail and its error must contain p_expect (a GB code or a sqlstate)
create or replace function t.refused(q text, p_expect text, msg text) returns void language plpgsql as $$
declare r text := t.try(q);
begin
  if r = 'OK' or position(p_expect in r) = 0 then raise exception 'FAIL: % (expected %, got %)', msg, p_expect, r; end if;
  raise notice 'ok - %', msg;
end $$;
create or replace function t.c7(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0007-0002-' || lpad(n::text, 12, '0'))::uuid $$;
-- a cycle with one evidence quote, written by whoever is the current role/user
create or replace function t.mk7(p_n int, p_prog uuid, p_apply text, p_risk int,
                                 p_quote text default 'Applications close on the date shown on this page.') returns uuid language sql as $$
  insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score)
  values (t.c7(p_n), p_prog, 'Cycle ' || p_n, now() + interval '30 days', 'https://integritytrust.org/fellowship', p_apply, p_risk);
  insert into public.cycle_evidence(cycle_id, field, url, quote) values (t.c7(p_n), 'deadline', 'https://integritytrust.org/fellowship', p_quote);
  select t.c7(p_n) $$;
create or replace function t.last_click(p_cycle uuid) returns public.click language sql as $$
  select * from public.click where cycle_id = p_cycle order by id desc limit 1 $$;
grant usage on schema t to anon, authenticated, service_role;
grant execute on all functions in schema t to anon, authenticated, service_role;

-- ------------------------------------------------------------------ fixtures (owner, no signed-in user)
select t.as_owner();
insert into auth.users(id, email, raw_user_meta_data) values
 ('00000000-0000-0007-0000-0000000000e1', 'int-editor1@grantbase.test', '{"is_adult":"true"}'),
 ('00000000-0000-0007-0000-0000000000e2', 'int-editor2@grantbase.test', '{"is_adult":"true"}'),
 ('00000000-0000-0007-0000-0000000000e3', 'int-editor3@grantbase.test', '{"is_adult":"true"}'),
 ('00000000-0000-0007-0000-0000000000a1', 'int-admin@grantbase.test',   '{"is_adult":"true"}'),
 ('00000000-0000-0007-0000-0000000000b1', 'int-member@example.test',    '{"is_adult":"true"}');
insert into public.staff(user_id, role) values
 ('00000000-0000-0007-0000-0000000000e1', 'editor'), ('00000000-0000-0007-0000-0000000000e2', 'editor'),
 ('00000000-0000-0007-0000-0000000000e3', 'editor'), ('00000000-0000-0007-0000-0000000000a1', 'admin');
insert into public.organisation(id, name, official_domain, allowed_subdomains) values   -- 0009: subdomains are trusted only when listed (SEC-44)
 ('00000000-0000-0007-0000-00000000000a', 'Integrity Trust', 'integritytrust.org', '{apply.integritytrust.org}');
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0007-0000-0000000000f1', 'integrity-trust-fellowship', '00000000-0000-0007-0000-00000000000a',
  'Integrity Trust Fellowship', 'scholarship', '{engineering}',
  'A yearly fellowship for final-year engineering students at Nigerian universities, paid in two instalments.', 'https://integritytrust.org/'),
 ('00000000-0000-0007-0000-0000000000f2', 'integrity-trust-award', '00000000-0000-0007-0000-00000000000a',
  'Integrity Trust Award', 'scholarship', '{engineering}',
  'A one-off award for student engineering projects with a social purpose, judged by a panel of practitioners.', 'https://integritytrust.org/award');

-- ================================================================== I. GB-F-010 status state machine (SEC-01, SEC-10c, LOG-02)
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.refused($q$insert into public.cycle(id, programme_id, label, deadline_at, official_url, status)
  values ('00000000-0000-0007-0002-000000000900', '00000000-0000-0007-0000-0000000000f1', 'x', now() + interval '9 days',
          'https://integritytrust.org/x', 'published')$q$, 'GB010', 'I01a an editor cannot INSERT a cycle as published (no evidence, snapshot or risk check)');
select t.refused($q$insert into public.cycle(id, programme_id, label, deadline_at, official_url, status)
  values ('00000000-0000-0007-0002-000000000900', '00000000-0000-0007-0000-0000000000f1', 'x', now() + interval '9 days',
          'https://integritytrust.org/x', 'in_review')$q$, 'GB010', 'I01b a new cycle starts as draft (in_review on insert is refused too)');
select t.as_owner();
select t.refused($q$insert into public.cycle(id, programme_id, label, deadline_at, official_url, status)
  values ('00000000-0000-0007-0002-000000000900', '00000000-0000-0007-0000-0000000000f1', 'x', now() + interval '9 days',
          'https://integritytrust.org/x', 'closed')$q$, 'GB010', 'I01c not even the owner can insert a cycle in a public state');

select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.mk7(1, '00000000-0000-0007-0000-0000000000f1', 'https://apply.integritytrust.org/c1', 0);
update public.cycle set status = 'in_review' where id = t.c7(1);
update public.cycle set status = 'draft' where id = t.c7(1);
select t.ok((select status from public.cycle where id = t.c7(1)) = 'draft', 'I02 an editor moves a draft to review and back (the only direct status change allowed)');
do $$ declare s text; begin
  foreach s in array array['published','closed','withdrawn','quarantined','archived'] loop
    perform t.refused(format('update public.cycle set status = %L where id = %L', s, t.c7(1)), 'GB010', 'I03 draft -> ' || s || ' by a direct update is refused');
  end loop; end $$;
select public.publish_cycle(t.c7(1));
select t.refused($q$update public.cycle set status = 'draft' where id = t.c7(1)$q$, 'GB010', 'I04a published -> draft by an editor is refused');
select t.refused($q$update public.cycle set status = 'closed' where id = t.c7(1)$q$, 'GB010', 'I04b published -> closed by an editor is refused (only expire_cycles closes)');
select public.withdraw_cycle(t.c7(1), 'suspected fee scam');
select t.refused($q$update public.cycle set status = 'closed' where id = t.c7(1)$q$, 'GB010', 'I05a withdrawn -> closed by an editor is refused');
select t.refused($q$update public.cycle set status = 'in_review' where id = t.c7(1)$q$, 'GB010', 'I05b withdrawn -> in_review by an editor is refused (admin reinstate only)');
select t.refused($q$update public.cycle set status = 'draft' where id = t.c7(1)$q$, 'GB010', 'I05c withdrawn -> draft by an editor is refused');
select t.refused($q$select public.publish_cycle(t.c7(1))$q$, 'GB022', 'I05d an editor cannot republish a withdrawn cycle');
select t.as_owner();
select t.refused($q$select app.set_status(t.c7(1), 'closed')$q$, 'GB010', 'I06a withdrawn -> closed is not a transition at all (not even the owner)');
select t.ok(not app.cycle_is_public(t.c7(1)) and not exists (select 1 from public.v_public_cycle where cycle_id = t.c7(1)),
            'I06b a withdrawn cycle does not resurface in the public catalogue');
select app.set_status(t.c7(1), 'archived');
select t.refused($q$select app.set_status(t.c7(1), 'published')$q$, 'GB010', 'I07a archived -> anything is refused');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000a1');
select t.refused($q$select public.publish_cycle(t.c7(1))$q$, 'GB022', 'I07b not even an admin can publish an archived cycle');

-- quarantine: only an admin brings it back
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.mk7(2, '00000000-0000-0007-0000-0000000000f1', 'https://apply.integritytrust.org/c2', 0);
select public.publish_cycle(t.c7(2));
select t.as_user('service_role', null);
select public.submit_report(t.c7(2), 'scam', 'asks for a fee', 'rep-i-1');
select public.submit_report(t.c7(2), 'scam', 'asks for a fee', 'rep-i-2');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.refused($q$update public.cycle set status = 'draft' where id = t.c7(2)$q$, 'GB010', 'I08a quarantined -> draft by an editor is refused');
select t.refused($q$select public.publish_cycle(t.c7(2))$q$, 'GB032', 'I08b an editor cannot republish a quarantined cycle');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000a1');
select public.reinstate_cycle(t.c7(2), 'reports were about a different listing');
select t.ok((select status from public.cycle where id = t.c7(2)) = 'in_review' and not exists (select 1 from public.edge_blocklist where cycle_id = t.c7(2)),
            'I08c an admin reinstates a quarantined cycle to review (block lifted; it must pass publish_cycle again)');
select public.publish_cycle(t.c7(2));
select t.ok((select status from public.cycle where id = t.c7(2)) = 'published', 'I08d after reinstatement the cycle is published through publish_cycle');

-- ================================================================== II. GB-F-011 canonical links (SEC-02, SEC-20, SEC-32)
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.mk7(3, '00000000-0000-0007-0000-0000000000f1', 'https://apply.integritytrust.org/c3', 0);
do $$ declare u text; begin
  foreach u in array array[
    'https://evil.example\.integritytrust.org/pay',      -- backslash: browsers go to evil.example
    'https://integritytrust.org:x@evil.example/pay',     -- userinfo with a colon
    'https://user@integritytrust.org/pay',               -- userinfo
    'https://integritytrust.org:443/pay',                -- port
    'https://integritytrust.org./pay',                   -- trailing dot
    'https://IntegrityTrust.org/pay',                    -- host not lowercase
    'https://integritytrust%2eorg/pay',                  -- percent-escape in the host
    'https://integritytrust.org /pay',                   -- space
    E'https://integritytrust.org\t/pay',                 -- tab
    'https://203.0.113.7/pay',                           -- IP literal
    'https://bücher.example/pay',                        -- Unicode host (only punycode is accepted)
    'http://integritytrust.org/pay', 'https:/integritytrust.org/pay', 'https://integritytrust..org/pay'] loop
    perform t.refused(format('update public.cycle set apply_url = %L where id = %L', u, t.c7(3)), 'GB042', 'I10 apply link refused: ' || u);
    if u <> 'https://IntegrityTrust.org/pay' then   -- an upper-case host reaches the same site: refused only to keep links canonical
      perform t.ok(not app.host_allowed(u, 'integritytrust.org', '{}'), 'I11 host_allowed is false for ' || u);
    end if;
  end loop; end $$;
select t.ok(app.valid_https_url('https://xn--bcher-kva.example/pay') and app.canonical_host('https://xn--bcher-kva.example/pay') = 'xn--bcher-kva.example'
            and app.canonical_host('https://bücher.example/pay') is null, 'I12 a punycode host is canonical; its Unicode form is not');
select t.ok(app.host_allowed('https://apply.integritytrust.org/f', 'integritytrust.org', '{apply.integritytrust.org}')   -- 0009: subdomains only when listed (SEC-44)
            and not app.host_allowed('https://apply.integritytrust.org/f', 'integritytrust.org', '{}')
            and not app.host_allowed('https://integritytrust.org.evil.example/f', 'integritytrust.org', '{}')
            and not app.host_allowed('https://evilintegritytrust.org/f', 'integritytrust.org', '{}'),
            'I13 the organisation domain allows itself, www. and listed subdomains, not look-alike suffixes or prefixes');
select t.refused($q$insert into public.cycle_evidence(cycle_id, field, url, quote) values (t.c7(3), 'deadline', 'https://integritytrust.org:x@evil.example/q', 'q')$q$,
                 'GB042', 'I14a an evidence link with userinfo is refused');
select t.refused($q$update public.programme set official_home_url = 'https://evil.example\.integritytrust.org/' where id = '00000000-0000-0007-0000-0000000000f2'$q$,
                 'GB042', 'I14b a programme home link with a backslash is refused');
select t.refused($q$update public.cycle set allowed_domains = '{Forms.Partner.com}' where id = t.c7(3)$q$, 'GB042', 'I14c an allowed domain must be a lowercase host');
select t.refused($q$update public.cycle set allowed_domains = '{forms.partner.com:443}' where id = t.c7(3)$q$, 'GB042', 'I14d an allowed domain cannot carry a port');
update public.cycle set allowed_domains = '{forms.partner.com}' where id = t.c7(3);
select t.ok((select allowed_domains = '{forms.partner.com}' from public.cycle where id = t.c7(3)), 'I14e a plain allowed domain is accepted');
select t.as_owner();   -- app.* risk helpers are not granted to API roles
select t.ok(app.snapshot_risk('{"apply_url":"https://integritytrust.org:x@bit.ly/abc","official_domain":"integritytrust.org"}') >= 45,
            'I15 structural risk sees where a browser really goes (userinfo hiding bit.ly: off-domain + shortener)');
-- a link stored before 0007 (owner write, no write-time check) is still refused at publish, for admins too
update public.cycle set apply_url = 'https://evil.example\.integritytrust.org/pay' where id = t.c7(3);
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000a1');
select t.refused($q$select public.publish_cycle(t.c7(3))$q$, 'GB042', 'I16 publish_cycle refuses an ambiguous link even for an admin');
select t.as_owner();
update public.cycle set apply_url = 'https://apply.integritytrust.org/c3' where id = t.c7(3);

-- ================================================================== III. GB-F-012 self-certification (SEC-07, LOG-03, LOG-14)
-- (a) organisation domain: admin-only, stamped and audited
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.refused($q$insert into public.organisation(id, name, official_domain) values ('00000000-0000-0007-0000-00000000000b', 'Mastercard Foundation', 'mastercadfdn.org')$q$,
                 'GB040', 'I20a an editor cannot create an organisation with an official domain (look-alike trust anchor)');
insert into public.organisation(id, name) values ('00000000-0000-0007-0000-00000000000c', 'New Trust');
select t.refused($q$update public.organisation set official_domain = 'evil.example' where id = '00000000-0000-0007-0000-00000000000a'$q$,
                 'GB040', 'I20b an editor cannot re-point an organisation''s official domain');
select t.refused($q$update public.organisation set verified_at = now() where id = '00000000-0000-0007-0000-00000000000c'$q$,
                 'GB040', 'I20c an editor cannot mark an organisation verified');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000a1');
update public.organisation set official_domain = 'newtrust.org' where id = '00000000-0000-0007-0000-00000000000c';
select t.ok((select verified_by = '00000000-0000-0007-0000-0000000000a1' and verified_at is not null from public.organisation where id = '00000000-0000-0007-0000-00000000000c'),
            'I21a an admin sets the domain and is recorded as having verified it');
select t.as_owner();
select t.ok(exists (select 1 from public.admin_event where entity = 'organisation' and entity_id = '00000000-0000-0007-0000-00000000000c'
                    and actor = '00000000-0000-0007-0000-0000000000a1' and detail ->> 'official_domain' = 'newtrust.org'),
            'I21b the domain change is in the audit log with the admin as actor');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000a1');
select t.refused($q$update public.organisation set official_domain = 'NewTrust.org' where id = '00000000-0000-0007-0000-00000000000c'$q$, '23514',
                 'I21c an official domain must be a lowercase host (check constraint)');
select t.refused($q$update public.organisation set official_domain = 'org' where id = '00000000-0000-0007-0000-00000000000c'$q$, '23514',
                 'I21d a single-label official domain (a whole TLD) is refused');
select t.refused($q$update public.organisation set official_domain = 'newtrust.org:443' where id = '00000000-0000-0007-0000-00000000000c'$q$, '23514',
                 'I21e an official domain with a port is refused (the check never evaluates to NULL)');

-- (b) four-eyes against the snapshot
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.mk7(10, '00000000-0000-0007-0000-0000000000f1', 'https://apply.integritytrust.org/c10', 25);
select t.refused($q$select public.publish_cycle(t.c7(10))$q$, 'GB034', 'I22a the editor who wrote a medium-risk listing cannot publish it');
-- editor 2 opens it in the console and presses Publish: the console saves first (same values; evidence deleted and re-inserted)
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e2');
update public.cycle set label = label, benefit = benefit, official_url = official_url, apply_url = apply_url, risk_score = risk_score where id = t.c7(10);
update public.programme set summary = summary, name = name where id = '00000000-0000-0007-0000-0000000000f1';
delete from public.cycle_evidence where cycle_id = t.c7(10);
insert into public.cycle_evidence(cycle_id, field, url, quote) values (t.c7(10), 'deadline', 'https://integritytrust.org/fellowship', 'Applications close on the date shown on this page.');
select t.ok(t.try($q$select public.publish_cycle(t.c7(10))$q$) = 'OK', 'I22b a second editor who changed nothing CAN publish it, even after a console save (LOG-14)');
select t.as_owner();
select t.ok((select risk_score from public.publication_version where cycle_id = t.c7(10) order by id desc limit 1) = 25, 'I22c the approved version records its risk');
-- the first editor rewrites the evidence: only someone else may approve that
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
update public.cycle_evidence set quote = 'Applications close at midnight Lagos time on the date shown.' where cycle_id = t.c7(10);
select t.refused($q$select public.publish_cycle(t.c7(10))$q$, 'GB034', 'I22d the same editor who changed the evidence is blocked (SEC-07b)');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e2');
select t.ok(t.try($q$select public.publish_cycle(t.c7(10))$q$) = 'OK', 'I22e a different editor approves that change');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
update public.programme set summary = 'A yearly fellowship for final-year engineering students in Nigeria, paid in two instalments each year.'
 where id = '00000000-0000-0007-0000-0000000000f1';
select t.refused($q$select public.publish_cycle(t.c7(10))$q$, 'GB034', 'I22f a programme summary edit counts as authoring the listing (SEC-07b)');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e2');
insert into public.cycle_evidence(cycle_id, field, url, quote) values (t.c7(10), 'benefit', 'https://integritytrust.org/fellowship', 'Fellows receive N500,000 in two instalments.');
select t.refused($q$select public.publish_cycle(t.c7(10))$q$, 'GB034', 'I22g editor 2 added a quote, so editor 2 cannot publish now either');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000a1');
select public.publish_cycle(t.c7(10));
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
delete from public.cycle_evidence where cycle_id = t.c7(10) and field = 'benefit';
select t.refused($q$select public.publish_cycle(t.c7(10))$q$, 'GB034', 'I22h removing a quote counts as authoring the change');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e2');
select t.ok(t.try($q$select public.publish_cycle(t.c7(10))$q$) = 'OK', 'I22i the other editor can approve the removal');

-- (c) risk floor computed server-side
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.mk7(11, '00000000-0000-0007-0000-0000000000f2', 'https://apply.integritytrust.org/c11', 0,
             'Shortlisted applicants pay a processing fee of N5,000 before the interview.');
select t.as_owner();   -- app.* risk helpers are not granted to API roles
select t.ok(app.risk_floor(t.c7(11)) >= 50, 'I23a fee wording in an evidence quote raises the server-side floor (editor score 0 ignored)');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.refused($q$select public.publish_cycle(t.c7(11))$q$, 'GB025', 'I23b an editor cannot publish a fee listing scored 0');
select t.mk7(12, '00000000-0000-0007-0000-0000000000f2', 'https://apply.integritytrust.org/c12', 0, 'There is no application fee. Applications close on the date shown.');
select t.as_owner();   -- app.* risk helpers are not granted to API roles
select t.ok(app.structural_risk(t.c7(12)) = 0 and not app.fee_text('There is no application fee') and app.fee_text('pay a registration fee'),
            'I23c "no application fee" is not a fee signal');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.ok(t.try($q$select public.publish_cycle(t.c7(12))$q$) = 'OK', 'I23d a low-risk listing is published by one editor');
select t.refused($q$update public.cycle set risk_score = 0 where id = t.c7(10)$q$, 'GB033', 'I23e an editor cannot lower a risk score');
-- clones inherit: same programme, or the same link in another programme
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score)
  values (t.c7(13), '00000000-0000-0007-0000-0000000000f2', 'Clone', now() + interval '30 days', 'https://integritytrust.org/fellowship',
          'https://apply.integritytrust.org/c10', 0);
insert into public.cycle_evidence(cycle_id, field, url, quote) values (t.c7(13), 'deadline', 'https://integritytrust.org/fellowship', 'Closes on the date shown.');
select t.mk7(14, '00000000-0000-0007-0000-0000000000f1', 'https://apply.integritytrust.org/c14', 0);
select t.as_owner();   -- app.* risk helpers are not granted to API roles
select t.ok(app.risk_floor(t.c7(13)) >= 25 and app.risk_floor(t.c7(14)) >= 25,
            'I23f a risk-0 clone inherits the risk of the cycle it copies (same link in another programme; same programme)');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.refused($q$select public.publish_cycle(t.c7(13))$q$, 'GB034', 'I23g so the cloning editor cannot publish it alone (LOG-03b)');

-- (d) verified eligibility rules need a different second encoder
select t.mk7(15, '00000000-0000-0007-0000-0000000000f2', 'https://apply.integritytrust.org/c15', 0);
select t.refused($q$insert into public.eligibility_spec(cycle_id, rule, encoded_by, second_encoded_by, verified)
  values (t.c7(15), '{"kind":"pred","id":"x","pred":{"field":"citizenship","value":["NG"]}}', '00000000-0000-0007-0000-0000000000e2',
          '00000000-0000-0007-0000-0000000000e1', true)$q$, 'GB041', 'I24a one editor cannot insert a rule as already verified');
insert into public.eligibility_spec(cycle_id, rule, encoded_by)
  values (t.c7(15), '{"kind":"pred","id":"x","pred":{"field":"citizenship","value":["NG"]}}', '00000000-0000-0007-0000-0000000000e2');
select t.ok((select encoded_by from public.eligibility_spec where cycle_id = t.c7(15)) = '00000000-0000-0007-0000-0000000000e1',
            'I24b the encoder is whoever wrote the rule (a forged encoded_by is replaced)');
select t.refused($q$update public.eligibility_spec set verified = true, second_encoded_by = '00000000-0000-0007-0000-0000000000e1' where cycle_id = t.c7(15)$q$,
                 'GB041', 'I24c the encoder cannot verify their own rule');
select t.refused($q$update public.eligibility_spec set verified = true, second_encoded_by = '00000000-0000-0007-0000-0000000000e2' where cycle_id = t.c7(15)$q$,
                 'GB041', 'I24d nor sign it off in a colleague''s name');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e2');
update public.eligibility_spec set verified = true, second_encoded_by = '00000000-0000-0007-0000-0000000000e2' where cycle_id = t.c7(15);
select t.ok((select verified from public.eligibility_spec where cycle_id = t.c7(15)), 'I24e a different editor, signed in, verifies the rule as written');
select t.refused($q$update public.eligibility_spec set rule = '{"kind":"pred","id":"x","pred":{"field":"citizenship","value":["GH"]}}' where cycle_id = t.c7(15)$q$,
                 'GB041', 'I24f a verified rule cannot be changed and stay verified');
update public.eligibility_spec set rule = '{"kind":"pred","id":"x","pred":{"field":"citizenship","value":["GH"]}}', verified = false, second_encoded_by = null
 where cycle_id = t.c7(15);
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
update public.eligibility_spec set verified = true, second_encoded_by = '00000000-0000-0007-0000-0000000000e1' where cycle_id = t.c7(15);
select t.ok((select verified and encoded_by = '00000000-0000-0007-0000-0000000000e2' from public.eligibility_spec where cycle_id = t.c7(15)),
            'I24g after a change by editor 2 (now the encoder), editor 1 can verify it');

-- (e) approved snapshots are written only by publish_cycle
select t.as_user('service_role', null);
select set_config('app.publishing', t.c7(12)::text, false);
select t.refused($q$insert into public.publication_version(cycle_id, snapshot, snapshot_hash, approved_by)
  values (t.c7(12), '{}', 'x', '00000000-0000-0007-0000-0000000000e1')$q$,
  'GB045', 'I25a setting app.publishing is not enough to forge a publication version');
select set_config('app.publishing', '', false);
select t.refused($q$update public.publication_version set snapshot = '{}' where cycle_id = t.c7(12)$q$, 'GB045', 'I25b an approved snapshot cannot be rewritten');

-- ================================================================== IV. GB-F-021/022 /go (LOG-15, LOG-16, SEC-16)
select t.as_user('service_role', null);
select t.ok((select array_agg(k order by k) from jsonb_object_keys(public.go_resolve(t.c7(12), null, 'ip-k', 'browser', false, 'web')) k)
            = array['allowed','allowed_domains','blocklisted','found','logged','official_domain','outcome','published_hours_ago','risk_score','slug','status','url'],
            'I30a go_resolve returns the documented keys');
select t.ok((select r ->> 'outcome' = 'redirect' and (r ->> 'allowed')::boolean and r ->> 'official_domain' = 'integritytrust.org'
                    and jsonb_typeof(r -> 'allowed_domains') = 'array' and r ->> 'url' = 'https://apply.integritytrust.org/c12'
             from public.go_resolve(t.c7(12), null, 'ip-k2', 'browser', false, 'web') r),
            'I30b a low-risk published listing redirects, with the approved domain for the Worker''s re-check');
select t.ok(public.go_resolve(t.c7(15), null, 'ip-k3', 'browser', false, 'web') = '{"found": false}'
            and public.go_resolve(gen_random_uuid(), null, 'ip-k4', 'browser', false, 'web') = '{"found": false}',
            'I30c a never-published cycle and an unknown id are not found');
select t.ok((select r ->> 'outcome' = 'interstitial' and (r ->> 'risk_score')::int = 25 from public.go_resolve(t.c7(10), null, 'ip-k5', 'browser', false, 'web') r)
            and (select is_filtered and filter_reason = 'interstitial' from t.last_click(t.c7(10))),
            'I30d a medium-risk listing published under 72 h ago gets the interstitial, and the click is not a delivered one');
-- admin-approved off-domain link (LOG-15a)
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000a1');
select t.mk7(20, '00000000-0000-0007-0000-0000000000f1', 'https://docs.google.com/forms/d/e/abc/viewform', 0);
select public.publish_cycle(t.c7(20));
select t.as_user('service_role', null);
select t.ok((select (r ->> 'allowed')::boolean and r -> 'allowed_domains' ? 'docs.google.com' and (r ->> 'risk_score')::int >= 25
             from public.go_resolve(t.c7(20), null, 'ip-k6', 'browser', false, 'web') r),
            'I31a an off-domain link an admin approved is reachable and its host is returned; off-domain still counts as risk');
-- fee listing published by an admin: /go uses the structural risk (LOG-15b)
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000a1');
select public.publish_cycle(t.c7(11));
select t.as_user('service_role', null);
select t.ok((select (r ->> 'risk_score')::int >= 50 and r ->> 'outcome' = 'interstitial' from public.go_resolve(t.c7(11), null, 'ip-k7', 'browser', false, 'web') r),
            'I31b /go reports the structural risk of a fee listing, not the editor''s 0');
-- recency follows the current link (LOG-15c)
select t.as_owner();
update public.publication_version set approved_at = now() - interval '100 hours' where cycle_id = t.c7(12);
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
update public.cycle set benefit = 'Tuition support' where id = t.c7(12);
select public.publish_cycle(t.c7(12));
select t.as_user('service_role', null);
select t.ok((public.go_resolve(t.c7(12), null, 'ip-k8', 'browser', false, 'web') ->> 'published_hours_ago')::numeric >= 99,
            'I32a republishing without changing the link keeps the link''s age');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
update public.cycle set apply_url = 'https://apply.integritytrust.org/c12-new' where id = t.c7(12);
select public.publish_cycle(t.c7(12));
select t.as_user('service_role', null);
select t.ok((public.go_resolve(t.c7(12), null, 'ip-k9', 'browser', false, 'web') ->> 'published_hours_ago')::numeric < 1,
            'I32b a changed link counts as newly published');
-- closed and withdrawn outcomes (LOG-16d)
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.mk7(21, '00000000-0000-0007-0000-0000000000f2', 'https://apply.integritytrust.org/c21', 0);
select public.publish_cycle(t.c7(21));
select t.as_owner();
select app.set_status(t.c7(21), 'closed');
select t.as_user('service_role', null);
select t.ok(public.go_resolve(t.c7(21), null, 'ip-k10', 'browser', false, 'web') ->> 'outcome' = 'closed'
            and (select is_filtered and filter_reason = 'closed' and outcome = 'closed' from t.last_click(t.c7(21))),
            'I33a a closed listing resolves to "closed" and the click is not counted as delivered');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select public.withdraw_cycle(t.c7(21), 'organiser cancelled');
select t.as_user('service_role', null);
select t.ok(public.go_resolve(t.c7(21), null, 'ip-k11', 'browser', false, 'web') ->> 'outcome' = 'blocked'
            and (select is_filtered and filter_reason = 'blocked' from t.last_click(t.c7(21))),
            'I33b a withdrawn listing is blocked and its click is filtered');
-- placement attribution (only an active placement of this cycle)
select t.as_owner();
insert into public.campaign(id, org_id, product, price_ngn, status) values
 ('00000000-0000-0007-0003-000000000001', '00000000-0000-0007-0000-00000000000a', 'sponsored_listing', 50000, 'active'),
 ('00000000-0000-0007-0003-000000000002', '00000000-0000-0007-0000-00000000000a', 'sponsored_listing', 50000, 'ended');
create temp table pl7 as
  with a as (insert into public.placement(campaign_id, cycle_id, slot, starts_at, ends_at) values
     ('00000000-0000-0007-0003-000000000001', t.c7(12), 'browse_inline', now() - interval '1 day', now() + interval '1 day') returning id),
   b as (insert into public.placement(campaign_id, cycle_id, slot, starts_at, ends_at) values
     ('00000000-0000-0007-0003-000000000001', t.c7(20), 'browse_inline', now() - interval '1 day', now() + interval '1 day') returning id),
   c as (insert into public.placement(campaign_id, cycle_id, slot, starts_at, ends_at) values
     ('00000000-0000-0007-0003-000000000002', t.c7(12), 'browse_inline', now() - interval '1 day', now() + interval '1 day') returning id)
  select (select id from a) as active_here, (select id from b) as other_cycle, (select id from c) as ended;
grant select on pl7 to service_role;
select t.as_user('service_role', null);
select public.go_resolve(p_cycle => t.c7(12), p_token => null, p_ip_hash => 'ip-p1', p_ua_class => 'browser', p_is_head => false, p_channel => 'web',
                          p_placement => (select active_here from pl7));   -- the Worker's named-argument shape with ?p=
select t.ok((select placement_id from t.last_click(t.c7(12))) = (select active_here from pl7), 'I34a an active placement of this cycle is attributed');
select public.go_resolve(t.c7(12), null, 'ip-p2', 'browser', false, 'web', (select other_cycle from pl7));
select t.ok((select placement_id from t.last_click(t.c7(12))) is null, 'I34b a placement of another cycle is not attributed');
select public.go_resolve(t.c7(12), null, 'ip-p3', 'browser', false, 'web', (select ended from pl7));
select t.ok((select placement_id from t.last_click(t.c7(12))) is null, 'I34c a placement of an ended campaign is not attributed');
select public.go_resolve(t.c7(12), null, 'ip-p4', 'browser', false, 'web', 999999999);
select t.ok((select placement_id from t.last_click(t.c7(12))) is null, 'I34d an unknown placement id is not attributed');
select public.go_resolve(p_cycle => t.c7(12), p_token => null, p_ip_hash => 'ip-p5', p_ua_class => 'browser', p_is_head => false, p_channel => 'web');
select t.ok((select placement_id is null and ip_hash = 'ip-p5' from t.last_click(t.c7(12))), 'I34e named calls without p_placement (the Worker''s usual shape) still work');
-- click hygiene
select public.go_resolve(t.c7(12), repeat('A', 8000), 'ip-h1', 'browser', false, 'WhatsApp!!');
select t.ok((select token is null and channel = 'other' from t.last_click(t.c7(12))), 'I35a an oversized token is dropped and an unknown channel stored as "other" (SEC-16)');
select public.go_resolve(t.c7(12), 'Ab_9-xYz', 'ip-h2', 'browser', false, 'email');
select t.ok((select token = 'Ab_9-xYz' and channel = 'email' and wat_day = (now() at time zone 'Africa/Lagos')::date from t.last_click(t.c7(12))),
            'I35b a well-formed token is kept; the click is dated by the Lagos day');
select public.go_resolve(t.c7(12), null, 'ip-h3', 'browser', true, 'web');
select t.ok((select is_filtered and filter_reason = 'head' from t.last_click(t.c7(12))), 'I35c HEAD requests are filtered as "head"');
select public.go_resolve(t.c7(12), null, 'ip-h4', 'prefetch', false, 'web');
select t.ok((select is_filtered and filter_reason = 'prefetch' from t.last_click(t.c7(12))), 'I35d prefetches are filtered');
-- SEC-16: 200 clicks from 200 rotating ip hashes in one burst
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.mk7(22, '00000000-0000-0007-0000-0000000000f2', 'https://apply.integritytrust.org/c22', 0);
select public.publish_cycle(t.c7(22));
select t.as_user('service_role', null);
do $$ declare redirects int := 0; begin
  for i in 1..200 loop
    if public.go_resolve(t.c7(22), null, 'rotating-' || i, 'browser', false, 'web') ->> 'outcome' = 'redirect' then redirects := redirects + 1; end if;
  end loop;
  perform t.ok(redirects = 200, 'I36a every request in a burst is still redirected (the click rules never block /go)');
end $$;
select t.ok((select count(*) filter (where not is_filtered) <= 30 and count(*) filter (where filter_reason = 'cycle_burst') >= 170 and count(*) = 200
             from public.click where cycle_id = t.c7(22)),
            'I36b a burst from rotating ip hashes yields at most 30 unfiltered clicks; the rest are flagged cycle_burst');
-- per-cycle per-day logging cap
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.mk7(23, '00000000-0000-0007-0000-0000000000f2', 'https://apply.integritytrust.org/c23', 0);
select public.publish_cycle(t.c7(23));
select t.as_owner();
insert into public.quota_counter(key, period_start, cap, used) values ('go_click:' || t.c7(23), (now() at time zone 'Africa/Lagos')::date, 10000, 9999);
select t.as_user('service_role', null);
select t.ok((public.go_resolve(t.c7(23), null, 'cap-1', 'browser', false, 'web') ->> 'logged')::boolean, 'I37a the last click under the daily cap is logged');
select t.ok((select r ->> 'logged' = 'false' and r ->> 'outcome' = 'redirect' from public.go_resolve(t.c7(23), null, 'cap-2', 'browser', false, 'web') r)
            and (select count(*) from public.click where cycle_id = t.c7(23)) = 1,
            'I37b past 10,000 rows a day the click is not stored, and the visitor is still redirected');
-- post-deploy verification waits only for public cycles (GB-F-037 / LOG-21)
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.mk7(24, '00000000-0000-0007-0000-0000000000f2', 'https://apply.integritytrust.org/c24', 0);
select public.publish_cycle(t.c7(24));
select t.as_user('service_role', null);
select public.submit_report(t.c7(24), 'scam', 'x', 'rep-p-1');
select public.submit_report(t.c7(24), 'scam', 'x', 'rep-p-2');
select t.ok(exists (select 1 from public.pending_versions() p join public.publication_version v on v.id = p.version_id where v.cycle_id = t.c7(23))
            and not exists (select 1 from public.pending_versions() p join public.publication_version v on v.id = p.version_id
                            where v.cycle_id in (t.c7(21), t.c7(24), t.c7(1))),
            'I38 pending_versions lists published cycles only, not withdrawn, quarantined or archived ones');

-- ================================================================== V. GB-F-026 function privileges (SEC-03)
select t.as_owner();
select t.ok((select string_agg(r.rolname || ' ' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', E'\n'
                               order by r.rolname, n.nspname, p.proname, pg_get_function_identity_arguments(p.oid))
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join (values ('anon'), ('authenticated')) r(rolname)
             where n.nspname in ('public', 'app') and has_function_privilege(r.rolname, p.oid, 'execute'))
            = $allow$anon app.cycle_is_public(p uuid)
anon app.is_admin()
anon app.is_staff()
anon app.public_references(doc jsonb)
authenticated app.admin_usage(p_days integer)
authenticated app.all_iso2(a text[])
authenticated app.browser_host(u text)
authenticated app.canonical_host(u text)
authenticated app.cycle_is_public(p uuid)
authenticated app.editor_rule(p_cycle_id uuid, p_revision text, p_evidence_id bigint, p_field text, p_values text[])
authenticated app.host_allowed(p_url text, p_org_domain text, p_allowed text[])
authenticated app.is_admin()
authenticated app.is_public_suffix(h text)
authenticated app.is_staff()
authenticated app.lock_editor_draft(p_cycle_id uuid, p_revision text)
authenticated app.public_references(doc jsonb)
authenticated app.site_host(h text)
authenticated app.title_tokens(p text)
authenticated app.trusted_writer()
authenticated app.url_host(u text)
authenticated app.valid_host(h text)
authenticated app.valid_https_url(u text)
authenticated public.admin_usage(p_days integer)
authenticated public.approve_source_feed(p_name text, p_url text, p_basis text, p_note text)
authenticated public.claim_source_feed(p_allowed text[])
authenticated public.create_calendar_token(p_token text)
authenticated public.delete_me()
authenticated public.duplicate_candidates(p_submission bigint, p_cycle uuid)
authenticated public.editor_eligibility_coverage()
authenticated public.finish_google_signup(p_confirm_adult boolean)
authenticated public.finish_source_feed(p_source uuid, p_lease uuid, p_result text, p_leads jsonb)
authenticated public.load_editor_draft(p_cycle_id uuid)
authenticated public.my_settings()
authenticated public.outbox_dead_letters(p_limit integer)
authenticated public.outbox_overview()
authenticated public.pause_source_feed(p_source uuid)
authenticated public.propose_editor_eligibility(p_cycle_id uuid, p_revision text, p_evidence_id bigint, p_field text, p_values text[])
authenticated public.publish_cycle(p_cycle uuid)
authenticated public.publish_editor_draft(p_cycle_id uuid, p_revision text, p_confirm_open boolean)
authenticated public.publish_reviewed_listing(p_cycle_id uuid, p_revision text)
authenticated public.record_source_check(p_source uuid, p_outcome text, p_note text, p_cycle uuid)
authenticated public.reinstate_cycle(p_cycle uuid, p_reason text)
authenticated public.resolve_report(p_report bigint, p_outcome text)
authenticated public.review_source_lead(p_lead bigint, p_decision text)
authenticated public.save_editor_draft(p_cycle_id uuid, p_revision text, p_programme jsonb, p_cycle jsonb, p_evidence jsonb)
authenticated public.set_reminder_consent(p_granted boolean, p_text_version text)
authenticated public.sources_due(p_as_of timestamp with time zone, p_limit integer)
authenticated public.verify_editor_eligibility(p_cycle_id uuid, p_revision text, p_evidence_id bigint, p_field text, p_values text[])
authenticated public.withdraw_cycle(p_cycle uuid, p_reason text)
authenticated public.withdraw_editor_draft(p_cycle_id uuid, p_revision text, p_reason text)$allow$,
            'I40a exactly the allowlisted functions are executable by anon and authenticated (a newly exposed function fails this test)');
select t.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                        where n.nspname in ('public', 'app') and p.prosecdef
                          and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
            'I40b every SECURITY DEFINER function pins its search_path');
select t.ok(not has_function_privilege('anon', 'app.set_status(uuid,text)', 'execute') and not has_function_privilege('authenticated', 'app.notify_savers(uuid,text,text)', 'execute')
            and not has_function_privilege('authenticated', 'public.go_resolve(uuid,text,text,text,boolean,text,bigint)', 'execute')
            and not has_function_privilege('anon', 'public.go_resolve(uuid,text,text,text,boolean,text)', 'execute')
            and has_function_privilege('service_role', 'public.go_resolve(uuid,text,text,text,boolean,text,bigint)', 'execute')
            and has_function_privilege('service_role', 'public.go_resolve(uuid,text,text,text,boolean,text)', 'execute'),
            'I40c set_status and notify_savers are not callable by API roles; both go_resolve forms are service-only');

-- ================================================================== VI. GB-F-033..036 source registry (SEC-20..23)
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
insert into public.source(id, name, url, kind) values
 ('00000000-0000-0007-0001-000000000001', 'Opps Aggregator', 'https://www.oppsaggr.example.com/', 'aggregator'),
 ('00000000-0000-0007-0001-000000000002', 'Integrity Opps page', 'https://facebook.com/integrityopps', 'social');
select t.as_owner();   -- is_secondary_url is internal (used by the evidence guard)
do $$ declare u text; begin
  foreach u in array array['https://oppsaggr.example.com/x', 'https://blog.oppsaggr.example.com/x', 'https://oppsaggr.example.com./x',
                           'https://integritytrust.org:x@oppsaggr.example.com/x', 'https://oppsaggr.example.com\.integritytrust.org/x',
                           'https://OPPSAGGR.example.com:443/x', 'https://m.facebook.com/integrityopps/posts/1',
                           'https://www.facebook.com:443/integrityopps/'] loop
    perform t.ok(app.is_secondary_url(u), 'I50 recognised as a secondary source: ' || u);
  end loop;
  foreach u in array array['https://facebook.com/integrityoppsfake', 'https://facebook.com/other', 'https://integritytrust.org/fellowship'] loop
    perform t.ok(not app.is_secondary_url(u), 'I51 not a secondary source: ' || u);
  end loop; end $$;
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
select t.refused($q$insert into public.cycle_evidence(cycle_id, field, url, quote) values (t.c7(15), 'deadline', 'https://blog.oppsaggr.example.com/post', 'q')$q$,
                 'GB037', 'I52 a quote from an aggregator registered with www. is refused on its apex''s subdomain (SEC-20)');
select t.refused($q$update public.source set kind = 'portal', is_primary = true where id = '00000000-0000-0007-0001-000000000001'$q$,
                 'GB043', 'I53a an editor cannot reclassify an aggregator as a primary portal (SEC-21)');
select t.refused($q$update public.source set url = 'https://oppsaggr-two.example.com/' where id = '00000000-0000-0007-0001-000000000001'$q$,
                 'GB043', 'I53b an editor cannot move a source to another address');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000a1');
update public.source set kind = 'partner' where id = '00000000-0000-0007-0001-000000000002';
select t.as_owner();
select t.ok(exists (select 1 from public.admin_event where entity = 'source' and entity_id = '00000000-0000-0007-0001-000000000002'
                    and actor = '00000000-0000-0007-0000-0000000000a1' and detail -> 'changed' ? 'kind'),
            'I53c an admin can reclassify a source, and it is audited');
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e1');
do $$ declare u text; begin
  foreach u in array array['https://edu.ng', 'https://www.gov.ng/', 'https://github.io/x', 'https://com.ng'] loop
    perform t.refused(format('insert into public.source(name, url, kind) values (%L, %L, %L)', 'Suffix ' || u, u, 'aggregator'), 'GB044',
                      'I54a a source cannot be registered on a public suffix: ' || u);
  end loop; end $$;
insert into public.source(name, url, kind) values ('Unilag scholarships', 'https://unilag.edu.ng/integrity-test', 'portal');
select t.ok(exists (select from public.source where url='https://unilag.edu.ng/integrity-test' and kind='portal'), 'I54b a host under a public suffix is accepted (SEC-22)');
-- SEC-23: a former editor's account can be erased; their check log stays, pseudonymous
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000e3');
insert into public.source(id, name, url, kind) values ('00000000-0000-0007-0001-000000000003', 'E3 portal', 'https://e3portal.example.org/', 'portal');
update public.source set permission_status = 'allowed', permission_basis = 'robots_txt', permission_note = 'robots.txt allows the listing page'
 where id = '00000000-0000-0007-0001-000000000003';
select public.record_source_check('00000000-0000-0007-0001-000000000003', 'no_change');
select t.as_owner();
delete from public.staff where user_id = '00000000-0000-0007-0000-0000000000e3';
select t.ok(t.try($q$delete from auth.users where id = '00000000-0000-0007-0000-0000000000e3'$q$) = 'OK', 'I55a a former editor''s account can be deleted (SEC-23)');
select t.ok((select count(*) = 1 and bool_and(checked_by is null) from public.source_check where source_id = '00000000-0000-0007-0001-000000000003')
            and (select created_by is null and permission_checked_by is null from public.source where id = '00000000-0000-0007-0001-000000000003'),
            'I55b their check log row remains with no link to the erased account');
select t.refused($q$update public.source_check set note = 'rewritten' where source_id = '00000000-0000-0007-0001-000000000003'$q$, '42501',
                 'I55c the check log is still append-only for any other change');

-- A published approval must retain its author. Removing staff access is
-- independent of the foreign key that guards the publication history.
begin;
delete from public.staff where user_id = '00000000-0000-0007-0000-0000000000e1';
select t.ok(not exists(select from public.staff where user_id='00000000-0000-0007-0000-0000000000e1')
  and exists(select from public.publication_version where cycle_id=t.c7(1) and approved_by='00000000-0000-0007-0000-0000000000e1'),
  'I55d revoking publishing access preserves the existing approval');
select t.refused($q$delete from auth.users where id='00000000-0000-0007-0000-0000000000e1'$q$, '23503',
  'I55e a referenced publisher cannot be erased without a history migration');
rollback;

-- ================================================================== VII. SEC-10b saves point only at public cycles
select t.as_user('authenticated', '00000000-0000-0007-0000-0000000000b1');
insert into public.save(member_id, cycle_id) values ('00000000-0000-0007-0000-0000000000b1', t.c7(12));
select t.refused($q$update public.save set cycle_id = t.c7(15) where member_id = '00000000-0000-0007-0000-0000000000b1'$q$, '42501',
                 'I60a a member cannot repoint a save at a draft cycle');
select t.refused($q$update public.save set cycle_id = gen_random_uuid() where member_id = '00000000-0000-0007-0000-0000000000b1'$q$, '42501',
                 'I60b a non-existent id gets the same refusal (no existence oracle)');
update public.save set remind_days = '{7}' where member_id = '00000000-0000-0007-0000-0000000000b1';
insert into public.save(member_id, cycle_id) values ('00000000-0000-0007-0000-0000000000b1', t.c7(12))
  on conflict (member_id, cycle_id) do update set member_id = excluded.member_id, cycle_id = excluded.cycle_id;
select t.ok((select remind_days = '{7}' from public.save where member_id = '00000000-0000-0007-0000-0000000000b1' and cycle_id = t.c7(12)),
            'I60c reminder changes and the site''s upsert re-save of a public cycle still work');
select t.refused($q$insert into public.save(member_id, cycle_id) values ('00000000-0000-0007-0000-0000000000b1', t.c7(15))$q$, '42501',
                 'I60d saving a draft is refused (insert policy, unchanged)');
select t.as_owner();
\echo ALL INTEGRITY TESTS PASSED
