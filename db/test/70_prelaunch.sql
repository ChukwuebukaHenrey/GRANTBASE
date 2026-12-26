-- Pre-launch follow-ups (0009_prelaunch.sql): regression tests derived from the audit acceptance tests.
-- Findings: GB-F-045 / SEC-44 (organisation domain trust), GB-F-046 / SEC-42 (authorship of programme and organisation text),
-- GB-F-047 / SEC-43 (risk inheritance by canonical link), GB-F-048 / SEC-49 (evidence links), GB-F-049 / SEC-47 (click ledger),
-- GB-F-051 / SEC-45 (verified rule moved), GB-F-054 / SEC-32 (raw spaces in links).
-- Self-contained: own fixtures under ids 00000000-0000-0009-…; safe to run after 50_integrity.sql.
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
create or replace function t.works(q text, msg text) returns void language plpgsql as $$
declare r text := t.try(q);
begin if r <> 'OK' then raise exception 'FAIL: % (got %)', msg, r; end if; raise notice 'ok - %', msg; end $$;
create or replace function t.c9(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0009-0002-' || lpad(n::text, 12, '0'))::uuid $$;
-- a cycle with one evidence quote, written by the current role/user
create or replace function t.mk9(p_n int, p_prog uuid, p_apply text, p_risk int, p_evidence text default 'https://prelaunch.org/fellowship') returns uuid language sql as $$
  insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score)
  values (t.c9(p_n), p_prog, 'Cycle ' || p_n, now() + interval '30 days', 'https://prelaunch.org/fellowship', p_apply, p_risk);
  insert into public.cycle_evidence(cycle_id, field, url, quote) values (t.c9(p_n), 'deadline', p_evidence, 'Applications close on the date shown on this page.');
  select t.c9(p_n) $$;
create or replace function t.last_click(p_cycle uuid) returns public.click language sql as $$ select * from public.click where cycle_id = p_cycle order by id desc limit 1 $$;
grant usage on schema t to anon, authenticated, service_role;
grant execute on all functions in schema t to anon, authenticated, service_role;

-- ------------------------------------------------------------------ fixtures (owner, no signed-in user)
select t.as_owner();
insert into auth.users(id, email, raw_user_meta_data) values
 ('00000000-0000-0009-0000-0000000000e1', 'pre-editor1@grantbase.test', '{"is_adult":"true"}'),
 ('00000000-0000-0009-0000-0000000000e2', 'pre-editor2@grantbase.test', '{"is_adult":"true"}'),
 ('00000000-0000-0009-0000-0000000000e3', 'pre-editor3@grantbase.test', '{"is_adult":"true"}'),
 ('00000000-0000-0009-0000-0000000000a1', 'pre-admin@grantbase.test',   '{"is_adult":"true"}');
insert into public.staff(user_id, role) values
 ('00000000-0000-0009-0000-0000000000e1', 'editor'), ('00000000-0000-0009-0000-0000000000e2', 'editor'),
 ('00000000-0000-0009-0000-0000000000e3', 'editor'), ('00000000-0000-0009-0000-0000000000a1', 'admin');
insert into public.organisation(id, name, official_domain) values
 ('00000000-0000-0009-0000-00000000000a', 'Prelaunch Trust', 'prelaunch.org'),
 ('00000000-0000-0009-0000-00000000000b', 'Google Africa', 'google.com');
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0009-0000-0000000000f1', 'prelaunch-fellowship', '00000000-0000-0009-0000-00000000000a', 'Prelaunch Fellowship', 'scholarship', '{engineering}',
  'A yearly fellowship for final-year engineering students at Nigerian universities, paid in two instalments.', 'https://prelaunch.org/'),
 ('00000000-0000-0009-0000-0000000000f2', 'prelaunch-award', '00000000-0000-0009-0000-00000000000a', 'Prelaunch Award', 'scholarship', '{engineering}',
  'A small yearly award for engineering students at Nigerian universities, paid as a single grant.', 'https://prelaunch.org/award'),
 ('00000000-0000-0009-0000-0000000000f5', 'prelaunch-risky', '00000000-0000-0009-0000-00000000000a', 'Prelaunch Risky Programme', 'scholarship', '{engineering}',
  'A programme a reviewer scored as risky after reports; its clones must inherit that score.', 'https://prelaunch.org/risky'),
 ('00000000-0000-0009-0000-0000000000f3', 'google-africa-scholarship', '00000000-0000-0009-0000-00000000000b', 'Google Africa Developer Scholarship', 'scholarship', '{computing}',
  'A scholarship for African developers, with training and mentoring over one year.', 'https://developers.google.com/');

-- ================================================================== I. GB-F-045 / SEC-44 organisation domain trust
select t.ok(app.host_allowed('https://prelaunch.org/a', 'prelaunch.org', '{}') and app.host_allowed('https://www.prelaunch.org/a', 'prelaunch.org', '{}')
            and not app.host_allowed('https://apply.prelaunch.org/a', 'prelaunch.org', '{}')
            and not app.host_allowed('https://evil.prelaunch.org.evil.example/a', 'prelaunch.org', '{}')
            and app.host_allowed('https://apply.prelaunch.org/a', 'prelaunch.org', '{apply.prelaunch.org}'),
            'P01 only the exact domain and www. are trusted; a subdomain needs the explicit list');
select t.ok(not app.host_allowed('https://docs.google.com/forms/d/e/x/viewform', 'google.com', '{}')
            and not app.host_allowed('https://docs.google.com/forms/d/e/x/viewform', 'google.com', '{docs.google.com}')
            and not app.host_allowed('https://someone.github.io/x', 'github.io', '{}') and not app.host_allowed('https://forms.gle/abc', 'forms.gle', '{forms.gle}'),
            'P02 a shared / user-content host is never trusted by host, whatever list it is on');
select t.ok(app.is_shared_host('docs.google.com') and app.is_shared_host('forms.gle') and app.is_shared_host('forms.office.com') and app.is_shared_host('sites.google.com')
            and app.is_shared_host('x.wixsite.com') and app.is_shared_host('a.blogspot.com') and app.is_shared_host('linktr.ee') and app.is_shared_host('bit.ly')
            and app.is_shared_host('tinyurl.com') and app.is_shared_host('foo.github.io') and app.is_shared_host('a.netlify.app') and app.is_shared_host('a.vercel.app')
            and app.is_shared_host('a.pages.dev') and not app.is_shared_host('prelaunch.org') and not app.is_shared_host('developers.google.com'),
            'P03 the built-in shared-host list');
-- editors cannot list subdomains or touch the domain; admins can, but not a public suffix or a shared host
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.refused($q$update public.organisation set allowed_subdomains = '{apply.prelaunch.org}' where id = '00000000-0000-0009-0000-00000000000a'$q$,
                 'GB040', 'P04a an editor cannot list trusted subdomains');
select t.refused($q$insert into public.organisation(name, allowed_subdomains) values ('Sneaky', '{a.b.org}')$q$, 'GB040', 'P04b an editor cannot create an organisation with trusted subdomains');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000a1');
select t.refused($q$update public.organisation set allowed_subdomains = '{apply.other.org}' where id = '00000000-0000-0009-0000-00000000000a'$q$, 'GB061', 'P05a a subdomain of another domain is refused');
select t.refused($q$update public.organisation set allowed_subdomains = '{prelaunch.org.evil.example}' where id = '00000000-0000-0009-0000-00000000000a'$q$, 'GB061', 'P05b a look-alike is refused');
select t.refused($q$update public.organisation set allowed_subdomains = '{sites.google.com}' where id = '00000000-0000-0009-0000-00000000000b'$q$, 'GB061', 'P05c a shared host cannot be listed, even as a subdomain of google.com');
select t.refused($q$insert into public.organisation(name, official_domain) values ('Ng Company', 'com.ng')$q$, 'GB060', 'P06a an admin cannot set a public suffix as an organisation domain');
select t.refused($q$insert into public.organisation(name, official_domain) values ('Blog Org', 'blogspot.com')$q$, 'GB060', 'P06b ... nor blogspot.com');
select t.refused($q$insert into public.organisation(name, official_domain) values ('Forms Org', 'forms.gle')$q$, 'GB060', 'P06c ... nor a form host');
select t.refused($q$insert into public.organisation(name, official_domain) values ('Pages Org', 'pages.dev')$q$, 'GB060', 'P06d ... nor a static-hosting root');
select t.refused($q$update public.organisation set official_domain = 'github.io' where id = '00000000-0000-0009-0000-00000000000a'$q$, 'GB060', 'P06e the same on UPDATE');
update public.organisation set official_domain = 'updated-prelaunch.org' where id = '00000000-0000-0009-0000-00000000000b';
select t.ok((select official_domain = 'updated-prelaunch.org' from public.organisation where id = '00000000-0000-0009-0000-00000000000b'),
            'P06f an ordinary organisation domain persists on UPDATE');
update public.organisation set official_domain = 'google.com' where id = '00000000-0000-0009-0000-00000000000b';
select t.as_owner();
select t.refused($q$insert into public.organisation(name, official_domain) values ('Owner Ng', 'com.ng')$q$, 'GB060', 'P06g even the migration owner cannot write a public suffix');
-- an editor cannot publish an unlisted subdomain link; once an admin lists it, the editor can
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.mk9(1, '00000000-0000-0009-0000-0000000000f1', 'https://apply.prelaunch.org/c1', 0);
select t.refused($q$select public.publish_cycle(t.c9(1))$q$, 'GB031', 'P07a an editor cannot publish a link on an unlisted subdomain');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000a1');
select t.works($q$update public.organisation set allowed_subdomains = '{apply.prelaunch.org}' where id = '00000000-0000-0009-0000-00000000000a'$q$, 'P07b an admin lists the subdomain');
select t.as_owner();
select t.ok((select detail -> 'changed' ? 'allowed_subdomains' and actor = '00000000-0000-0009-0000-0000000000a1'
             from public.admin_event where entity = 'organisation' and entity_id = '00000000-0000-0009-0000-00000000000a' order by id desc limit 1),
            'P07c the change of the list is audited with the admin as actor');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.works($q$select public.publish_cycle(t.c9(1))$q$, 'P07d the editor publishes it now');
select t.as_user('service_role', null);
select t.ok((select (r ->> 'allowed')::boolean and r -> 'allowed_domains' ? 'apply.prelaunch.org' and r ->> 'official_domain' = 'prelaunch.org'
             from public.go_resolve(t.c9(1), null, 'p-ip1', 'browser', false, 'web') r),
            'P07e /go allows it and returns the listed subdomain for the Worker re-check');
-- a sibling subdomain on the same organisation is still not trusted
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
update public.cycle set apply_url = 'https://other.prelaunch.org/c1' where id = t.c9(1);
select t.refused($q$select public.publish_cycle(t.c9(1))$q$, 'GB031', 'P07f a sibling subdomain that is not listed needs an admin');
update public.cycle set apply_url = 'https://apply.prelaunch.org/c1' where id = t.c9(1);
-- SEC-44 acceptance: an editor attaches a new programme to the admin-verified google.com organisation and links an arbitrary Google Form
select t.mk9(2, '00000000-0000-0009-0000-0000000000f3', 'https://docs.google.com/forms/d/e/1FAIpQLSf-attacker/viewform', 0, 'https://developers.google.com/');
update public.cycle set official_url = 'https://developers.google.com/' where id = t.c9(2);
select t.refused($q$select public.publish_cycle(t.c9(2))$q$, 'GB031', 'P08a an editor alone cannot publish an arbitrary Google Form under the google.com organisation');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000a1');
select t.works($q$select public.publish_cycle(t.c9(2))$q$, 'P08b an admin approves that one form');
select t.as_owner();
select t.ok((select offdomain_url = 'https://docs.google.com/forms/d/e/1FAIpQLSf-attacker/viewform' from public.publication_version where cycle_id = t.c9(2) order by id desc limit 1),
            'P08c the approval is stored for the exact link');
select t.as_user('service_role', null);
select t.ok((select (r ->> 'allowed')::boolean and r -> 'allowed_domains' ? 'docs.google.com' from public.go_resolve(t.c9(2), null, 'p-ip2', 'browser', false, 'web') r),
            'P08d the approved link is reachable');
-- sec44 L4: a DIFFERENT form on the approved host does not inherit the approval
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
update public.cycle set apply_url = 'https://docs.google.com/forms/d/e/1FAIpQLSf-another-form/viewform' where id = t.c9(2);
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e2');
select t.refused($q$select public.publish_cycle(t.c9(2))$q$, 'GB031', 'P09a a different form on the approved shared host needs an admin again (approval is per link)');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
update public.cycle set apply_url = 'https://docs.google.com/forms/d/e/1FAIpQLSf-attacker/viewform?usp=sf_link' where id = t.c9(2);
select t.refused($q$select public.publish_cycle(t.c9(2))$q$, 'GB031', 'P09b the same form with a different query string is a different link');
update public.cycle set apply_url = 'https://docs.google.com/forms/d/e/1FAIpQLSf-attacker/viewform/' where id = t.c9(2);
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e3');
select t.works($q$select public.publish_cycle(t.c9(2))$q$, 'P09c the approved link with only a trailing slash added is still the approved link');
select t.as_owner();

-- ================================================================== II. GB-F-047 / SEC-43 risk inheritance by canonical link
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.mk9(10, '00000000-0000-0009-0000-0000000000f5', 'https://prelaunch.org/apply/risky', 30);
do $$ declare u text; n int := 10; begin
  foreach u in array array['https://prelaunch.org/apply/risky?ref=g1d', 'https://prelaunch.org/apply/risky/', 'https://prelaunch.org/apply/risky#top',
                           'https://www.prelaunch.org/apply/risky', 'https://prelaunch.org/APPLY/risky?a=1&b=2#x', 'https://prelaunch.org/apply/risky//'] loop
    n := n + 1;
    perform t.mk9(n, '00000000-0000-0009-0000-0000000000f2', u, 0);   -- clones in another programme, risk 0, written by editor1
  end loop;
  perform t.mk9(20, '00000000-0000-0009-0000-0000000000f2', 'https://prelaunch.org/apply/risky-two', 0);
end $$;
select t.as_owner();
do $$ declare n int; begin
  for n in 11..16 loop
    perform t.ok(app.risk_floor(t.c9(n)) = 30, 'P10 a clone of a risk-30 listing inherits risk 30 despite the variant link: ' || (select apply_url from public.cycle where id = t.c9(n)));
  end loop;
  perform t.ok(app.risk_floor(t.c9(20)) = 0, 'P10 a different path does not inherit');
end $$;
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.refused($q$select public.publish_cycle(t.c9(11))$q$, 'GB034', 'P10b the "?ref=" clone created by editor1 cannot be published by editor1 alone');
select t.refused($q$select public.publish_cycle(t.c9(12))$q$, 'GB034', 'P10c the trailing-slash clone cannot either');
select t.refused($q$select public.publish_cycle(t.c9(14))$q$, 'GB034', 'P10d nor the www. variant');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e3');
select t.works($q$select public.publish_cycle(t.c9(11))$q$, 'P10e a different editor can publish the clone (four-eyes, not a block)');
select t.as_owner();

-- ================================================================== III. GB-F-046 / SEC-42 authorship of programme and organisation text
-- C30 (risk 25) in programme f1 is published by editor2 (nobody signed-in wrote it).
select t.as_owner();
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score)
values (t.c9(30), '00000000-0000-0009-0000-0000000000f1', 'intake 30', now() + interval '20 days', 'https://prelaunch.org/fellowship', 'https://prelaunch.org/apply/c30', 25);
insert into public.cycle_evidence(cycle_id, field, url, quote) values (t.c9(30), 'deadline', 'https://prelaunch.org/fellowship', 'Applications close on the date shown on this page.');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e2');
select t.works($q$select public.publish_cycle(t.c9(30))$q$, 'P20a editor2 publishes a medium-risk listing nobody signed-in wrote');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
update public.programme set summary = 'Shortlisted candidates confirm their place with our partner agent on WhatsApp within 48 hours of the email.'
 where id = '00000000-0000-0009-0000-0000000000f1';
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e2');
select t.mk9(31, '00000000-0000-0009-0000-0000000000f1', 'https://prelaunch.org/apply/c31', 25);       -- the next intake, by someone else
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.refused($q$select public.publish_cycle(t.c9(31))$q$, 'GB034', 'P20b SEC-42: editor1 cannot publish the next intake and so approve the programme text editor1 wrote');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e2');
select t.refused($q$select public.publish_cycle(t.c9(31))$q$, 'GB034', 'P20c editor2 wrote the cycle itself, so editor2 cannot approve it either');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e3');
select t.works($q$select public.publish_cycle(t.c9(31))$q$, 'P20d a third editor who wrote none of it can publish it');
select t.as_owner();
select t.ok((select author = '00000000-0000-0009-0000-0000000000e1' and not legacy from app.content_author_entity
             where entity = 'programme' and entity_id = '00000000-0000-0009-0000-0000000000f1' and item = 'f:summary'),
            'P20e the programme summary is attributed to its real author');
select t.ok(not exists (select 1 from app.content_author where cycle_id = t.c9(31) and item in ('f:summary', 'f:programme_name', 'f:org_name')),
            'P20f a cycle no longer carries authorship of programme or organisation fields');
-- once another person has approved that text on a published cycle, it is not "being approved" again on the next intake
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e3');
select t.mk9(32, '00000000-0000-0009-0000-0000000000f1', 'https://prelaunch.org/apply/c32', 25);
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.works($q$select public.publish_cycle(t.c9(32))$q$, 'P21a the text editor3 already approved on another cycle of the programme does not block editor1 on the next intake');
-- organisation text: same rule
update public.organisation set name = 'Prelaunch Trust (Agent Desk)' where id = '00000000-0000-0009-0000-00000000000a';
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e3');
select t.mk9(33, '00000000-0000-0009-0000-0000000000f1', 'https://prelaunch.org/apply/c33', 25);
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.refused($q$select public.publish_cycle(t.c9(33))$q$, 'GB034', 'P21b editor1 cannot approve the organisation name editor1 wrote, on a cycle someone else created');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e2');
select t.works($q$select public.publish_cycle(t.c9(33))$q$, 'P21c editor2 can');
-- a brand-new programme written by editor1, its first cycle created by editor2
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0009-0000-0000000000f4', 'prelaunch-new-programme', '00000000-0000-0009-0000-00000000000a', 'Prelaunch New Programme', 'scholarship', '{engineering}',
  'Contact our agent on WhatsApp to confirm your slot; the agent will explain the next steps to every shortlisted student.', 'https://prelaunch.org/new');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e2');
select t.mk9(34, '00000000-0000-0009-0000-0000000000f4', 'https://prelaunch.org/apply/c34', 25);
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.refused($q$select public.publish_cycle(t.c9(34))$q$, 'GB034', 'P21d the author of a new programme cannot approve its text through a cycle someone else created');
select t.as_owner();

-- ================================================================== IV. GB-F-048 / SEC-49 evidence links
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.mk9(40, '00000000-0000-0009-0000-0000000000f2', 'https://prelaunch.org/apply/c40', 0, 'https://prelaunch-portal.example.net/apply-now');
select t.refused($q$select public.publish_cycle(t.c9(40))$q$, 'GB062', 'P30a an editor cannot publish an evidence link on a foreign domain');
update public.cycle_evidence set url = 'https://docs.google.com/document/d/abc/edit' where cycle_id = t.c9(40);
select t.refused($q$select public.publish_cycle(t.c9(40))$q$, 'GB062', 'P30b ... nor on a shared host');
update public.cycle_evidence set url = 'https://prelaunch.org/fellowship' where cycle_id = t.c9(40);
select t.works($q$select public.publish_cycle(t.c9(40))$q$, 'P30c an evidence link on the organisation domain is fine');
update public.cycle_evidence set url = 'https://www.prelaunch.org/fellowship/rules' where cycle_id = t.c9(40);
select t.works($q$select public.publish_cycle(t.c9(40))$q$, 'P30d ... including its www. twin');
update public.cycle_evidence set url = 'https://apply.prelaunch.org/c40' where cycle_id = t.c9(40);
select t.works($q$select public.publish_cycle(t.c9(40))$q$, 'P30e ... and a subdomain the admin listed (apply.prelaunch.org)');
update public.cycle_evidence set url = 'https://prelaunch-portal.example.net/apply-now' where cycle_id = t.c9(40);
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000a1');
select t.works($q$select public.publish_cycle(t.c9(40))$q$, 'P30f an admin may publish a foreign evidence link');
select t.as_owner();
select t.ok((select evidence_approved = array['https://prelaunch-portal.example.net/apply-now'] from public.publication_version where cycle_id = t.c9(40) order by id desc limit 1),
            'P30g the approval is recorded with the version, for the exact link');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
update public.cycle set benefit = 'Tuition support' where id = t.c9(40);
select t.works($q$select public.publish_cycle(t.c9(40))$q$, 'P30h the editor can republish with the same, already approved evidence link');
update public.cycle_evidence set url = 'https://prelaunch-portal.example.net/other-page' where cycle_id = t.c9(40);
select t.refused($q$select public.publish_cycle(t.c9(40))$q$, 'GB062', 'P30i a different page on that host is not approved');
select t.as_owner();

-- ================================================================== V. GB-F-049 / SEC-47 click ledger
-- (publication of C1 above: apply.prelaunch.org, risk 0, published more than 0 h ago; outcome is redirect)
select t.as_user('service_role', null);
do $$ declare i int; redirects int := 0; begin
  for i in 1..150 loop   -- 150 HEAD requests from ONE source
    if public.go_resolve(t.c9(1), null, 'one-attacker', 'browser', true, 'web', null::bigint, 'net-attacker') ->> 'outcome' = 'redirect' then redirects := redirects + 1; end if;
  end loop;
  perform t.ok(redirects = 150, 'P40a every one of those requests is still redirected');
end $$;
select t.ok((select count(*) from public.click where cycle_id = t.c9(1) and ip_hash = 'one-attacker') = 100
            and (select n from public.click_overflow where cycle_id = t.c9(1) and reason = 'ip_cap') = 50
            and (select count(*) from public.click where cycle_id = t.c9(1) and ip_hash = 'one-attacker' and filter_reason = 'head') >= 99,
            'P40b one source is stored at most 100 times per cycle per day (HEAD counted as non-human); the rest are counted in click_overflow');
select t.ok((select (r ->> 'logged')::boolean and r ->> 'outcome' = 'redirect' from public.go_resolve(t.c9(1), null, 'genuine-1', 'browser', false, 'web', null::bigint, 'net-genuine') r)
            and (select not is_filtered from t.last_click(t.c9(1))),
            'P40c SEC-47 acceptance: after the flood a genuine click is still logged as a delivered click');
-- the filtered rows have their own cap; the unfiltered cap is not touched by filtered traffic
select t.as_owner();
insert into public.quota_counter(key, period_start, cap, used) values ('go_filtered:' || t.c9(1), (now() at time zone 'Africa/Lagos')::date, 2000, 2000)
  on conflict (key, period_start) do update set used = 2000;
select t.ok((select used from public.quota_counter where key = 'go_click:' || t.c9(1) and period_start = (now() at time zone 'Africa/Lagos')::date)
            = (select count(*) from public.click where cycle_id = t.c9(1) and not is_filtered),
            'P41a the daily 10,000 cap has been used by the unfiltered clicks only, not by 150 HEAD requests');
select t.as_user('service_role', null);
create temp table p41 as select public.go_resolve(t.c9(1), null, 'head-fresh', 'bot', false, 'web', null::bigint, 'net-x') as r;
grant select on p41 to service_role;
select t.ok((select not (r ->> 'logged')::boolean and r ->> 'outcome' = 'redirect' from p41)
            and (select n from public.click_overflow where cycle_id = t.c9(1) and reason = 'filtered_cap') = 1,
            'P41b when the filtered cap is reached, non-human traffic is counted, not stored, and still redirected');
select t.ok((select (r ->> 'logged')::boolean from public.go_resolve(t.c9(1), null, 'genuine-2', 'browser', false, 'web', null::bigint, 'net-genuine2') r),
            'P41c ... and genuine clicks are still logged');
-- Worker-side limit: p_ua_class = limited
create temp table p42 as select public.go_resolve(t.c9(1), null, 'limited-1', 'limited', false, 'web', null::bigint, 'net-l') as r;
grant select on p42 to service_role;
select t.ok((select not (r ->> 'logged')::boolean and r ->> 'outcome' = 'redirect' from p42)
            and not exists (select 1 from public.click where cycle_id = t.c9(1) and ip_hash = 'limited-1')
            and (select n from public.click_overflow where cycle_id = t.c9(1) and reason = 'rate_limited') = 1,
            'P42 a request the Worker limited is redirected as usual, not stored, and counted');
-- per-network burst: one network cannot decide which clicks another network gets
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.mk9(41, '00000000-0000-0009-0000-0000000000f2', 'https://prelaunch.org/apply/c41', 0);
select t.works($q$select public.publish_cycle(t.c9(41))$q$, 'P43a (setup) publish a second listing');
select t.as_user('service_role', null);
do $$ declare i int; begin
  for i in 1..40 loop perform public.go_resolve(t.c9(41), null, 'rot-' || i, 'browser', false, 'web', null::bigint, 'net-A'); end loop;   -- 40 rotating addresses of ONE network
end $$;
select t.ok((select count(*) filter (where not is_filtered) = 30 and count(*) filter (where filter_reason = 'cycle_burst') = 10 from public.click where cycle_id = t.c9(41) and net_hash = 'net-A'),
            'P43b within one network at most 30 clicks a minute are counted; the rest are flagged cycle_burst');
select t.ok((select (r ->> 'logged')::boolean from public.go_resolve(t.c9(41), null, 'other-net-1', 'browser', false, 'web', null::bigint, 'net-B') r)
            and (select not is_filtered and filter_reason is null from t.last_click(t.c9(41))),
            'P43c SEC-47 acceptance: a click from another network is not filtered by the first network''s burst');
-- the older call forms are unchanged (no network: the previous cycle-wide behaviour)
select t.ok(public.go_resolve(t.c9(41), null, 'legacy-1', 'browser', false, 'web') ? 'logged' and public.go_resolve(t.c9(41), null, 'legacy-2', 'browser', false, 'web', null::bigint) ? 'logged',
            'P43d the six- and seven-argument forms still work');
select t.as_user('anon', null);
select t.refused($q$select public.go_resolve(t.c9(41), null, 'x', 'browser', false, 'web', null::bigint, 'n')$q$, 'permission denied', 'P44a anon cannot call the eight-argument go_resolve');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.refused($q$select public.go_resolve(t.c9(41), null, 'x', 'browser', false, 'web', null::bigint, 'n')$q$, 'permission denied', 'P44b nor can an editor');
select t.refused($q$select * from public.click_overflow$q$, 'permission denied', 'P44c click_overflow is not readable by API roles');
select t.as_owner();

-- ================================================================== VI. GB-F-051 / SEC-45 verified rule moved to another cycle
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
insert into public.eligibility_spec(cycle_id, rule) values (t.c9(30), '{"kind":"pred","id":"a","pred":{"field":"age","max":30}}');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e2');
select t.works($q$update public.eligibility_spec set verified = true, second_encoded_by = '00000000-0000-0009-0000-0000000000e2' where cycle_id = t.c9(30)$q$, 'P50a editor2 verifies editor1''s rule');
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
select t.works($q$update public.eligibility_spec set cycle_id = t.c9(32) where cycle_id = t.c9(30)$q$, 'P50b editor1 moves the rule to another cycle');
select t.as_owner();
select t.ok((select not verified and second_encoded_by is null and encoded_by = '00000000-0000-0009-0000-0000000000e1' from public.eligibility_spec where cycle_id = t.c9(32)),
            'P50c SEC-45: the moved rule is no longer verified and must be verified again on its new cycle');

-- ================================================================== VII. GB-F-054 / SEC-32 raw spaces in links
select t.as_user('authenticated', '00000000-0000-0009-0000-0000000000e1');
update public.cycle set apply_url = ' https://prelaunch.org/apply/my form?x=a b ' where id = t.c9(41);
select t.ok((select apply_url = 'https://prelaunch.org/apply/my%20form?x=a%20b' from public.cycle where id = t.c9(41)), 'P60a raw spaces in a path or query are stored percent-encoded');
select t.refused($q$update public.cycle set apply_url = 'https://prelaunch.org /apply' where id = t.c9(41)$q$, 'GB042', 'P60b a space in the host is still refused');
select t.refused($q$update public.cycle set apply_url = E'https://prelaunch.org/a\tb' where id = t.c9(41)$q$, 'GB042', 'P60c a tab is still refused');
select t.refused($q$update public.cycle set apply_url = 'https://prelaunch.org:8443/apply' where id = t.c9(41)$q$, 'GB042', 'P60d a port is still refused');
select t.as_owner();

-- ================================================================== VIII. privileges
select t.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join (values ('anon'), ('authenticated')) r(rolname)
                        where n.nspname in ('app', 'public') and p.proname in ('org_subdomains', 'url_exact', 'link_key', 'item_scope', 'record_entity_authorship', 'same_org_site')
                          and has_function_privilege(r.rolname, p.oid, 'execute'))
            and not has_function_privilege('anon', 'public.go_resolve(uuid,text,text,text,boolean,text,bigint,text)', 'execute')
            and not has_function_privilege('authenticated', 'public.go_resolve(uuid,text,text,text,boolean,text,bigint,text)', 'execute')
            and has_function_privilege('service_role', 'public.go_resolve(uuid,text,text,text,boolean,text,bigint,text)', 'execute')
            and not has_table_privilege('authenticated', 'app.content_author_entity', 'select'),
            'P70 the 0009 helper functions, the eight-argument go_resolve and the authorship table are not reachable by API roles');
select t.ok(app.link_key('https://WWW.Prelaunch.org:443/a/b/?q=1#f') = 'prelaunch.org/a/b' and app.link_key('https://x.org') = 'x.org' and app.link_key('https://x.org') = app.link_key('https://x.org/')
            and app.url_exact('https://x.org/a/?q=1#f') = 'https://x.org/a?q=1' and app.url_exact('https://X.org/a') is null,
            'P71 link_key and url_exact normalise as documented');
\echo PRELAUNCH TESTS PASSED
