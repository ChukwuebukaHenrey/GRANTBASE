-- Hosted publication guard, loaded only here in the isolated fixture suite.
begin;
select t.as_owner();
\ir ../production-catalogue-guard.sql
\ir ../production-catalogue-guard.sql
select t.ok(not exists (
  select 1 from unnest(array['anon','authenticated','service_role']) r
  where has_function_privilege(r, 'app.catalogue_fixture_reason(jsonb)', 'execute')
     or has_function_privilege(r, 'app.guard_catalogue_fixture()', 'execute')
), 'FG01 publication checks expose no new API functions');

select t.ok(not exists (
  select 1 from unnest(array[
    '{"fixture_marker":null}', '{"programme_name":"Award (TEST)"}', '{"org_name":"(TEST) Agency"}',
    '{"summary":"a [TEST FIXTURE] item"}', '{"evidence":[{"quote":"GRANTBASE-FIXTURE-DO-NOT-PUBLISH"}]}',
    '{"eligible_states":["Lagos","[TEST FIXTURE]"]}', '{"official_url":"https://example.org/f"}',
    '{"evidence":[{"url":"https://www.example.com/a"}]}', '{"apply_url":"https://deep.example.net"}',
    '{"eligibility":{"rule":{"source_HREF":["HTTP://A.Example:8080/file"]}}}',
    '{"link":"https://site.invalid"}', '{"target_link":"https://localhost/a"}', '{"url":"https://some.test"}'
  ]::jsonb[]) d where app.catalogue_fixture_reason(d) is null
), 'FG02 fixture tags and reserved links are recognised in names, nested objects and arrays');

select t.ok(app.catalogue_fixture_reason('{
  "programme_name":"Fixture list design (test)",
  "org_name":"TESt scholarships",
  "summary":"Training (TEST) covers the fixture list for ages < 25. See https://example.org in the worksheet.",
  "evidence":[{"quote":"https://site.invalid is a placeholder.", "url":"https://example.org.ng/g"}],
  "official_url":"https://notexample.com/guide?site=example.net",
  "eligibility":{"rule":{"hyperlink":"https://site.invalid","GRANTBASE-FIXTURE":"ordinary"}}
}') is null, 'FG03 ordinary language, unrelated fields and similar domains are allowed');

\set editor '00000000-0000-0009-0000-0000000000e1'
\set admin '00000000-0000-0009-0000-0000000000a1'
\set programme '00000000-0000-0009-0000-0000000000f2'
\set org '00000000-0000-0009-0000-00000000000a'
select t.mk9(2510, :'programme', 'https://prelaunch.org/athletics-fixtures', 0);
select t.as_user('authenticated', :'editor');
update public.programme set summary = 'A sports award for students who help design the next fixture list, ages < 25.'
  where id = :'programme';
select t.works('select public.publish_cycle(t.c9(2510))', 'FG04 a legitimate sports fixture listing is publishable');
select t.as_owner();
create temp table fg_original as select * from public.v_public_cycle where cycle_id = t.c9(2510);
select count(*) as n from public.outbox \gset fg_
savepoint published;

select t.as_user('authenticated', :'editor');
update public.programme set name = 'Athletics (TEST) Award' where id = :'programme';
select t.refused('select public.publish_cycle(t.c9(2510))', 'GB088',
                 'FG05 an editor cannot publish a tagged programme');
select t.as_owner();
select t.ok((select count(*) = 1 from public.publication_version where cycle_id = t.c9(2510))
  and not exists (select * from fg_original except select * from public.v_public_cycle)
  and (select count(*) = :fg_n from public.outbox)
  and exists (select 1 from public.admin_event where entity='programme' and entity_id=:'programme'
               and actor=:'editor' and detail->'changed' ? 'name'),
  'FG06 a refused publication leaves the prior listing, delivery queue and draft audit history intact');
rollback to published;

select t.as_user('authenticated', :'admin');
update public.organisation set name = 'Athletics Foundation (TEST)' where id = :'org';
select t.refused('select public.publish_cycle(t.c9(2510))', 'GB088', 'FG07 the same rule applies to administrators');
rollback to published;

select t.as_user('authenticated', :'admin');
update public.cycle_evidence set quote = 'GRANTBASE-FIXTURE' where cycle_id=t.c9(2510);
select t.refused('select public.publish_cycle(t.c9(2510))', 'GB088', 'FG08 evidence cannot introduce a fixture marker');
rollback to published;

select t.as_user('authenticated', :'admin');
update public.cycle_evidence set url = 'https://www.example.com/rules' where cycle_id=t.c9(2510);
select t.refused('select public.publish_cycle(t.c9(2510))', 'GB088', 'FG09 reserved evidence URLs cannot be approved');
rollback to published;

select t.as_user('authenticated', :'admin');
update public.cycle set apply_url = 'https://apply.award.test/form' where id=t.c9(2510);
select t.refused('select public.publish_cycle(t.c9(2510))', 'GB088', 'FG10 reserved application URLs cannot be approved');
update public.cycle set apply_url = 'https://prelaunch.org/updated-fixtures' where id=t.c9(2510);
select t.works('select public.publish_cycle(t.c9(2510))', 'FG11 correcting the link permits a fresh approval');
select t.as_owner();
select t.ok((select count(*)=2 from public.publication_version pv join app.publication_subject ps on ps.version_id=pv.id
                where pv.cycle_id=t.c9(2510)), 'FG12 only valid approvals record a publication subject');
rollback;
