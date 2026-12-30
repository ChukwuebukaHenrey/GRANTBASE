-- Offline only. Fail if this is not the local suite's pg_cron and pg_net double.
begin;
reset role;
select set_config('request.jwt.claims','',true);
select t.ok(to_regclass('cron.jobs') is not null and not exists(
  select from pg_extension where extname in ('pg_net','pg_cron')),'RI00 isolated database required');
create or replace function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int)
  returns bigint language plpgsql as $$ begin raise exception 'Unexpected HTTP'; end $$;
create table cron.job(jobid bigint primary key,jobname text,active boolean);
alter table cron.job_run_details add column jobid bigint, add column status text;
create table app.operation_incident(id bigint primary key,title text,resolved_at timestamptz);
\ir ../staging-dispatch.sql
\ir ../staging-research.sql
\ir ../staging-automation.sql
\ir ../staging-telegram-intake.sql
\ir ../staging-research-intake.sql
\ir ../staging-research-intake.sql
select repeat('4',64) as owner,repeat('5',64) as other,repeat('6',64) as key,
  '00000000-0000-0000-0000-0000000000a1' as admin,
  'https://fund.example.org/awards/one' as first,
  'https://fund.example.org/awards/two' as second,
  'https://fund.example.org/terms' as terms,
  'https://trust.example.org/awards/one' as exact,
  app.research_now()::date as today \gset
select app.bind_scholarship_admin(:'owner',:'admin');
insert into app.research_run(day,provider) values(:'today','chatgpt');
insert into app.research_lead(day,url,title,evidence)
  select :'today',u,'Never use this title','Never use this evidence' from unnest(array[:'first',:'second',:'exact']) u;
select t.ok((select count(*)=1 from cron.jobs where name='research-intake' and schedule='*/15 * * * *')
  and (select count(*)=3 from cron.jobs where name in ('telegram-intake','telegram-release','research-prune'))
  and not (app.research_intake_status()->>'enabled')::boolean
  and app.run_research_intake()=0 and not exists(select from app.telegram_intake),'RI01 inert installation, existing jobs intact');
select t.ok(bool_and(not has_function_privilege('anon',sig,'execute')
  and not has_function_privilege('authenticated',sig,'execute')
  and has_function_privilege('service_role',sig,'execute')=worker),'RI02 scheduler owner only, worker RPCs isolated')
from (values ('app.set_research_intake(boolean)',false),('app.run_research_intake()',false),
  ('app.research_intake_status()',false),('app.take_owner_intake(text,text,uuid)',false),
  ('app.decide_owner_link(text,uuid,text,text)',false),('app.owner_publication_proof(text,uuid,text)',false),
  ('app.queue_discovery(text,bigint,text,text,uuid,bigint)',false),
  ('public.research_intake_status(text)',true),('public.research_permission_queue(text,text)',true),
  ('public.track_research_permission(text,text,text)',true),('public.refresh_research_permission(text,text,bigint)',true)) f(sig,worker);
select t.ok(not has_table_privilege('service_role','app.research_intake_config','select')
  and not has_table_privilege('authenticated','app.discovery_pending','select')
  and not has_table_privilege('anon','app.research_permissions','select')
  and public.research_intake_status(:'other') is null and public.research_permission_queue(:'other') is null,
  'RI03 private data and health limited to paired owner');

insert into public.organisation(name,official_domain,verified_at)
  values('Study Trust','trust.example.org',now()) returning id as org \gset
insert into public.source(name,url,organisation_id,kind,is_primary,permission_status,permission_basis,permission_note)
  values('Legacy page',:'exact',:'org','official_page',true,'allowed','written_permission','Fixture') returning id as src \gset
select app.enable_intake_page(:'src');
-- An older, still valid chat grant cannot silently become recurring.
insert into app.intake_scope(actor,host,boundary,folder,lead,organisation,terms,policy_hash,approved_at,expires_at)
  values(:'admin','fund.example.org','https://fund.example.org/awards/',true,false,'Science Fund',:'terms',
    :'key',now()-interval '1 day',now()+interval '2 days') returning id as manual \gset
insert into app.research_run(day,provider) values(:'today'::date-7,'chatgpt'),(:'today'::date-6,'chatgpt');
insert into app.research_lead(day,url,title,evidence,dismissed) values
  (:'today'::date-7,'https://old.example.org/notice','Test','Test',false),
  (:'today','https://dismissed.example.org/notice','Test','Test',true);
insert into app.research_lead(day,url,title,evidence)
  select :'today',u,'Test','Test' from unnest(array[:'first'||'/','https://user@fake.org/notice',
    'https://bad.org/award?a=1','https://bad.org/private/data','https://bad.org/notice.pdf',
    'https://portal.example.org/notice','https://127.0.0.1/notice','https://campusfrance.org/app',
    'https://devpost.com/awards','https://other.smapply.io/prog/one']) u;
select app.set_research_intake(true);
do $$ begin execute (select command from cron.jobs where name='research-intake'); end $$;
select t.ok((select count(*)=2 and bool_and(update_id is null and not acknowledged
  and discovery_kind='research' and link in (:'first',:'exact')) from app.telegram_intake)
  and app.run_research_intake()=0 and not exists(select from app.scholarship_candidate)
  and not exists(select from app.intake_scope where discovery),
  'RI04 exact notice and one rights prompt, safe URLs, deduplication, no invented messages or grants');
select public.research_intake_status(:'owner') as health \gset
select t.ok(:'health'::jsonb @> '{"healthy":true,"blocked":2,"prompts_today":1,"queued_today":2}'::jsonb
  and :'health' !~ 'https|example|Never use','RI05 aggregate blocked count includes the other link on this host');
select id as ticket,left(id::text,8) as ref from app.telegram_intake where link=:'first' \gset
select id as legacy from app.telegram_intake where link=:'exact' \gset
savepoint pause;
select app.set_research_intake(false);
select t.ok(app.run_research_intake()=0 and public.take_telegram_intake(:'owner',:'key') is null,
  'RI06 pause blocks new claims');
select t.ok(not public.request_intake_terms(:'owner',:'ref',122,'official',:'terms','Science Fund')
  and public.queue_owner_links(:'owner',121,extract(epoch from now())::bigint,array[:'exact'])->>'queued'='1',
  'RI06a paused machine review refuses commands and leaves manual intake available');
select app.set_research_intake(true);
select t.ok((select status='duplicate' from app.telegram_intake where id=:'legacy')
  and public.take_telegram_intake(:'owner',:'key',:'legacy') is null,'RI06b no duplicate after resume');
rollback to pause;
select app.bind_scholarship_admin(:'other',:'admin');
select t.ok(app.run_research_intake()=0 and not exists(select from app.research_intake_owner),
  'RI07 a new binding needs a fresh opt-in');
rollback to pause;
update app.research_lead set dismissed=true where url=:'exact';
select t.ok(public.take_telegram_intake(:'owner',:'key',:'legacy') is null,'RI08 dismissal before inspection');
rollback to pause;
select public.take_telegram_intake(:'owner',:'key',:'legacy') as exact_job \gset
select t.ok(:'exact_job'::jsonb#>>'{payload,url}'=:'exact' and :'exact_job'::jsonb->>'kind'='inspect'
  and not (:'exact_job'::jsonb->'payload' ? 'review') and :'exact_job'::jsonb#>>'{payload,discovery}'='research',
  'RI09 exact grant uses the existing registered intake path');
select public.take_telegram_intake(:'owner',:'key',:'ticket') as job \gset
select t.ok(:'job'::jsonb#>>'{payload,review,kind}'='prompt' and :'job'::jsonb->>'kind'='notice'
  and :'job'::jsonb#>>'{payload,review,target}'=:'first' and :'job' !~ 'Never use'
  and :'job'::jsonb#>>'{payload,review,permission_queue}'='true'
  and public.finish_telegram_intake(:'owner',:'ticket',(:'job'::jsonb->>'lease')::uuid,true,null),
  'RI10 no inspection or imported facts on unapproved hosts');
select t.ok(not public.track_research_permission(:'other',:'ref','requested')
  and not public.track_research_permission(:'owner',:'ref','approved')
  and not public.refresh_research_permission(:'owner',:'ref',42),'RI11 no forged permission or premature refresh');
savepoint tracked;
select public.request_owner_notice(:'owner',:'ref',44,'https://fresh.example.org/current');
select public.take_telegram_intake(:'owner',:'key',:'ticket')->>'lease' as fresh_lease \gset
select public.hold_owner_link(:'owner',:'ticket',:'fresh_lease','{"kind":"prompt","official":true}','New target');
select t.ok(public.research_permission_queue(:'owner',:'ref')='[]'
  and not public.track_research_permission(:'owner',:'ref','declined')
  and public.take_telegram_intake(:'owner',:'key',:'ticket')#>'{payload,review,permission_queue}' is null
  and not exists(select from app.discovery_pending where url=:'first'),
  'RI11b replacement notice never offers tracking or a decline on the original host');
rollback to tracked;
-- The preview is bounded. An explicit reference remains addressable even
-- when overdue follow-ups occupy the entire preview.
with leads as (
  insert into app.research_lead(day,url,title,evidence)
    select :'today','https://pending'||n||'.example.org/award','Test','Test' from generate_series(1,5) n
    returning id,url
), tickets as (
  insert into app.telegram_intake(chat_hash,position,sent_at,link,status,discovery_kind,discovery_id,
    discovery_prompt,permission_state,requested_at)
    select :'owner',1,now()-interval '8 days',url,'held','research',id,true,'requested',now()-interval '8 days'
    from leads returning id,link
)
insert into app.intake_work(id,target,offer) select id,link,'{"kind":"prompt"}' from tickets;
select t.ok(jsonb_array_length(public.research_permission_queue(:'owner'))=5
  and public.research_permission_queue(:'owner',:'ref')->0->>'url'=:'first',
  'RI11a explicit references work past the five-row preview');
rollback to tracked;
select t.ok(public.track_research_permission(:'owner',:'ref','draft')
  and public.track_research_permission(:'owner',:'ref','requested'),'RI12 draft and request bookkeeping');
update app.telegram_intake set requested_at=now()-interval '7 days',sent_at=now()-interval '8 days' where id=:'ticket';
select t.ok(public.track_research_permission(:'owner',:'ref','requested')
  and not public.track_research_permission(:'owner',:'ref','draft'),'RI13 do not reset outstanding requests');
select t.ok(public.research_permission_queue(:'owner') @> '[{"follow_up":true,"expired":true,"state":"requested"}]'
  and app.run_research_intake()=0 and not exists(select from app.intake_scope where discovery),
  'RI14 overdue request is visible but never grants rights or automatically nudges');
select app.run_research_intake();
select t.ok((select count(*)=1 and bool_and(summary like '%/permissions%') from app.scholarship_job
  where kind='alert' and job_key like 'permission-follow-up:%'),'RI14a one owner reminder, no external request');
select t.ok(public.refresh_research_permission(:'owner',:'ref',44)
  and not public.refresh_research_permission(:'owner',:'ref',44),'RI15 explicit refresh only once');
select t.ok(public.research_permission_queue(:'owner') @> '[{"follow_up":true,"expired":false,"state":"requested"}]'
  and not public.request_intake_terms(:'owner',:'ref',45,'official',:'terms','Science Fund'),
  'RI16 fresh reference retains follow-up age, expired command stays dead');
rollback to tracked;
select t.ok(public.track_research_permission(:'owner',:'ref','declined'),'RI17 decline closes request');
select t.ok(public.research_permission_queue(:'owner')='[]' and app.run_research_intake()=0,
  'RI18 no repeated prompts on decline');
delete from app.telegram_intake where id=:'ticket';
select t.ok(app.run_research_intake()=0 and not exists(select from app.discovery_pending where url=:'first'),
  'RI18a do-not-contact survives work retention');
rollback to tracked;

select t.ok(public.request_intake_terms(:'owner',:'ref',46,'official',:'terms','Science Fund'),
  'RI19 existing owner command starts a policy check');
select public.take_telegram_intake(:'owner',:'key',:'ticket') as job \gset
select t.ok(:'job'::jsonb#>>'{payload,review,request,terms}'=:'terms'
  and :'job'::jsonb#>'{payload,review,scope}' is null
  and public.hold_owner_link(:'owner',:'ticket',(:'job'::jsonb->>'lease')::uuid,
    jsonb_build_object('kind','rights','hash',:'key'),'Review rights'),
  'RI20 prior chat-only permissions ignored, no new grant before explicit decision');
select public.take_telegram_intake(:'owner',:'key',:'ticket') as job \gset
select t.ok(public.finish_telegram_intake(:'owner',:'ticket',(:'job'::jsonb->>'lease')::uuid,true,null)
  and public.decide_owner_link(:'owner',:'ticket',:'other','f')='denied','RI21 nonce required');
select t.ok(public.decide_owner_link(:'owner',:'ticket',:'key','f')='queued','RI22 owner grants discovery on this folder');
select t.ok((select not discovery and revoked_at is null from app.intake_scope where id=:'manual')
  and (select count(*)=1 from app.intake_scope where discovery and folder)
  and app.run_research_intake()=1,'RI23 grant resumes the sibling without changing existing approvals');
select t.ok(app.run_research_intake()=0 and (select count(*)=1 from app.telegram_intake where link=:'second'),
  'RI24 recurring scan idempotent');
select public.take_telegram_intake(:'owner',:'key',:'ticket') as job \gset
select (:'job'::jsonb#>>'{payload,review,scope,id}')::uuid as grant_id,
  (:'job'::jsonb->>'lease')::uuid as lease,:'key' as policy,:'first' as page \gset
select public.bind_owner_page(:'owner',:'ticket',:'lease',:'grant_id',:'policy') as bound \gset
\ir owner_notice_fixture.sql
select t.ok(public.verify_owner_draft(:'owner',:'ticket',:'lease',:'policy'),'RI25 scoped fingerprint bound');
select t.ok(public.stage_telegram_intake(:'owner',:'ticket',:'lease',(:'bound'::jsonb->>'id')::uuid,
  :'bound'::jsonb->>'revision',:'doc')='pending','RI26 real evidence gate reached');
select public.take_telegram_intake(:'owner',:'key',:'ticket')#>>'{payload,id}' as card \gset
select t.ok(public.owner_publication_proof(:'owner',:'card',:'key')#>>'{sources,0,terms}'=:'terms'
  and public.decide_scholarship(:'card',:'key',:'owner','approve',null)->>'status'='denied',
  'RI27 approval still requires the policy and evidence recheck');
savepoint delivered;
update app.telegram_intake set attempts=3 where id=:'ticket' returning lease as delivered_lease \gset
select public.finish_telegram_intake(:'owner',:'ticket',:'delivered_lease',true,null);
select t.ok(app.research_intake_status()->>'failed'='0','RI27a successful final retry is not a failed delivery');
select t.ok((select approval_card_at is null from app.telegram_intake where id=:'ticket')
  and not exists(select from app.telegram_card_latency where measured>0),
  'RI27d successful scheduled discovery cards never count as owner pastes');
rollback to delivered;
-- Model a previous local fixture's pending build. No publication or HTTP.
savepoint release_clock;
select v.id as fixture_version,v.cycle_id as fixture_cycle
  from public.publication_version v join public.v_public_cycle p on p.version_id=v.id
  where p.status='published' and v.build_status='pending'
    and not exists(select from public.edge_blocklist b where b.cycle_id=v.cycle_id)
    and v.id=(select max(id) from public.publication_version where cycle_id=v.cycle_id)
  order by v.id limit 1 \gset
update public.publication_version set approved_at=now() where id=:fixture_version;
update app.telegram_intake set sent_at=now()-interval '1 hour' where id=:'ticket';
update app.scholarship_candidate set status='published',cycle_id=:'fixture_cycle' where id=:'card';
select public.take_telegram_intake(:'owner',:'key',:'ticket') as building \gset
select t.ok(:'building'::jsonb#>>'{payload,state}'='building' and public.finish_telegram_intake(
  :'owner',:'ticket',(:'building'::jsonb->>'lease')::uuid,true,null),'RI27b owner delay does not count as build delay');
update public.publication_version set approved_at=now()-interval '181 seconds' where id=:fixture_version;
select t.ok(public.take_telegram_intake(:'owner',:'key',:'ticket')#>>'{payload,state}'='delayed',
  'RI27c delay gets a separate delivery after three minutes');
rollback to release_clock;
savepoint dismissed;
update app.research_lead set dismissed=true where url=:'first';
select t.ok(public.owner_publication_proof(:'owner',:'card',:'key')='{"stale":true}'
  and public.decide_scholarship(:'card',:'key',:'owner','approve_checked',null)->>'status'='stale',
  'RI28 dismissal blocks approval and discloses no URL');
rollback to dismissed;
select t.ok(public.decide_scholarship(:'card',:'key',:'owner','reject','incorrect')->>'status'='rejected',
  'RI29 real rejection recorded');
delete from app.telegram_intake where id=:'ticket';
select t.ok(app.run_research_intake()=0 and not exists(select from app.discovery_pending where url=:'first'),
  'RI30 even after intake retention a rejected cycle is not offered again');
select public.revoke_owner_scope(:'owner',:'grant_id');
select id as sibling from app.telegram_intake where link=:'second' \gset
select t.ok(public.take_telegram_intake(:'owner',:'key',:'sibling')#>'{payload,review,scope}' is null,
  'RI31 revoked discovery rights cannot fall back to a still-valid private grant');
select t.ok(public.queue_owner_links(:'owner',123,extract(epoch from now())::bigint,
  array['https://fund.example.org/awards/manual'])->>'queued'='1','RI32 manual paste remains available');
select id as pasted from app.telegram_intake where update_id=123 \gset
select t.ok(public.take_telegram_intake(:'owner',:'key',:'pasted')#>>'{payload,review,scope,id}'=:'manual',
  'RI33 original manual grant preserved');

savepoint before_feed;
insert into public.source(name,url,kind,collection_method,permission_status,permission_basis,permission_note)
  values('Approved feed','https://rss.example.org/feed','rss','rss_poll','allowed','written_permission','Fixture')
  returning id as rss \gset
insert into public.source_feed(source_id,url,enabled,approved_by,approved_at)
  values(:'rss','https://rss.example.org/feed',true,:'admin',now()-interval '7 days');
insert into public.source_lead(source_id,url,title,decision,discovered_at) values
  (:'rss','https://college.example.org/award','Never reuse this title',null,now()-interval '6 days'),
  (:'rss','https://college.example.org/old','Old notice',null,now()-interval '8 days'),
  (:'rss','https://college.example.org/declined','Dismissed','dismissed',now()),
  (:'rss','https://college.example.org/session/token','Unsafe',null,now());
select t.ok(app.run_research_intake()=1,'RI34 approved RSS backfill');
select id as feed from app.telegram_intake where discovery_kind='feed' \gset
select t.ok((select link='https://college.example.org/award' and status='held' from app.telegram_intake where id=:'feed')
  and (select count(*)=1 from app.telegram_intake where discovery_kind='feed'),
  'RI35 only a public undismissed recent link, no automatic grant on the notice');
savepoint active_feed;
update public.source_feed set enabled=false where source_id=:'rss';
select t.ok(public.take_telegram_intake(:'owner',:'key',:'feed') is null,'RI36 paused feeds cannot proceed');
rollback to active_feed;
update public.source_lead set decision='dismissed' where source_id=:'rss' and decision is null;
select t.ok(public.take_telegram_intake(:'owner',:'key',:'feed') is null,'RI37 dismissed feed lead cannot proceed');
rollback to active_feed;
select t.ok(public.take_telegram_intake(:'owner',:'key',:'feed')#>>'{payload,discovery}'='feed',
  'RI38 feed provenance in the worker payload');
rollback to before_feed;

insert into app.research_lead(day,url,title,evidence)
  select :'today','https://fresh'||n||'.example.org/awards/open','Test','Test' from generate_series(1,5) n;
select t.ok(app.run_research_intake()=2,'RI39 two new prompt hosts per Lagos day');
select t.ok(app.run_research_intake()=0 and (app.research_intake_status()->>'blocked')::int>=5,
  'RI40 no repeat on a second tick, backlog remains visible');
insert into app.intake_scope(actor,host,boundary,folder,lead,organisation,terms,policy_hash,discovery)
  values(:'admin','bulk.example.org','https://bulk.example.org/awards/',true,false,'Bulk Test',
    'https://bulk.example.org/terms',:'key',true);
insert into app.research_lead(day,url,title,evidence)
  select :'today','https://bulk.example.org/awards/item-'||n,'Test','Test' from generate_series(1,12) n;
select app.run_research_intake();
select t.ok((app.research_intake_status()->>'queued_today')::int=10 and app.run_research_intake()=0
  and (app.research_intake_status()->>'waiting')::int>0,'RI41 ten machine jobs total, including prompts');
rollback to before_feed;

-- A failure after work starts must roll back the batch and notify the owner once.
insert into app.research_lead(day,url,title,evidence)
  values(:'today','https://news.example.org/notice','Test','Test');
create function pg_temp.stop_enqueue() returns trigger language plpgsql as $$
begin raise exception 'Never disclose this detail'; end $$;
create trigger fail_queue before insert on app.telegram_intake for each row execute function pg_temp.stop_enqueue();
select app.run_research_intake();
select app.run_research_intake();
select t.ok((select count(*)=1 and bool_and(summary not like '%Never disclose%') from app.scholarship_job
    where kind='alert' and job_key like 'research-intake:%')
  and not (app.research_intake_status()->>'healthy')::boolean
  and not exists(select from app.telegram_intake where link='https://news.example.org/notice'),
  'RI42 failed runs are atomic, marked unhealthy and alert once with no raw error');
drop trigger fail_queue on app.telegram_intake;
select t.ok(app.run_research_intake()=1,'RI43 next tick recovers');
select t.ok((app.research_intake_status()->>'healthy')::boolean,'RI44 recovery visible');
select t.ok(app.research_intake_status()->>'hackathons' is null,'RI45 missing Hack Club queue is not a zero count');
\ir ../staging-hack-club.sql
create function app.daily_ops_items() returns jsonb language sql stable as $$ select '[]'::jsonb $$;
\ir ../staging-daily-review.sql
select public.store_hack_club(jsonb_build_array(jsonb_build_object('external_id','hack1','title','Test Hackathon',
  'url','https://hack.example.org/event','virtual',true,
  'starts_at',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'ends_at',to_char((now()+interval '1 day') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))));
select t.ok(app.research_intake_status()->>'hackathons'='1' and not exists(
  select from app.discovery_pending where url='https://hack.example.org/event'),'RI46 attributed staff queue counted separately');
update app.hack_club_snapshot set checked_at=now()-interval '26 hours';
select t.ok(app.research_intake_status()->>'hackathons' is null,'RI47 stale snapshot is not a zero count');
rollback;
