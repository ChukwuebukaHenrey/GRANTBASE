begin;
reset role;
select set_config('request.jwt.claims','',true);
select repeat('7',64) as owner,repeat('8',64) as other,repeat('a',64) as key,
  extract(epoch from now())::bigint as sent,
  'https://nlngscholarships.smapply.io/prog/ugss/' as portal,
  'www.nigerialng.com' as host,'NLNG Undergraduate Scholarship' as topic \gset
select app.bind_scholarship_admin(:'owner','00000000-0000-0000-0000-0000000000a1');
select t.ok(not has_table_privilege('service_role','app.intake_search_budget','select')
  and bool_and(not has_function_privilege('anon',sig,'execute') and
    not has_function_privilege('authenticated',sig,'execute') and has_function_privilege('service_role',sig,'execute')),
  'ID01 only the worker can request searches or reserve free quota')
from (values ('public.request_owner_search(text,text,bigint,text,text)'),
  ('public.reserve_intake_discovery(text,uuid,uuid,text,integer)')) f(sig);
select public.queue_owner_links(:'owner',800,:sent,array[:'portal']);
select id,left(id::text,8) as ref from app.telegram_intake where update_id=800 \gset
select public.take_telegram_intake(:'owner',:'key',:'id')->>'lease' as lease \gset
select t.ok(not public.reserve_intake_discovery(:'other',:'id',:'lease','tavily',1)
  and not public.reserve_intake_discovery(:'owner',:'id',gen_random_uuid(),'tavily',1)
  and not public.reserve_intake_discovery(:'owner',:'id',:'lease','deepseek',1)
  and not public.reserve_intake_discovery(:'owner',:'id',:'lease','firecrawl',1)
  and not public.reserve_intake_discovery(:'owner',:'id',:'lease',null,1),'ID02 sender, lease and provider costs enforced');
select t.ok(public.reserve_intake_discovery(:'owner',:'id',:'lease','tavily',1),'ID03 automatic first-party lookup');
select t.ok(not public.reserve_intake_discovery(:'owner',:'id',:'lease','tavily',1)
  and public.reserve_intake_discovery(:'owner',:'id',:'lease','firecrawl',2),'ID04 one fallback and no retry charge');
select t.ok(public.hold_owner_alternatives(:'owner',:'id',:'lease','{}','No usable notice.'),'ID05 held after no result');
select t.ok(not public.request_owner_search(:'other',:'ref',801,:'host',:'topic')
  and not public.request_owner_search(:'owner',:'ref',800,:'host',:'topic')
  and not public.request_owner_search(:'owner',:'ref',801,:'host','https://private.org/record')
  and not public.request_owner_search(:'owner',:'ref',801,:'host','token 123456'),
  'ID06 unsafe input, wrong owner and stale commands denied');
select t.ok(bool_and(not public.request_owner_search(:'owner',:'ref',801,h,:'topic')),'ID07 public publisher domain required')
  from unnest(array['localhost','127.0.0.1','host.invalid','campusfrance.org','smapply.io','forms.surveymonkey.com']) h;
select t.ok(public.request_owner_search(:'owner',:'ref',801,:'host',:'topic'),'ID08 explicit public topic accepted');
select public.take_telegram_intake(:'owner',:'key',:'id') as job \gset
select :'job'::jsonb->>'lease' as lease \gset
select t.ok(:'job'::jsonb#>>'{payload,review,request,search,host}'=:'host' and
  :'job'::jsonb#>>'{payload,review,request,search,query}'=:'topic' and
  not public.hold_owner_link(:'owner',:'id',:'lease',jsonb_build_object('kind','rights','hash',:'key'),'Denied'),
  'ID09 search cannot create a source grant');
update app.intake_search_budget set daily=4;
select t.ok(not public.reserve_intake_discovery(:'owner',:'id',:'lease','tavily',1)
  and not public.reserve_intake_discovery(:'owner',:'id',:'lease','firecrawl',2),'ID10 daily limits are hard stops');
update app.intake_search_budget set daily=0,monthly=50 where provider='tavily';
update app.intake_search_budget set day=day-1,total=40 where provider='firecrawl';
select t.ok(not public.reserve_intake_discovery(:'owner',:'id',:'lease','tavily',1)
  and not public.reserve_intake_discovery(:'owner',:'id',:'lease','firecrawl',2),'ID11 monthly and non-renewing ceilings');
update app.intake_search_budget set day=day-interval '1 month' where provider='tavily';
select t.ok(public.reserve_intake_discovery(:'owner',:'id',:'lease','tavily',1),'ID12 new month resets recurring allowance');
select t.ok(daily=1 and monthly=1 and total=2,'ID13 only approved requests are charged')
  from app.intake_search_budget where provider='tavily';
select t.ok(public.hold_owner_alternatives(:'owner',:'id',:'lease',array['https://www.nigerialng.com/notice'],'Review source.'),
  'ID14 choice held for human review');
select t.ok(not public.request_owner_search(:'owner',:'ref',801,:'host',:'topic') and
  (select request is null from app.intake_work where id=:'id'),'ID15 explicit search cannot replay and query is cleared');
rollback;
