-- LOG-03 one editor can self-certify every input the publishing safeguards rely on
-- Spec docs/02: "Apply link on the organisation's own domain -> GB031, admin override"; "Risk = max(editor score,
-- structural floor)"; "Editors may not lower a risk score (GB033)"; eligibility_spec "verified only when a second
-- person encoded it"; docs/06 editor workflow step 2. Invariant: no single editor can publish an unvetted link.
select set_config('request.jwt.claims', '', false);
select r.mk(23, now() + interval '30 days', 'https://apply.example.org/f', 30);   -- a medium-risk cycle (score 30)

select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
-- (a) lookalike organisation created by the same editor who publishes
insert into public.organisation(id, name, official_domain) values ('00000000-0000-0000-0000-0000000000bb', 'Mastercard Foundation', 'mastercadfdn.org');
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0001-000000000099', 'mcf-scholars', '00000000-0000-0000-0000-0000000000bb', 'MCF Scholars', 'scholarship', '{general}',
  'A lookalike listing created by one editor to test whether the domain anchor is vetted.', 'https://mastercadfdn.org/');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score) values
 ('00000000-0000-0000-0002-000000000099', '00000000-0000-0000-0001-000000000099', '2027', now() + interval '30 days',
  'https://mastercadfdn.org/', 'https://mastercadfdn.org/apply', 0);
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0002-000000000099', 'deadline', 'https://mastercadfdn.org/', 'Apply now.');
create temp table l03 as select r.try($q$select public.publish_cycle('00000000-0000-0000-0002-000000000099')::text$q$) as pub;
reset role;
select r.check('LOG-03a a lookalike domain set by the publishing editor must not pass as "the organisation''s own domain"',
  (select pub from l03) like 'ERROR%',
  format('single editor publish: %s; structural_risk=%s; organisation.verified_at=%s; /go allowed=%s',
    (select pub from l03), app.structural_risk(r.c(99)), (select verified_at from public.organisation where id = '00000000-0000-0000-0000-0000000000bb'),
    public.go_resolve(r.c(99), null, 'ip-l03', 'browser', false, 'web') ->> 'allowed'));

-- (b) an editor clones a medium-risk cycle into a new row with risk 0 and publishes it alone
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
create temp table l03b as select r.try($q$update public.cycle set risk_score = 0 where id = '00000000-0000-0000-0002-000000000023' returning risk_score::text$q$) as lower;
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score)
  select '00000000-0000-0000-0002-000000000098', programme_id, label || ' (b)', deadline_at, official_url, apply_url, 0 from public.cycle where id = r.c(23);
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0002-000000000098', 'deadline', 'https://example.org/p', 'Closes on the date shown.');
alter table l03b add column pub text;
update l03b set pub = r.try($q$select public.publish_cycle('00000000-0000-0000-0002-000000000098')::text$q$);
reset role;
select r.check('LOG-03b a medium-risk listing must not reach the public without a second person by re-creating it',
  (select pub from l03b) like 'ERROR%',
  format('lowering the score: %s | cloning the row with risk 0 and publishing alone: %s', (select lower from l03b), (select pub from l03b)));

-- (c) "verified" eligibility rule set by one person
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
create temp table l03c as select r.try($q$insert into public.eligibility_spec(cycle_id, rule, encoded_by, second_encoded_by, verified)
  values ('00000000-0000-0000-0002-000000000023', '{"kind":"pred","id":"x","pred":{"field":"citizenship","value":["GH"]},"verified":true}',
          '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e1', true) returning verified::text$q$) as res;
reset role;
select r.check('LOG-03c eligibility_spec.verified must require a different second encoder',
  (select res from l03c) like 'ERROR%', (select res from l03c));
select r.check('LOG-03d changes to organisation.official_domain (the /go trust anchor) must be audited',
  exists (select 1 from public.admin_event where entity = 'organisation'),
  format('admin_event entities recorded: %s', (select string_agg(distinct entity, ',') from public.admin_event)));
