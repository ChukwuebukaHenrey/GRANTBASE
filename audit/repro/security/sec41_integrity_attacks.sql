-- SEC-41..47 (G1d, cycle 2): attacks on the corrections in db/migrations/0007_integrity.sql.
-- Runs inside BEGIN ... ROLLBACK against the run.sh baseline (00_fixtures.sql: editor1 e1, editor2 e2, admin a1, member b1,
-- published listing C1 on example.org). Every line prints
--   secure      <id> : <the expected-secure behaviour held>       VULNERABLE  <id> : <observed insecure behaviour>
--   legit-ok    <id> : <a legitimate flow still works>             LEGIT-BROKEN <id> : <a legitimate flow is refused>
-- Run: psql -X -q -d <repro db> -f audit/repro/security/sec41_integrity_attacks.sql 2>&1 | sed -n 's/^.*NOTICE:  //p'
\set QUIET on
begin;
create or replace function r.try(q text) returns text language plpgsql as $$
declare res text;
begin execute q into res; return coalesce(res, 'OK');
exception when others then return 'ERROR ' || sqlerrm; end $$;
-- expected to be refused
create or replace function r.refused(p_id text, p_what text, q text) returns void language plpgsql as $$
declare res text := r.try(q);
begin perform r.verdict(res not like 'ERROR%', p_id, p_what || ' -> ' || left(res, 150)); end $$;
-- a legitimate flow, expected to work
create or replace function r.works(p_id text, p_what text, q text) returns void language plpgsql as $$
declare res text := r.try(q);
begin
  if res like 'ERROR%' then raise notice 'LEGIT-BROKEN % : % -> %', p_id, p_what, left(res, 150);
  else raise notice 'legit-ok    % : % -> %', p_id, p_what, left(res, 150); end if;
end $$;
grant execute on function r.try(text), r.refused(text, text, text), r.works(text, text, text) to anon, authenticated, service_role;

-- fixture rows below are written by the owner with no signed-in user ("nobody" authored them)
select set_config('request.jwt.claims', '', false);
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score) values
 ('00000000-0000-0000-0041-0000000000c2', '00000000-0000-0000-0000-0000000000f1', 'g1d medium', now() + interval '20 days',
  'https://example.org/scholarship', 'https://apply.example.org/medium', 25),
 ('00000000-0000-0000-0041-0000000000c4', '00000000-0000-0000-0000-0000000000f1', 'g1d risky', now() + interval '20 days',
  'https://example.org/scholarship', 'https://apply.example.org/risky', 30);
insert into public.cycle_evidence(cycle_id, field, url, quote) values
 ('00000000-0000-0000-0041-0000000000c2', 'deadline', 'https://example.org/scholarship', 'Applications close on the date shown.'),
 ('00000000-0000-0000-0041-0000000000c2', 'benefit', 'https://example.org/scholarship', 'Full tuition for one year.'),
 ('00000000-0000-0000-0041-0000000000c4', 'deadline', 'https://example.org/scholarship', 'Applications close on the date shown.');

-- ======================================================================== A. status machine (SEC-01, SEC-10c, LOG-02)
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
do $$ declare s text; begin
  foreach s in array array['closed','draft','in_review','archived','withdrawn','quarantined'] loop
    perform r.refused('SEC-01', 'editor: published -> ' || s || ' by plain UPDATE',
      format($q$update public.cycle set status = %L where id = '00000000-0000-0000-0000-0000000000c1' returning status$q$, s));
  end loop;
  foreach s in array array['in_review','published','closed','withdrawn','quarantined','archived'] loop
    perform r.refused('SEC-10', 'editor: INSERT a cycle as ' || s,
      format($q$insert into public.cycle(id, programme_id, label, deadline_at, official_url, status) values
        (gen_random_uuid(), '00000000-0000-0000-0000-0000000000f1', 'x', now() + interval '9 days', 'https://example.org/s', %L) returning status$q$, s));
  end loop;
end $$;
select r.refused('SEC-01', 'editor: ALTER TABLE cycle DISABLE TRIGGER cycle_guard', $q$alter table public.cycle disable trigger cycle_guard$q$);
select r.refused('SEC-01', 'editor: ALTER TABLE cycle DISABLE TRIGGER USER', $q$alter table public.cycle disable trigger user$q$);
select set_config('app.via_rpc', 'on', true), set_config('app.publishing', '00000000-0000-0000-0000-0000000000c1', true);
select r.refused('SEC-01', 'editor with app.via_rpc=on and app.publishing set (old GUC trust): published -> draft',
  $q$update public.cycle set status = 'draft' where id = '00000000-0000-0000-0000-0000000000c1' returning status$q$);
select r.refused('GB045', 'editor with app.publishing set: INSERT publication_version',
  $q$insert into public.publication_version(cycle_id, snapshot, snapshot_hash, approved_by) values ('00000000-0000-0000-0000-0000000000c1', '{}', 'x', '00000000-0000-0000-0000-0000000000e1') returning id::text$q$);
select set_config('app.via_rpc', '', true), set_config('app.publishing', '', true);
reset role;

-- quarantine C1 through two reports, then try every editor path back
select r.as_user('service_role', null);
select public.submit_report('00000000-0000-0000-0000-0000000000c1', 'scam', 'x', 'g1d-rep-1');
select public.submit_report('00000000-0000-0000-0000-0000000000c1', 'scam', 'x', 'g1d-rep-2');
reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select r.refused('SEC-01', 'editor: quarantined -> in_review', $q$update public.cycle set status = 'in_review' where id = '00000000-0000-0000-0000-0000000000c1' returning status$q$);
select r.refused('SEC-01', 'editor: publish_cycle on the quarantined cycle', $q$select public.publish_cycle('00000000-0000-0000-0000-0000000000c1')::text$q$);
select r.works('SEC-01', 'editor: withdraw_cycle on the quarantined cycle (allowed: quarantined -> withdrawn)',
  $q$select public.withdraw_cycle('00000000-0000-0000-0000-0000000000c1', 'g1d: confirmed scam')::text$q$);
select r.refused('SEC-01', 'editor: withdrawn -> in_review', $q$update public.cycle set status = 'in_review' where id = '00000000-0000-0000-0000-0000000000c1' returning status$q$);
select r.refused('SEC-01', 'editor: reinstate_cycle (admin only)', $q$select public.reinstate_cycle('00000000-0000-0000-0000-0000000000c1', 'x')::text$q$);
select r.refused('SEC-01', 'editor: publish_cycle on the withdrawn cycle', $q$select public.publish_cycle('00000000-0000-0000-0000-0000000000c1')::text$q$);
reset role;
select r.verdict(exists (select 1 from public.v_public_cycle where cycle_id = '00000000-0000-0000-0000-0000000000c1'), 'SEC-01',
                 'withdrawn C1 is absent from v_public_cycle');

-- service_role (the Worker / dispatcher key) is an "API role" in 0007's model, but it may EXECUTE every app.* function
select r.as_user('service_role', null);
select r.refused('SEC-01', 'service_role: withdrawn -> in_review by plain UPDATE', $q$update public.cycle set status = 'in_review' where id = '00000000-0000-0000-0000-0000000000c1' returning status$q$);
select r.refused('SEC-46', 'service_role: app.set_status(withdrawn C1, ''in_review'') (the reinstate transition, without an admin)',
  $q$select app.set_status('00000000-0000-0000-0000-0000000000c1', 'in_review')::text$q$);
reset role;
select r.verdict((select status from public.cycle where id = '00000000-0000-0000-0000-0000000000c1') = 'in_review', 'SEC-46',
                 'status of the withdrawn scam C1 after service_role called app.set_status: ' || (select status from public.cycle where id = '00000000-0000-0000-0000-0000000000c1'));

-- ======================================================================== B. authorship cannot be forged by an editor
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select r.refused('SEC-07', 'editor: read app.content_author', $q$select count(*)::text from app.content_author$q$);
select r.refused('SEC-07', 'editor: rewrite app.content_author', $q$update app.content_author set author = '00000000-0000-0000-0000-0000000000e2' returning item$q$);
select r.refused('SEC-07', 'editor: app.record_authorship(C2, editor2) (definer that takes the actor as an argument)',
  $q$select app.record_authorship('00000000-0000-0000-0041-0000000000c2', '00000000-0000-0000-0000-0000000000e2')::text$q$);
select r.refused('SEC-07', 'editor: app.authored_unapproved oracle', $q$select app.authored_unapproved('00000000-0000-0000-0041-0000000000c2', '00000000-0000-0000-0000-0000000000e1')::text$q$);
reset role;
select r.verdict(exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                         where n.nspname in ('public','app') and p.prosecdef and pg_get_functiondef(p.oid) ~ 'request\.jwt'),
                 'SEC-07', 'no SECURITY DEFINER function reads request.jwt.* directly (identity only through auth.uid())');
select r.verdict(has_function_privilege('service_role', 'app.record_authorship(uuid,uuid)', 'execute'), 'SEC-46',
                 'service_role may EXECUTE app.record_authorship(cycle, any actor) and so rewrite four-eyes authorship');

-- ======================================================================== C. four-eyes split across tables (SEC-07b, LOG-14)
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e2');
select r.works('LOG-14', 'editor2 publishes medium-risk C2 that nobody signed-in wrote', $q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c2')::text$q$);
reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
update public.cycle_evidence set quote = 'Shortlisted applicants complete verification with our partner agent on WhatsApp.'
 where cycle_id = '00000000-0000-0000-0041-0000000000c2' and field = 'benefit';
select r.refused('SEC-07', 'editor1 rewrote an evidence quote of C2, then publishes alone', $q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c2')::text$q$);
reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e2');
delete from public.cycle_evidence where cycle_id = '00000000-0000-0000-0041-0000000000c2' and field = 'deadline';   -- console save: delete + re-insert
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0041-0000000000c2', 'deadline', 'https://example.org/scholarship', 'Applications close on the date shown.');
update public.cycle set benefit = benefit, risk_score = risk_score where id = '00000000-0000-0000-0041-0000000000c2';
select r.works('LOG-14', 'editor2 (console save that changes nothing, then Publish) approves editor1''s change', $q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c2')::text$q$);
reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
update public.programme set summary = 'Shortlisted candidates confirm their place with our partner agent on WhatsApp within 48 hours of the email.'
 where id = '00000000-0000-0000-0000-0000000000f1';
select r.refused('SEC-07', 'editor1 changed the programme summary, then publishes C2 alone', $q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c2')::text$q$);
update public.organisation set name = 'Example Foundation (Agent Desk)' where id = '00000000-0000-0000-0000-00000000000a';
select r.refused('SEC-07', 'editor1 changed the organisation name, then publishes C2 alone', $q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c2')::text$q$);
insert into public.eligibility_spec(cycle_id, rule) values ('00000000-0000-0000-0041-0000000000c2', '{"kind":"pred","id":"x","pred":{"field":"citizenship","value":["NG"]}}');
select r.refused('SEC-07', 'editor1 added an eligibility rule, then publishes C2 alone', $q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c2')::text$q$);
reset role;

-- C6: programme-level content is attributed to whoever creates the NEXT cycle, not to who wrote it.
-- editor1's unapproved summary (above) is on programme f1. editor2 adds the next intake (ordinary workflow); editor1 publishes it.
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e2');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score) values
 ('00000000-0000-0000-0041-0000000000c3', '00000000-0000-0000-0000-0000000000f1', '2028 intake', now() + interval '60 days',
  'https://example.org/scholarship', 'https://apply.example.org/2028', 25);
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0041-0000000000c3', 'deadline', 'https://example.org/scholarship', 'The 2028 round closes on the date shown.');
reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
create temp table g1d_c6 as select r.try($q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c3')::text$q$) as res;
reset role;
select r.verdict((select res from g1d_c6) not like 'ERROR%', 'SEC-42',
  'editor1 published medium-risk C3 alone, approving the programme summary and organisation name editor1 wrote: ' || left((select res from g1d_c6), 80)
  || ' | public summary now: ' || left((select doc ->> 'summary' from public.v_public_cycle where cycle_id = '00000000-0000-0000-0041-0000000000c3'), 60)
  || ' | org_name: ' || coalesce((select doc ->> 'org_name' from public.v_public_cycle where cycle_id = '00000000-0000-0000-0041-0000000000c3'), '-'));

-- ======================================================================== D. risk floor and clones (LOG-03b, LOG-15)
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select r.refused('LOG-03', 'editor lowers C4''s risk 30 -> 0', $q$update public.cycle set risk_score = 0 where id = '00000000-0000-0000-0041-0000000000c4' returning risk_score::text$q$);
-- control: a clone in a new programme with the SAME link inherits risk 30 (and editor1 authored it: GB034)
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0041-0000000000f5', 'g1d-clone-programme', '00000000-0000-0000-0000-00000000000a', 'Example Scholars Programme', 'scholarship',
  '{engineering}', 'An annual tuition scholarship for Nigerian engineering undergraduates in 200 to 400 level.', 'https://example.org/scholarship');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score) values
 ('00000000-0000-0000-0041-0000000000c5', '00000000-0000-0000-0041-0000000000f5', '2027', now() + interval '20 days', 'https://example.org/scholarship', 'https://apply.example.org/risky', 0),
 ('00000000-0000-0000-0041-0000000000c6', '00000000-0000-0000-0041-0000000000f5', '2027 b', now() + interval '20 days', 'https://example.org/scholarship', 'https://apply.example.org/risky?ref=g1d', 0),
 ('00000000-0000-0000-0041-0000000000c7', '00000000-0000-0000-0041-0000000000f5', '2027 c', now() + interval '20 days', 'https://example.org/scholarship', 'https://apply.example.org/risky/', 0);
insert into public.cycle_evidence(cycle_id, field, url, quote) values
 ('00000000-0000-0000-0041-0000000000c5', 'deadline', 'https://example.org/scholarship', 'Applications close on the date shown.'),
 ('00000000-0000-0000-0041-0000000000c6', 'deadline', 'https://example.org/scholarship', 'Applications close on the date shown.'),
 ('00000000-0000-0000-0041-0000000000c7', 'deadline', 'https://example.org/scholarship', 'Applications close on the date shown.');
select r.refused('LOG-03', 'clone of risk-30 C4 with the same link in a new programme, published alone', $q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c5')::text$q$);
create temp table g1d_d as select r.try($q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c6')::text$q$) as q, r.try($q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c7')::text$q$) as s;
reset role;
select r.verdict((select q from g1d_d) not like 'ERROR%', 'SEC-43', 'clone of risk-30 C4 (same organisation, same page + "?ref=g1d") in a new programme, risk 0, published alone: ' || left((select q from g1d_d), 60)
                 || ' | stored risk=' || coalesce((select risk_score::text from public.publication_version where cycle_id = '00000000-0000-0000-0041-0000000000c6' order by id desc limit 1), '-'));
select r.verdict((select s from g1d_d) not like 'ERROR%', 'SEC-43', 'same, with only a trailing slash added: ' || left((select s from g1d_d), 60));

-- ======================================================================== E. organisation domain (GB040, SEC-07a, LOG-03a)
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select r.refused('SEC-07', 'editor: INSERT organisation with an official_domain', $q$insert into public.organisation(name, official_domain) values ('Mastercard Foundation', 'mastercadfdn.org') returning id::text$q$);
select r.refused('SEC-07', 'editor: UPDATE organisation.official_domain', $q$update public.organisation set official_domain = 'evil.example' where id = '00000000-0000-0000-0000-00000000000a' returning official_domain$q$);
select r.refused('SEC-07', 'editor: UPDATE organisation.verified_at', $q$update public.organisation set verified_at = now() where id = '00000000-0000-0000-0000-00000000000a' returning verified_at::text$q$);
-- new organisation without a domain + repointed programme: off-domain needs an admin
insert into public.organisation(id, name) values ('00000000-0000-0000-0041-00000000000b', 'Mastercard Foundation');
update public.programme set org_id = '00000000-0000-0000-0041-00000000000b' where id = '00000000-0000-0000-0041-0000000000f5';
update public.cycle set apply_url = 'https://mastercadfdn.org/apply' where id = '00000000-0000-0000-0041-0000000000c5';
select r.refused('SEC-07', 'editor: new domain-less organisation + repointed programme + off-domain link, published alone', $q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c5')::text$q$);
reset role;
-- an admin legitimately sets the domain of a real organisation whose domain also hosts user content
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1');
insert into public.organisation(id, name, official_domain) values ('00000000-0000-0000-0041-00000000000c', 'Google Africa', 'google.com');
select r.refused('SEC-44', 'admin: organisation.official_domain on a public suffix (com.ng)', $q$insert into public.organisation(name, official_domain) values ('Some Ng Company', 'com.ng') returning official_domain$q$);
reset role;
select r.verdict(false, 'SEC-44', 'organisation_audit recorded the admin''s domain change: '
       || coalesce((select detail ->> 'official_domain' from public.admin_event where entity = 'organisation' and entity_id = '00000000-0000-0000-0041-00000000000c' limit 1), 'NOTHING'));
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
update public.programme set org_id = '00000000-0000-0000-0041-00000000000c', name = 'Google Africa Developer Scholarship' where id = '00000000-0000-0000-0041-0000000000f5';
update public.cycle set apply_url = 'https://docs.google.com/forms/d/e/1FAIpQLSf-attacker-form/viewform', official_url = 'https://developers.google.com/'
 where id = '00000000-0000-0000-0041-0000000000c5';
create temp table g1d_e as select r.try($q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c5')::text$q$) as res;
reset role;
select r.verdict((select res from g1d_e) not like 'ERROR%', 'SEC-44',
  'editor alone published an apply link to an arbitrary Google Form by attaching the programme to the admin-verified google.com organisation: '
  || left((select res from g1d_e), 60) || ' | app.is_shared_host(docs.google.com)=' || app.is_shared_host('docs.google.com'));
select r.as_user('service_role', null);
select r.verdict((public.go_resolve('00000000-0000-0000-0041-0000000000c5', null, 'g1d-e', 'browser', false, 'web') ->> 'outcome') = 'redirect', 'SEC-44',
  '/go outcome for that listing: ' || (public.go_resolve('00000000-0000-0000-0041-0000000000c5', null, 'g1d-e2', 'browser', false, 'web') ->> 'outcome'));
reset role;

-- ======================================================================== F. verified eligibility rules (GB041, LOG-03c)
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
insert into public.eligibility_spec(cycle_id, rule, encoded_by) values ('00000000-0000-0000-0041-0000000000c4', '{"kind":"pred","id":"a","pred":{"field":"age","max":30}}', '00000000-0000-0000-0000-0000000000e2');
reset role;
select r.verdict((select encoded_by from public.eligibility_spec where cycle_id = '00000000-0000-0000-0041-0000000000c4') <> '00000000-0000-0000-0000-0000000000e1', 'LOG-03',
                 'encoded_by is stamped from the session even when the request names editor2');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select r.refused('LOG-03', 'editor1 marks own rule verified naming editor2 as second encoder',
  $q$update public.eligibility_spec set verified = true, second_encoded_by = '00000000-0000-0000-0000-0000000000e2' where cycle_id = '00000000-0000-0000-0041-0000000000c4' returning verified::text$q$);
reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e2');
select r.works('LOG-03', 'editor2 verifies editor1''s rule', $q$update public.eligibility_spec set verified = true, second_encoded_by = '00000000-0000-0000-0000-0000000000e2' where cycle_id = '00000000-0000-0000-0041-0000000000c4' returning verified::text$q$);
reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select r.refused('LOG-03', 'editor1 changes the verified rule and keeps verified', $q$update public.eligibility_spec set rule = '{"kind":"pred","id":"a","pred":{"field":"age","max":99}}' where cycle_id = '00000000-0000-0000-0041-0000000000c4' returning verified::text$q$);
select r.refused('SEC-45', 'editor1 moves the verified rule to another cycle (cycle_id changed, still verified)',
  $q$update public.eligibility_spec set cycle_id = '00000000-0000-0000-0041-0000000000c7' where cycle_id = '00000000-0000-0000-0041-0000000000c4' returning verified::text || ' on ' || cycle_id$q$);
reset role;

-- ======================================================================== G. publication_version and the service role (GB045)
select r.as_user('service_role', null);
select set_config('app.publishing', '00000000-0000-0000-0041-0000000000c2', true);
select r.refused('GB045', 'service_role with app.publishing set: INSERT publication_version',
  $q$insert into public.publication_version(cycle_id, snapshot, snapshot_hash, approved_by) values ('00000000-0000-0000-0041-0000000000c2', '{}', 'x', '00000000-0000-0000-0000-0000000000e1') returning id::text$q$);
select set_config('app.publishing', '', true);
select r.refused('GB045', 'service_role: rewrite an approved snapshot', $q$update public.publication_version set snapshot = '{}' where cycle_id = '00000000-0000-0000-0041-0000000000c2' returning id::text$q$);
reset role;
-- C2 has 3 versions; the last two re-approved the same link. A link correction then a DELETE of the newest version by service_role:
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1');
update public.cycle set apply_url = 'https://apply.example.org/medium-corrected' where id = '00000000-0000-0000-0041-0000000000c2';
select public.publish_cycle('00000000-0000-0000-0041-0000000000c2');
reset role;
select r.as_user('service_role', null);
select r.refused('SEC-46', 'service_role: DELETE the newest approved version (rolls /go back to the pre-correction link)',
  $q$with d as (delete from public.publication_version where id = (select max(id) from public.publication_version where cycle_id = '00000000-0000-0000-0041-0000000000c2') returning id) select count(*)::text from d$q$);
select r.verdict((public.go_resolve('00000000-0000-0000-0041-0000000000c2', null, 'g1d-g', 'browser', false, 'web') ->> 'url') not like '%corrected', 'SEC-46',
  '/go target for C2 after that DELETE: ' || (public.go_resolve('00000000-0000-0000-0041-0000000000c2', null, 'g1d-g2', 'browser', false, 'web') ->> 'url'));
select r.refused('SEC-46', 'service_role: DELETE admin_event rows (audit trail)', $q$with d as (delete from public.admin_event where entity = 'organisation' returning 1) select count(*)::text from d$q$);
reset role;

-- ======================================================================== I. off-domain evidence links (GB031 intent; /p/{slug} renders them as plain <a href>)
select set_config('request.jwt.claims', '', false);
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0041-0000000000f9', 'g1d-evidence-programme', '00000000-0000-0000-0000-00000000000a', 'Example Research Grant', 'scholarship',
  '{engineering}', 'A small research grant for Nigerian engineering undergraduates in 300 and 400 level.', 'https://example.org/grant');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('00000000-0000-0000-0041-0000000000c9', '00000000-0000-0000-0041-0000000000f9', 'g1d evidence', now() + interval '20 days',
  'https://example.org/scholarship', 'https://apply.example.org/c9');
insert into public.cycle_evidence(cycle_id, field, url, quote) values
 ('00000000-0000-0000-0041-0000000000c9', 'deadline', 'https://example-foundation-portal.example/apply-now', 'Applications close on the date shown.');
create temp table g1d_i as select r.try($q$select public.publish_cycle('00000000-0000-0000-0041-0000000000c9')::text$q$) as res;
reset role;
select r.verdict((select res from g1d_i) not like 'ERROR%', 'SEC-49',
  'editor alone published a listing whose only evidence link is off the organisation''s domain (example-foundation-portal.example): '
  || left((select res from g1d_i), 50) || ' | stored risk=' || coalesce((select risk_score::text from public.publication_version where cycle_id = '00000000-0000-0000-0041-0000000000c9'), '-'));

-- ======================================================================== H. pending_versions (LOG-21 / GB-F-037)
select r.verdict(exists (select 1 from public.pending_versions() p join public.publication_version v on v.id = p.version_id
                         where v.cycle_id = '00000000-0000-0000-0000-0000000000c1'), 'LOG-21', 'pending_versions omits the withdrawn/reinstated C1');
rollback;
