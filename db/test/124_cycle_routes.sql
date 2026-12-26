\ir ../staging-release.sql
\ir ../staging-release.sql
begin;
select t.ok((select count(*)=1 from cron.jobs where name='staging-release' and schedule='2-57/5 * * * *')
  and not has_function_privilege('authenticated','app.check_staging_release()', 'execute'), 'URL01 private verifier scheduled once');
insert into public.organisation(name,official_domain,verified_at)
  values ('Two intakes','intakes.example.org',now()) returning id as org \gset
insert into public.programme(slug,org_id,name,type,disciplines,summary,official_home_url)
  values ('two-intakes',:'org','Two intakes','scholarship','{engineering}',
    'A local fixture to detect canonical intake collisions.','https://intakes.example.org/')
  returning id as programme \gset
insert into public.cycle(programme_id,label,deadline_at,official_url)
  select :'programme', label, now()+interval '30 days', 'https://intakes.example.org/apply'
  from (values ('January'),('June')) l(label);
insert into public.cycle_evidence(cycle_id,field,url,quote)
  select id,'deadline',official_url,'Applications close within thirty days.' from public.cycle where programme_id=:'programme';
select t.as_user('authenticated','00000000-0000-0000-0000-0000000000a1');
select public.publish_cycle(id) from public.cycle where programme_id=:'programme';
reset role;
select t.ok(count(distinct programme_slug)=2 and bool_and(
  public.email_context(v.cycle_id)->>'page_url' = app.site_origin() || '/p/' || p.programme_slug
  and p.programme_slug='two-intakes/' || v.cycle_id)
  ,'URL02 two live cycles each verify and link independently')
from public.pending_versions() p join public.publication_version v on v.id=p.version_id
where p.programme_slug like 'two-intakes/%';
select t.ok(public.mark_version_live(version_id,null)='mismatch', 'URL03 absent digest cannot certify a release')
from public.pending_versions() where programme_slug like 'two-intakes/%';
select t.ok(count(*)=2,'URL04 failed versions must stay queued') from public.pending_versions() where programme_slug like 'two-intakes/%';
rollback;
