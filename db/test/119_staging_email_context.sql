-- Disposable test DB only. The staging installers commit their own changes.
\ir ../staging-dispatch.sql
\ir ../staging-go.sql
\ir ../staging-email-context.sql
\ir ../staging-email-context.sql
begin;
select t.ok(not has_function_privilege('anon','public.staging_email_context(uuid)','execute')
  and not has_function_privilege('authenticated','public.staging_email_context(uuid)','execute')
  and has_function_privilege('service_role','public.staging_email_context(uuid)','execute')
  and has_function_privilege('anon','public.staging_destination(uuid)','execute'),
  'ME01 service-only staging mail, public resolver unchanged');

insert into public.organisation(name,official_domain,verified_at)
  values ('Mail test','mail-test.example.org',now()) returning id as org \gset
insert into public.programme(slug,org_id,name,type,disciplines,summary,official_home_url)
  values ('test-mail-links',:'org','Test mail links','scholarship','{engineering}',
    'A local fixture used for checking staging email links.','https://mail-test.example.org/')
  returning id as programme \gset
insert into public.cycle(programme_id,label,deadline_at,official_url) values
  (:'programme','Test',now()+interval '3 days','https://mail-test.example.org/apply') returning id as cycle \gset
insert into public.cycle_evidence(cycle_id,field,url,quote) values
  (:'cycle','deadline','https://mail-test.example.org/apply','Applications close in three days.');
select t.as_user('authenticated','00000000-0000-0000-0000-0000000000a1');
select public.publish_cycle(:'cycle');
reset role;

set local role service_role;
select t.ok(public.staging_email_context(:'cycle') ? 'go_url'
  and public.staging_email_context(:'cycle') = public.email_context(:'cycle'),
  'ME02 an eligible redirect remains available');
reset role;
insert into public.edge_blocklist(cycle_id,reason) values (:'cycle','blocked for test');
set local role service_role;
select t.ok(public.staging_email_context(:'cycle') = public.email_context(:'cycle') - 'go_url'
  and public.email_context(:'cycle') ? 'go_url'
  and public.staging_email_context(:'cycle')->>'page_url' like '%/p/test-mail-links/' || :'cycle',
  'ME03 blocked staging redirects lose only the action and production is unchanged');
select t.ok(public.staging_email_context(gen_random_uuid()) is null, 'ME04 unknown cycles remain unavailable');
reset role;
delete from public.edge_blocklist where cycle_id=:'cycle';
update public.cycle set risk_score=40 where id=:'cycle';
select t.ok(app.staging_destination(:'cycle') is null
  and public.staging_email_context(:'cycle') = public.email_context(:'cycle') - 'go_url',
  'ME05 elevated risk also yields the listing alone');
rollback;
