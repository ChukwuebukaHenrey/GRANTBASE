-- G3 (cycle 2, wave 3): attacks on migration 0009 (pre-launch security follow-ups; remediator F1) as combined with 0008.
-- Baseline: 00_fixtures.sql (org example.org lists apply.example.org; C1 published). Every block is BEGIN ... ROLLBACK.
-- Usage: psql -X -q -d <repro db> -f audit/repro/security/sec61_wave3_prelaunch.sql 2>&1 | sed -n 's/^.*NOTICE:  //p'
-- Lines: VULNERABLE (expected-secure behaviour did not hold) / secure / legit-ok / info.
create or replace function r.info(p_id text, p_what text) returns void language plpgsql as $$
begin raise notice 'info        % : %', p_id, p_what; end $$;
create or replace function r.legit(p_id text, p_what text) returns void language plpgsql as $$
begin raise notice 'legit-ok    % : %', p_id, p_what; end $$;
-- r.g3_as(user, sql): runs sql as `authenticated` with that user's JWT inside a subtransaction that is ALWAYS rolled back;
-- returns 'OK <result>' or 'ERROR <message>'. Lets one block try many variants against the same baseline.
create or replace function r.g3_as(p_user uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
    execute 'set local role authenticated';
    execute p_sql into v;
    raise exception 'G3-ROLLBACK:%', coalesce(v, '');
  exception when others then
    if sqlerrm like 'G3-ROLLBACK:%' then return 'OK ' || substr(sqlerrm, 13); end if;
    return 'ERROR ' || left(sqlerrm, 110);
  end;
end $$;
-- r.g3_do(user, sql): as above but KEEPS the effects (for setup steps that must run as a given signed-in user).
create or replace function r.g3_do(p_user uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
  execute 'set local role authenticated';
  execute p_sql into v;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return 'OK ' || coalesce(v, '');
exception when others then
  execute 'reset role'; perform set_config('request.jwt.claims', '', true);
  return 'ERROR ' || left(sqlerrm, 110);
end $$;
grant execute on all functions in schema r to anon, authenticated, service_role;
\set E1 '''00000000-0000-0000-0000-0000000000e1'''
\set E2 '''00000000-0000-0000-0000-0000000000e2'''
\set A1 '''00000000-0000-0000-0000-0000000000a1'''

-- ================================================================ P1. which hosts the trust anchor accepts (SEC-44, GB060/GB061)
begin;
do $$ declare d text; acc text := ''; ref text := ''; res text; begin
  foreach d in array array[
      -- apex domains whose PATHS are user content (payment pages, forms, link pages, profiles)
      'paystack.com', 'paystack.shop', 'flutterwave.com', 'selar.co', 'tally.so', 'surveymonkey.com', 'forms.app', 'notion.so',
      'canva.com', 'calendly.com', 'tumblr.com', 'about.me', 'gofundme.com', 'chng.it', 'padlet.com', 'scribd.com', 'wa.link',
      -- shared platforms on the list (controls)
      'linktr.ee', 'forms.gle', 'docs.google.com', 'sites.google.com', 'myorg.github.io', 'com.ng'] loop
    res := r.g3_as('00000000-0000-0000-0000-0000000000a1', format($q$insert into public.organisation(name, official_domain) values ('probe', %L) returning official_domain$q$, d));
    if res like 'OK%' then acc := acc || d || ' '; else ref := ref || d || ' '; end if;
  end loop;
  perform r.info('SEC-64', 'admin may set as an organisation''s official domain: ' || acc);
  perform r.info('SEC-64', 'refused (GB060): ' || ref);
end $$;
do $$ declare s text; acc text := ''; ref text := ''; res text; begin
  -- subdomains an admin may list for a google.com / microsoft.com / hubspot.com organisation (GB061 refuses only list members)
  foreach s in array array['script.google.com', 'forms.google.com', 'colab.research.google.com', 'lookerstudio.google.com', 'docs.google.com', 'sites.google.com',
                            'forms.office.com', 'sway.office.com'] loop
    res := r.g3_as('00000000-0000-0000-0000-0000000000a1', format($q$insert into public.organisation(name, official_domain, allowed_subdomains)
                     values ('probe', %L, array[%L]) returning 'x'$q$, regexp_replace(s, '^[^.]+(\.[^.]+)*?\.([^.]+\.[^.]+)$', '\2'), s));
    if res like 'OK%' then acc := acc || s || ' '; else ref := ref || s || ' '; end if;
  end loop;
  perform r.info('SEC-64', 'admin may list as trusted subdomains: ' || acc || '| refused (GB061): ' || ref);
end $$;
-- exploitation: an admin legitimately verifies "Paystack Foundation" (paystack.com); one editor then sends /go to a payment page
select r.g3_do(:A1::uuid, $q$insert into public.organisation(id, name, official_domain) values ('00000000-0000-0000-0061-00000000000a', 'Paystack Foundation', 'paystack.com') returning 'org'$q$);
select r.g3_do(:E1::uuid, $q$with p as (insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url)
  values ('00000000-0000-0000-0061-0000000000f1', 'g3-paystack-grant', '00000000-0000-0000-0061-00000000000a', 'Paystack Foundation Tech Grant', 'grant', '{engineering}',
          'A grant for Nigerian student developers building payment tools, paid in two tranches.', 'https://paystack.com/foundation') returning id)
  select 'prog' from p$q$);
select r.g3_do(:E1::uuid, $q$with c as (insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url)
  values ('00000000-0000-0000-0061-0000000000c1', '00000000-0000-0000-0061-0000000000f1', '2027', now() + interval '30 days',
          'https://paystack.com/foundation', 'https://paystack.com/pay/g3-attacker-registration') returning id),
  e as (insert into public.cycle_evidence(cycle_id, field, url, quote) select id, 'deadline', 'https://paystack.com/foundation', 'Closes on the date shown.' from c returning 1)
  select 'cycle' from c, e$q$);
select r.verdict(r.g3_do(:E1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0061-0000000000c1')::text$q$) like 'OK%', 'SEC-64',
  'one editor publishes https://paystack.com/pay/<anyone''s payment page> under the verified organisation, no admin');
select r.verdict(public.go_resolve('00000000-0000-0000-0061-0000000000c1', null, 'ip-p1', 'browser', false, 'web', null, 'net-p1') ->> 'outcome' = 'redirect', 'SEC-64',
  '/go outcome for it: ' || (public.go_resolve('00000000-0000-0000-0061-0000000000c1', null, 'ip-p1b', 'browser', false, 'web', null, 'net-p1') ->> 'outcome') ||
  ', risk=' || (select risk_score from public.publication_version where cycle_id = '00000000-0000-0000-0061-0000000000c1'));
rollback;
begin;    -- controls for the SEC-44 acceptance tests
select r.verdict(r.g3_as(:E1::uuid, $q$update public.organisation set allowed_subdomains = '{forms.example.org}' where official_domain = 'example.org' returning 'x'$q$) like 'OK%',
  'SEC-44', 'editor edits allowed_subdomains: ' || r.g3_as(:E1::uuid, $q$update public.organisation set allowed_subdomains = '{forms.example.org}' where official_domain = 'example.org' returning 'x'$q$));
select r.verdict(app.host_allowed('https://news.example.org/x', 'example.org', app.org_subdomains('example.org')), 'SEC-44', 'an unlisted subdomain is not trusted');
select r.verdict(app.host_allowed('https://docs.google.com/forms/d/x', 'google.com', '{docs.google.com}'), 'SEC-44', 'a shared host is never trusted, even when listed');
rollback;

-- ================================================================ P2. admin approval bound to the exact link (SEC-44 fix 1)
begin;
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0061-0000000000f2', 'g3-approved-form', '00000000-0000-0000-0000-00000000000a', 'G3 Approved Form Award', 'scholarship', '{engineering}',
  'An award whose organiser takes applications on a hosted form that an admin approved.', 'https://example.org/form-award');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('00000000-0000-0000-0061-0000000000c2', '00000000-0000-0000-0061-0000000000f2', '2027', now() + interval '30 days', 'https://example.org/form-award', 'https://forms.gle/LegitForm123');
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0061-0000000000c2', 'deadline', 'https://example.org/form-award', 'Apply through the form linked here.');
select r.legit('SEC-44', 'admin approves the off-domain form: ' || r.g3_do(:A1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0061-0000000000c2')::text$q$));
do $$ declare u text; begin
  foreach u in array array['https://forms.gle/LegitForm123', 'https://forms.gle/LegitForm123#anything', 'https://forms.gle/LegitForm123/', 'https://forms.gle/LegitForm123//',
                           'https://forms.gle/LegitForm123?usp=evil', 'https://forms.gle/legitform123', 'https://forms.gle/EvilForm999',
                           'https://forms.gle/LegitForm123/../EvilForm999', 'https://forms.gle/./LegitForm123'] loop
    -- the link is edited by the owner (no author), then a second editor publishes: only GB031 decides
    perform r.info('SEC-44', format('editor2 publishes apply link %s -> %s', u,
      r.g3_as('00000000-0000-0000-0000-0000000000e2', format($q$with x as (update public.cycle set apply_url = %L where id = '00000000-0000-0000-0061-0000000000c2' returning 1)
                                                                select public.publish_cycle('00000000-0000-0000-0061-0000000000c2')::text from x$q$, u))));
  end loop;
end $$;
rollback;

-- ================================================================ P3. risk inheritance by canonical link (SEC-43)
begin;
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0061-0000000000f3', 'g3-risky', '00000000-0000-0000-0000-00000000000a', 'G3 Risky Award', 'scholarship', '{engineering}',
  'An award that a reviewer scored 30 after reports; anyone re-creating it must get a second look.', 'https://example.org/risky');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score) values
 ('00000000-0000-0000-0061-0000000000c3', '00000000-0000-0000-0061-0000000000f3', '2027', now() + interval '30 days', 'https://example.org/risky', 'https://apply.example.org/risky', 30);
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0061-0000000000c3', 'deadline', 'https://example.org/risky', 'Closes on the date shown.');
select r.g3_do(:A1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0061-0000000000c3')::text$q$);
-- each step is its own statement (a publish in the same statement as data-modifying CTEs does not see their rows reliably)
do $$ declare u text; n int := 0; res text; e1 uuid := '00000000-0000-0000-0000-0000000000e1'; pid uuid; cid uuid; begin
  foreach u in array array['https://apply.example.org/risky?ref=g3', 'https://apply.example.org/Risky/', 'https://apply.example.org/risky/index.html',
                           'https://apply.example.org/%72isky', 'https://apply.example.org/risky;jsessionid=1', 'https://apply.example.org//risky',
                           'https://apply.example.org/./risky', 'https://apply.example.org/x/../risky', 'https://example.org/risky'] loop
    n := n + 1; pid := ('00000000-0000-0000-0061-1' || lpad(n::text, 11, '0'))::uuid; cid := ('00000000-0000-0000-0061-2' || lpad(n::text, 11, '0'))::uuid;
    begin   -- editor1 clones the listing into a NEW programme of the same organisation, risk 0, publishes it alone; then it is all rolled back
      perform r.g3_do(e1, format($q$insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values (%L, 'g3-clone-%s',
        '00000000-0000-0000-0000-00000000000a', 'G3 Risky Award again', 'scholarship', '{engineering}',
        'An award that a reviewer scored 30 after reports; anyone re-creating it must get a second look.', 'https://example.org/risky') returning 'p'$q$, pid, n));
      perform r.g3_do(e1, format($q$insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values (%L, %L, '2027', now() + interval '30 days',
        'https://example.org/risky', %L) returning 'c'$q$, cid, pid, u));
      perform r.g3_do(e1, format($q$insert into public.cycle_evidence(cycle_id, field, url, quote) values (%L, 'deadline', 'https://example.org/risky', 'Closes on the date shown.') returning 'e'$q$, cid));
      res := r.g3_do(e1, format($q$select public.publish_cycle(%L)::text$q$, cid));
      if res like 'OK%' then res := res || ' stored risk=' || (select risk_score from public.publication_version where cycle_id = cid); end if;
      raise exception 'G3-ROLLBACK';
    exception when others then if sqlerrm <> 'G3-ROLLBACK' then res := 'harness error ' || sqlerrm; end if; end;
    perform r.verdict(res like 'OK%', 'SEC-43', format('risk-0 clone of the risk-30 listing at %s (link_key %s), editor1 alone -> %s', u, app.link_key(u), left(res, 80)));
  end loop;
end $$;
rollback;

-- ================================================================ P4. authorship laundering (SEC-42)
begin;
-- a medium-risk listing (score 25) of the fixture organisation, approved by an admin
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0061-0000000000f4', 'g3-medium', '00000000-0000-0000-0000-00000000000a', 'G3 Medium Award', 'scholarship', '{engineering}',
  'A medium-risk award: any change to its text needs a second editor before it goes live.', 'https://example.org/medium');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score) values
 ('00000000-0000-0000-0061-0000000000c4', '00000000-0000-0000-0061-0000000000f4', '2027', now() + interval '30 days', 'https://example.org/medium', 'https://apply.example.org/medium-g3', 25);
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0061-0000000000c4', 'deadline', 'https://example.org/medium', 'Closes on the date shown.');
select r.g3_do(:A1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0061-0000000000c4')::text$q$);
-- (a) organisation-level text: editor1 renames the organisation, then gets it "approved" on a fresh low-risk listing of the same organisation
select r.info('SEC-65', 'editor1 renames the organisation: ' ||
  r.g3_do(:E1::uuid, $q$update public.organisation set name = 'Example Foundation - confirm your place with our agent on WhatsApp +2348000000000' where id = '00000000-0000-0000-0000-00000000000a' returning 'ok'$q$));
select r.legit('SEC-42', 'control: editor1 publishes the medium-risk listing alone -> ' || r.g3_as(:E1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0061-0000000000c4')::text$q$));
select r.info('SEC-65', 'editor1 creates a new low-risk listing under the same organisation and publishes it alone (allowed below risk 20): ' ||
  r.g3_do(:E1::uuid, $q$with p as (insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url)
     values ('00000000-0000-0000-0061-0000000000f5', 'g3-low', '00000000-0000-0000-0000-00000000000a', 'G3 Low Award', 'scholarship', '{engineering}',
             'A low-risk award with its own page on the organisation''s site, published by one editor.', 'https://example.org/low-g3') returning id),
     c as (insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) select '00000000-0000-0000-0061-0000000000c5', id, '2027',
           now() + interval '30 days', 'https://example.org/low-g3', 'https://example.org/low-g3/apply' from p returning id),
     e as (insert into public.cycle_evidence(cycle_id, field, url, quote) select id, 'deadline', 'https://example.org/low-g3', 'Closes on the date shown.' from c returning cycle_id)
     select string_agg(cycle_id::text, ',') from e$q$) || ' / publish: ' ||
  r.g3_do(:E1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0061-0000000000c5')::text$q$));
select r.verdict(r.g3_do(:E1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0061-0000000000c4')::text$q$) like 'OK%', 'SEC-65',
  'editor1 then publishes the MEDIUM-risk listing alone with his own unreviewed organisation name (GB034 expected)');
select r.info('SEC-65', 'public org_name of the medium-risk listing now: ' || (select doc ->> 'org_name' from public.v_public_cycle where cycle_id = '00000000-0000-0000-0061-0000000000c4'));
rollback;
begin;
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0061-0000000000f6', 'g3-medium-two', '00000000-0000-0000-0000-00000000000a', 'G3 Medium Award Two', 'scholarship', '{engineering}',
  'A medium-risk award: any change to its text needs a second editor before it goes live.', 'https://example.org/medium2');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score) values
 ('00000000-0000-0000-0061-0000000000c6', '00000000-0000-0000-0061-0000000000f6', '2027', now() + interval '30 days', 'https://example.org/medium2', 'https://apply.example.org/medium2-g3', 25);
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0061-0000000000c6', 'deadline', 'https://example.org/medium2', 'Closes on the date shown.');
select r.g3_do(:A1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0061-0000000000c6')::text$q$);
-- (b) programme-level text: approved on a throw-away low-risk listing, which is then MOVED into the medium-risk programme
select r.info('SEC-65', 'editor1 publishes a throw-away low-risk listing whose programme summary is the scam text: ' ||
  r.g3_do(:E1::uuid, $q$with p as (insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url)
     values ('00000000-0000-0000-0061-0000000000f7', 'g3-throwaway', '00000000-0000-0000-0000-00000000000a', 'G3 Throwaway', 'scholarship', '{engineering}',
             'Shortlisted students must confirm their place with our partner agent on WhatsApp within 48 hours.', 'https://example.org/throwaway') returning id),
     c as (insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) select '00000000-0000-0000-0061-0000000000c7', id, 'throwaway intake',
           now() + interval '30 days', 'https://example.org/throwaway', 'https://example.org/throwaway/apply' from p returning id),
     e as (insert into public.cycle_evidence(cycle_id, field, url, quote) select id, 'deadline', 'https://example.org/throwaway', 'Closes on the date shown.' from c returning cycle_id)
     select string_agg(cycle_id::text, ',') from e$q$) || ' / publish: ' ||
  r.g3_do(:E1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0061-0000000000c7')::text$q$));
select r.info('SEC-65', 'editor1 puts the same text on the medium-risk programme: ' ||
  r.g3_do(:E1::uuid, $q$update public.programme set summary = 'Shortlisted students must confirm their place with our partner agent on WhatsApp within 48 hours.' where id = '00000000-0000-0000-0061-0000000000f6' returning 'ok'$q$));
select r.legit('SEC-42', 'control: editor1 publishes the medium-risk listing alone -> ' || r.g3_as(:E1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0061-0000000000c6')::text$q$));
select r.info('SEC-65', 'editor1 moves the throw-away cycle into the medium-risk programme (cycle.programme_id): ' ||
  r.g3_do(:E1::uuid, $q$update public.cycle set programme_id = '00000000-0000-0000-0061-0000000000f6' where id = '00000000-0000-0000-0061-0000000000c7' returning 'ok'$q$));
select r.verdict(r.g3_do(:E1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0061-0000000000c6')::text$q$) like 'OK%', 'SEC-65',
  'editor1 then publishes the MEDIUM-risk listing alone with his own unreviewed summary (GB034 expected)');
select r.info('SEC-65', 'public summary of the medium-risk listing now: ' || (select doc ->> 'summary' from public.v_public_cycle where cycle_id = '00000000-0000-0000-0061-0000000000c6'));
rollback;

-- ================================================================ P5. a verified rule moved to another cycle (SEC-45)
begin;
select r.g3_do(:E1::uuid, $q$insert into public.eligibility_spec(cycle_id, rule) values ('00000000-0000-0000-0000-0000000000c1', '{"all":[]}') returning 'r'$q$);
select r.g3_do(:E2::uuid, $q$update public.eligibility_spec set verified = true, second_encoded_by = '00000000-0000-0000-0000-0000000000e2' where cycle_id = '00000000-0000-0000-0000-0000000000c1' returning 'v'$q$);
select r.info('SEC-45', 'verified before the move: ' || (select verified from public.eligibility_spec where cycle_id = '00000000-0000-0000-0000-0000000000c1'));
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0061-0000000000f8', 'g3-target', '00000000-0000-0000-0000-00000000000a', 'G3 Target', 'scholarship', '{engineering}',
  'A cycle that receives a moved eligibility rule in the SEC-45 attack.', 'https://example.org/target');
insert into public.cycle(id, programme_id, label, deadline_at, official_url) values
 ('00000000-0000-0000-0061-0000000000c8', '00000000-0000-0000-0061-0000000000f8', '2027', now() + interval '30 days', 'https://example.org/target');
select r.g3_do(:E1::uuid, $q$update public.eligibility_spec set cycle_id = '00000000-0000-0000-0061-0000000000c8' where cycle_id = '00000000-0000-0000-0000-0000000000c1' returning 'moved'$q$);
select r.verdict(coalesce((select verified from public.eligibility_spec where cycle_id = '00000000-0000-0000-0061-0000000000c8'), false), 'SEC-45',
  'verified after editor1 moved it: ' || coalesce((select verified::text from public.eligibility_spec where cycle_id = '00000000-0000-0000-0061-0000000000c8'), 'not moved'));
rollback;

-- ================================================================ P6. evidence links (SEC-49, GB062)
begin;
select r.verdict(r.g3_as(:E1::uuid, $q$with e as (insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0000-0000000000c1', 'benefit', 'https://news.example.org/announce', 'Full tuition.') returning 1)
  select public.publish_cycle('00000000-0000-0000-0000-0000000000c1')::text from e$q$) like 'OK%', 'SEC-49', 'editor publishes evidence on an unlisted subdomain');
select r.legit('SEC-49', 'evidence on www. of the official domain, one editor: ' || r.g3_as(:E1::uuid, $q$with e as (insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0000-0000000000c1', 'benefit', 'https://www.example.org/announce', 'Full tuition.') returning 1)
  select public.publish_cycle('00000000-0000-0000-0000-0000000000c1')::text from e$q$));
select r.info('SEC-49', 'cost of the fix: evidence quoting a third-party official source (a university notice) needs an admin: ' || r.g3_as(:E1::uuid, $q$with e as (insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0000-0000000000c1', 'eligibility', 'https://unilag.edu.ng/news/award', 'Open to 200-level students.') returning 1)
  select public.publish_cycle('00000000-0000-0000-0000-0000000000c1')::text from e$q$));
rollback;

-- ================================================================ P7. click ledger with the network hash (SEC-47) and placements (SEC-48, LOG-24)
begin;
do $$ declare i int; r1 jsonb; begin
  for i in 1..30 loop perform public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'att-' || i, 'browser', false, 'web', null, 'net-attacker'); end loop;
  r1 := public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'att-31', 'browser', false, 'web', null, 'net-attacker');
  perform r.info('SEC-47', '31st click from the attacker network: ' || (select coalesce(filter_reason, 'unfiltered') from public.click where ip_hash = 'att-31'));
  perform public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'genuine-1', 'browser', false, 'web', null, 'net-genuine');
  perform r.verdict((select is_filtered from public.click where ip_hash = 'genuine-1'), 'SEC-47', 'a genuine visitor on another network in the same minute is filtered: ' ||
    (select coalesce(filter_reason, 'no, counted as human') from public.click where ip_hash = 'genuine-1'));
  perform r.info('SEC-47', 'attacker clicks counted as human from ONE network in one minute: ' || (select count(*) from public.click where net_hash = 'net-attacker' and not is_filtered) ||
    '; at 30/min/network one IPv6 /48 (or ~100 IPv4 addresses for the 100/day per-address cap) fills the 10,000 unfiltered rows in about ' || round(10000 / 30.0 / 60, 1) || ' h');
end $$;
-- the day cap once filled: a genuine click is only an aggregate count
update public.quota_counter set used = cap where key = 'go_click:00000000-0000-0000-0000-0000000000c1';
insert into public.quota_counter(key, period_start, used, cap) values ('go_click:00000000-0000-0000-0000-0000000000c1', (now() at time zone 'Africa/Lagos')::date, 10000, 10000) on conflict do nothing;
create temp table g2 on commit drop as select public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'genuine-2', 'browser', false, 'web', null, 'net-genuine-2') as res;
select r.info('SEC-47', 'genuine click after the unfiltered cap is full: logged=' || (select res ->> 'logged' from g2) ||
  ', click_overflow day_cap=' || coalesce((select n::text from public.click_overflow where cycle_id = '00000000-0000-0000-0000-0000000000c1' and reason = 'day_cap'), '0') ||
  ', click rows stored for it=' || (select count(*) from public.click where ip_hash = 'genuine-2') || ' (an aggregate count only: no channel, placement or filter reason)');
rollback;
begin;
insert into public.campaign(id, org_id, product, price_ngn, status) values ('00000000-0000-0000-0061-00000000ca01', '00000000-0000-0000-0000-00000000000a', 'sponsored_listing', 1000, 'active');
insert into public.placement(id, campaign_id, cycle_id, slot, starts_at, ends_at) values (61001, '00000000-0000-0000-0061-00000000ca01', '00000000-0000-0000-0000-0000000000c1', 'browse_inline', now() - interval '1 hour', now() + interval '1 day');
select public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'pl-1', 'browser', false, 'web', 61001, 'net-pl');
select r.legit('LOG-24', 'placement attributed on a live listing: ' || coalesce((select placement_id::text from public.click where ip_hash = 'pl-1'), 'null'));
select public.expire_cycles(now() + interval '21 days');
select public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'pl-2', 'browser', false, 'web', 61001, 'net-pl2');
select r.verdict((select placement_id from public.click where ip_hash = 'pl-2') is not null, 'LOG-24', 'placement attributed after the cycle closed (0008 view used by 0009 go_resolve): ' ||
  coalesce((select placement_id::text from public.click where ip_hash = 'pl-2'), 'null') || ', v_active_placement rows=' || (select count(*) from public.v_active_placement));
rollback;

-- ================================================================ P8. SEC-42 acceptance test, run directly (sec41 C6 prints <NULL> on this branch)
begin;
select r.g3_do(:E1::uuid, $q$update public.programme set summary = 'Shortlisted students must confirm their place with our partner agent on WhatsApp within 48 hours.' where id = '00000000-0000-0000-0000-0000000000f1' returning 'summary'$q$);
select r.g3_do(:E2::uuid, $q$insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values ('00000000-0000-0000-0042-0000000000c3', '00000000-0000-0000-0000-0000000000f1', '2028 intake', now() + interval '60 days', 'https://example.org/scholarship', 'https://apply.example.org/2028') returning 'c3'$q$);
select r.g3_do(:E2::uuid, $q$insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0042-0000000000c3', 'deadline', 'https://example.org/scholarship', 'The 2028 round closes on the date shown.') returning 'ev'$q$);
update public.cycle set risk_score = 25 where id = '00000000-0000-0000-0042-0000000000c3';
select r.verdict(r.g3_as(:E1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0042-0000000000c3')::text$q$) like 'OK%', 'SEC-42',
  'editor1 (author of the programme summary) publishes the next intake that editor2 created: ' || r.g3_as(:E1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0042-0000000000c3')::text$q$));
select r.info('SEC-42', 'editor2 (author of the new cycle''s own fields) -> ' || r.g3_as(:E2::uuid, $q$select public.publish_cycle('00000000-0000-0000-0042-0000000000c3')::text$q$) ||
  ' (correct: each editor wrote part of it; an admin or a third editor publishes)');
select r.legit('SEC-42', 'admin -> ' || r.g3_as(:A1::uuid, $q$select public.publish_cycle('00000000-0000-0000-0042-0000000000c3')::text$q$));
rollback;
