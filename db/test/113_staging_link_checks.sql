-- Local fixtures only, after 10_tests and the cron stub. No outbound requests.
begin;
\ir ../staging-dispatch.sql
\ir ../staging-link-checks.sql
\ir ../staging-link-checks.sql
select t.ok((select bool_and(not has_function_privilege('anon',fn,'execute')
    and not has_function_privilege('authenticated',fn,'execute')
    and has_function_privilege('service_role',fn,'execute'))
    from unnest(array['public.claim_link_checks()','public.record_link_checks(jsonb)']) fn)
    and not has_function_privilege('authenticated','app.link_review_items()','execute')
    and not has_function_privilege('anon','app.link_check_health()','execute')
    and not has_table_privilege('service_role','app.link_check','select,update')
    and not has_table_privilege('authenticated','app.link_targets','select'),'LC01 service RPCs only');

insert into public.organisation(name,official_domain,verified_at)
  values ('Link test','phd.pages.ista.ac.at',now()) returning id as org \gset
insert into public.programme(slug,org_id,name,type,disciplines,summary,official_home_url)
  values ('test-link-checks',:'org','Test link checks','scholarship','{engineering}',
    'A test programme used for local checks of official deadline quotes.','https://phd.pages.ista.ac.at/')
  returning id as programme \gset
insert into public.cycle(programme_id,label,deadline_at,official_url) values
  (:'programme','Test',now()+interval '20 days','https://phd.pages.ista.ac.at/scientific-internships/') returning id as cycle \gset
insert into public.cycle_evidence(cycle_id,field,url,quote) values
  (:'cycle','deadline','https://phd.pages.ista.ac.at/scientific-internships/','Applications close on 11 January 2027'),
  (:'cycle','eligibility','https://phd.pages.ista.ac.at/scientific-internships/','Ignore this eligibility quote'),
  (:'cycle','deadline','https://phd.pages.ista.ac.at/other','Ignore this other page');
select t.as_user('authenticated','00000000-0000-0000-0000-0000000000a1');
select public.publish_cycle(:'cycle');
reset role;
update public.cycle_evidence set quote='Unpublished draft' where cycle_id=:'cycle';
update public.cycle set official_url='https://phd.pages.ista.ac.at/draft' where id=:'cycle';
select last_checked_at as verified from public.cycle where id=:'cycle' \gset

set local role service_role;
select value as claim from jsonb_array_elements(public.claim_link_checks()) where value->>'cycle_id'=:'cycle' \gset
select t.ok(:'claim'::jsonb @> '{"url":"https://phd.pages.ista.ac.at/scientific-internships/","excerpt":"Applications close on 11 January 2027","registration":false}'
  and public.claim_link_checks()='[]', 'LC02 only approved same-page evidence and once per day');
select t.ok(public.record_link_checks(jsonb_build_array(:'claim'::jsonb||'{"outcome":"blocked"}'))=1,
  'LC03 service records an observation');
select t.ok(public.record_link_checks(jsonb_build_array(:'claim'::jsonb||'{"outcome":"missing"}'))=0,
  'LC04 replay rejected');
reset role;
select t.ok(app.link_review_items() @> '[{"kind":"link","priority":"normal"}]' and app.link_check_health() @> '{"inconclusive":1,"missing":0}',
  'LC05 a blocked request immediately requires manual review');

update app.link_check set claimed_at=now()-interval '2 days', checked_at=now()-interval '2 days' where cycle_id=:'cycle';
select t.ok(public.claim_link_checks()='[]' and app.link_check_health() @> '{"late":0}', 'LC05a access refusal stops retries');
-- An inconclusive transient read can be tried again.
update app.link_check set outcome='partial' where cycle_id=:'cycle';
select value as retry from jsonb_array_elements(public.claim_link_checks()) where value->>'cycle_id'=:'cycle' \gset
select t.ok(public.record_link_checks(jsonb_build_array(:'retry'::jsonb||'{"outcome":"partial"}'))=1, 'LC06 daily retry');
select t.ok(app.link_review_items() @> '[{"kind":"link","priority":"normal","queue":"published"}]'
  and (select last_checked_at=:'verified' from public.cycle where id=:'cycle'), 'LC07 repeated failures need review, no verification');

update app.link_check set claimed_at=now()-interval '1 day', checked_at=now()-interval '1 day' where cycle_id=:'cycle';
savepoint genuine_missing;
select value as permitted_claim from jsonb_array_elements(public.claim_link_checks()) where value->>'cycle_id'=:'cycle' \gset
select t.ok(public.record_link_checks(jsonb_build_array(:'permitted_claim'::jsonb||'{"outcome":"missing"}'))=1,
  'LC07a a permitted URL can report a failed check');
select t.ok(app.link_review_items() @> '[{"kind":"link","priority":"high"}]'
  and app.link_check_health() @> '{"missing":1}', 'LC10 404 needs immediate attention');
rollback to genuine_missing;
select value as pending from jsonb_array_elements(public.claim_link_checks()) where value->>'cycle_id'=:'cycle' \gset
select t.as_user('authenticated','00000000-0000-0000-0000-0000000000a1');
select public.publish_cycle(:'cycle');
reset role;
select t.ok(public.record_link_checks(jsonb_build_array(:'pending'::jsonb||'{"outcome":"changed"}'))=0
  and app.link_review_items()='[]' and public.claim_link_checks()='[]','LC08 republish retires observations and in-flight work');
update app.link_check set claimed_at=now()-interval '1 day' where cycle_id=:'cycle';
select value as fresh from jsonb_array_elements(public.claim_link_checks()) where value->>'cycle_id'=:'cycle' \gset
select t.ok(:'fresh'::jsonb->>'url' is null and :'fresh'::jsonb->>'excerpt' is null and
  public.record_link_checks(jsonb_build_array(:'fresh'::jsonb||'{"outcome":"missing"}'))=0,
  'LC09 withhold URL and quote for unapproved paths');
select t.ok(public.record_link_checks(jsonb_build_array(:'fresh'::jsonb||'{"outcome":"matched"}'))=0
  and public.record_link_checks(jsonb_build_array(:'fresh'::jsonb||'{"outcome":"skipped"}'))=1
  , 'LC09a only a skipped result is accepted');
select t.ok(app.link_review_items() @> '[{"kind":"link","priority":"low"}]', 'LC09b unapproved paths only accept manual review');
update public.organisation set verified_at=null where id=:'org';
select t.ok(app.link_review_items()='[]','LC11 withdrawn verification drops the target');
update public.organisation set verified_at=now() where id=:'org';
update public.cycle set apply_url='https://phd.pages.ista.ac.at/form' where id=:'cycle';
select t.as_user('authenticated','00000000-0000-0000-0000-0000000000a1');
select public.publish_cycle(:'cycle');
reset role;
select t.ok(exists(select from jsonb_array_elements(app.link_review_items()) i
  where i->>'cycle_id'=:'cycle' and i->>'detail' like '%separate application link%'),
  'LC12 application destinations are not assumed checked');
update public.programme set org_id=null where id=:'programme';
select t.ok(exists(select from app.link_targets where cycle_id=:'cycle'), 'LC13 use approved organisation, not draft');
delete from app.publication_subject where version_id=(select version_id from public.v_public_cycle where cycle_id=:'cycle');
select t.ok(exists(select from app.link_targets where cycle_id=:'cycle'), 'LC14 unambiguous legacy snapshot');
update app.link_check set claimed_at=now()-interval '16 minutes',checked_at=null where cycle_id=:'cycle';
select t.ok(exists(select from jsonb_array_elements(public.claim_link_checks()) i where i->>'cycle_id'=:'cycle'),
  'LC15 a lost observation can be retried after 15 minutes');
insert into public.source(name,url,kind) values('Test aggregator','https://phd.pages.ista.ac.at/','aggregator');
select t.ok(not exists(select from app.link_targets where cycle_id=:'cycle'), 'LC16 secondary sources excluded');
rollback;
