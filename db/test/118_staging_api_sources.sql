-- Full source path with the local network and cron stubs. No real requests.
begin;
select t.as_owner();
\ir ../staging-dispatch.sql
\ir ../staging-hack-club.sql
create function app.daily_ops_items() returns jsonb language sql stable as $$ select '[]'::jsonb $$;
\ir ../staging-daily-review.sql
\ir ../staging-api-sources.sql
\ir ../staging-api-sources.sql
select t.ok((select count(*)=3 and bool_and(s.permission_checked_by is null and f.approved_by is null and f.enabled)
    from public.source s join public.source_feed f on f.source_id=s.id where s.collection_method='api')
  and (select count(*)=1 from cron.jobs where name='opportunity-sources' and schedule='18 5 * * *')
  and not app.host_allowed('https://github.com/microsoft/ML-For-Beginners','github.com','{}'),
  'OS01 three fixed approvals, one schedule, no impersonation or blanket trust');
select t.ok(not has_function_privilege('authenticated','public.claim_opportunity_sources()','execute')
  and not has_function_privilege('authenticated','public.finish_opportunity_source(text,uuid,text,jsonb)','execute')
  and not has_function_privilege('anon','public.staging_source_leads()','execute')
  and not has_function_privilege('service_role','app.enqueue_opportunity_sources()','execute')
  and not has_table_privilege('authenticated','app.source_api_presence','select'),
  'OS02 collection, review and scheduler privileges are separate');
select app.enqueue_opportunity_sources();
select digest as ticket from app.dispatch_ticket where digest like 'opportunities:%' \gset
create temp table before_load as select (select count(*) from public.cycle) cycles,(select count(*) from public.outbox) deliveries;
set local role service_role;
select public.consume_dispatch_ticket(split_part(:'ticket',':',2)) as normal \gset
select public.consume_dispatch_ticket(:'ticket') as accepted \gset
select public.consume_dispatch_ticket(:'ticket') as replay \gset
create temp table claims as select * from public.claim_opportunity_sources();
select count(*) as repeated from public.claim_opportunity_sources() \gset
reset role;
select t.ok(not :'normal'::boolean and :'accepted'::boolean and not :'replay'::boolean and
  (select count(*)=3 from claims) and :repeated=0, 'OS03 one-shot tickets and exclusive leases');

\set ms '[{"external_id":"repo-343965132","title":"Microsoft ML for Beginners","url":"https://github.com/microsoft/ML-For-Beginners"}]'
\set skills '[{"external_id":"repo-445316705","title":"GitHub Skills – Introduction to GitHub","url":"https://github.com/skills/introduction-to-github"}]'
select extract(year from now() at time zone 'UTC')::text yr \gset
select jsonb_build_array(jsonb_build_object('external_id','lfx-'||:'yr'||'-t1','title','CNCF LFX Mentorship '||:'yr'||' – Term 1',
  'url','https://github.com/cncf/mentoring/tree/main/programs/lfx-mentorship/'||:'yr'||'/01-Mar-May',
  'opens_at',to_char(date_trunc('day',now() at time zone 'UTC'),'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'closes_at',to_char((now()+interval '5 days') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))) as cncf \gset
select lease as ms_lease from claims where key='microsoft' \gset
select t.refused(format('select public.finish_opportunity_source(%L,%L,%L,%L)','microsoft',:'ms_lease','ok',
  replace(:'ms','github.com','hack.devpost.com')),'22023','OS04 off-domain URL rejected');
select t.refused(format('select public.finish_opportunity_source(%L,%L,%L,%L)','microsoft',:'ms_lease','ok',
  replace(:'ms','microsoft/','other/')),'22023','OS05 wrong GitHub tenant rejected');
select t.refused(format('select public.finish_opportunity_source(%L,%L,%L,%L)','cncf',(select lease from claims where key='cncf'),'ok',
  jsonb_set(:'cncf'::jsonb,'{0,closes_at}','"2099-02-30T01:35:00Z"')),'22023','OS06 invalid application date rejected');
set local role service_role;
select public.finish_opportunity_source(key,lease,'ok',case key when 'cncf' then :'cncf'::jsonb
  when 'skills' then :'skills'::jsonb else :'ms'::jsonb || :'ms'::jsonb end) from claims;
select public.finish_opportunity_source('microsoft',:'ms_lease','ok',:'ms') is null as ignored \gset
reset role;
select t.ok(:'ignored'::boolean and (select count(*)=3 from app.source_api_presence)
  and (select count(*)=3 from app.current_source_leads l join app.opportunity_sources s on l.source_id=s.id)
  and (select cycles=(select count(*) from public.cycle) and deliveries=(select count(*) from public.outbox) from before_load)
  and (app.daily_review_payload()#>>'{counts,source_leads}')::int>=3,
  'OS07 one per identity, no published changes or outbox writes, pending review');
select t.as_user('authenticated',t.u8('b1'));
select t.ok(not exists(select from public.staging_source_leads()),'OS08 nonstaff cannot read the queue');
select t.as_user('authenticated',t.u8('e1'));
select t.ok((select count(*)=1 from public.staging_source_leads() where closes_at is not null),'OS09 staff see the mentorship window');
select id as ms_id from public.staging_source_leads() where title='Microsoft ML for Beginners' \gset
select t.refused(format('select public.review_source_lead(%s,%L)',:ms_id,'accepted'),'GB020','OS10 editors cannot auto-accept');
select t.as_user('authenticated',t.u8('a1'));
select t.ok(public.review_source_lead(:ms_id,'dismissed'),'OS11 admin dismissal');
select t.as_owner();
update public.source_feed set next_run_at=now() where source_id in (select id from app.opportunity_sources);
create temp table again as select * from public.claim_opportunity_sources();
select public.finish_opportunity_source(key,lease,'ok',:'ms') from again where key='microsoft';
select public.finish_opportunity_source(key,lease,'denied','[]') from again where key='skills';
update public.source set permission_status='restricted' where id=(select id from app.opportunity_sources where key='cncf');
select t.ok(public.finish_opportunity_source('cncf',(select lease from again where key='cncf'),'ok',:'cncf') is null,
  'OS12 permission change cancels in-flight collection');
\ir ../staging-api-sources.sql
select t.ok((select count(*)=1 and bool_and(l.decision='dismissed') from app.current_source_leads l
       join app.opportunity_sources a on l.source_id=a.id)
  and (select count(*)=2 from public.source_feed where source_id in(select id from app.opportunity_sources) and not enabled),
  'OS13 replays preserve human decisions, denials and pauses');
update app.source_api_presence set seen_at=now()-interval '27 hours';
select t.ok(not exists(select from app.current_source_leads l join app.opportunity_sources s on s.id=l.source_id),
  'OS14 stale API leads are hidden');
rollback;
