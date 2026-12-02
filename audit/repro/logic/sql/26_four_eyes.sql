-- LOG-14 the four-eyes rule (GB034) blocks the legitimate second editor when the editor console is used
-- Spec docs/02: "Risk 20-39: publisher has not EDITED it since last publication". The console's [Publish] button runs
-- save() first (apps/site/src/pages/admin/index.astro: $('#publish').onclick -> save() -> update cycle ... then rpc),
-- and save() always updates the cycle row, even with no change. The audit trigger logs every UPDATE.
select set_config('request.jwt.claims', '', false);
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');   -- editor A creates the medium-risk listing
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0001-000000000030', 'prog-30', '00000000-0000-0000-0000-00000000000a', 'Programme 30', 'scholarship', '{general}',
  'Medium risk listing used to test the four-eyes rule end to end via the console.', 'https://example.org/p');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score) values
 ('00000000-0000-0000-0002-000000000030', '00000000-0000-0000-0001-000000000030', '2027', now() + interval '30 days', 'https://example.org/p', 'https://apply.example.org/f', 25);
insert into public.cycle_evidence(cycle_id, field, url, quote) values (r.c(30), 'deadline', 'https://example.org/p', 'Closes on the date shown.');
reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e2');   -- editor B reviews; console save() with NO change
update public.cycle set label = label, risk_score = risk_score where id = r.c(30);
create temp table l14 as select r.try($q$select public.publish_cycle('00000000-0000-0000-0002-000000000030')::text$q$) as pub;
reset role;
select r.check('LOG-14 a second editor who changed nothing must be able to publish a medium-risk listing',
  (select pub from l14) like 'OK%',
  format('editor B: %s; admin_event rows by B since last publication: %s', (select pub from l14),
    (select count(*) from public.admin_event where entity_id = r.c(30)::text and actor = '00000000-0000-0000-0000-0000000000e2')));
