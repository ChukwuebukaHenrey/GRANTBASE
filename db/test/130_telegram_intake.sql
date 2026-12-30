-- Synthetic records only. Use the local Supabase shim, no live HTTP requests.
begin;
reset role;
select set_config('request.jwt.claims','',true);
select t.ok(to_regclass('cron.jobs') is not null and not exists(
  select from pg_extension where extname in ('pg_net','pg_cron')),'TI00 offline cron shim required');
create temp table intake_calls(id bigint generated always as identity,url text);
create or replace function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int)
  returns bigint language sql as $$ insert into pg_temp.intake_calls(url) values($1) returning id $$;
create or replace function app.check_staging_release() returns bigint language sql as $$
  insert into pg_temp.intake_calls(url) values ('verify') returning id
$$;
\ir ../staging-dispatch.sql
\ir ../staging-telegram-intake.sql
-- Execute the actual installed cleanup command against the local cron shim.
create table cron.job(jobid bigint primary key,jobname text,
  database text default current_database(),username text default current_user);
alter table cron.job_run_details add column jobid bigint,add column status text;
insert into cron.job(jobid,jobname) values
  (1,'telegram-intake'),(2,'telegram-release'),(3,'telegram-intake-retention'),(4,'dispatch');
insert into cron.job values (5,'telegram-intake','another_database',current_user),
  (6,'telegram-release',current_database(),'another_owner');
insert into cron.job_run_details(jobid,status,end_time)
  select j.jobid,r.status,now()-r.age from cron.job j cross join (values
    ('succeeded',interval '25 hours'),('succeeded',interval '23 hours'),
    ('failed',interval '8 days'),('failed',interval '6 days'),('running',null::interval)
  ) r(status,age);
do $$ begin execute (select command from cron.jobs where name='telegram-intake-retention'); end $$;
select t.ok((select count(*)=6 and bool_and(case status
  when 'succeeded' then end_time=now()-interval '23 hours'
  when 'failed' then end_time=now()-interval '6 days'
  else status='running' and end_time is null end)
  from cron.job_run_details where jobid in (1,2)),'TI00c prune old successes and failures, retain active and recent runs');
select t.ok((select count(*)=20 from cron.job_run_details where jobid between 3 and 6),
  'TI00d preserve unrelated schedules, databases and owners');
select app.accelerate_telegram_release();
select t.ok(not exists(select from intake_calls) and public.claim_telegram_build() is null and
  not has_function_privilege('authenticated','public.claim_telegram_build()','execute'),
  'TI00a no wake-up or claim before a Telegram approval');
select t.ok(app.enqueue_telegram_intake() is null,'TI00b no network job without work');
select t.ok(not has_function_privilege('authenticated','public.telegram_intake_sources()','execute')
  and not has_function_privilege('anon','public.telegram_intake_status(text)','execute')
  and not has_function_privilege('authenticated','public.queue_telegram_intake(text,bigint,bigint,text[])','execute')
  and not has_function_privilege('authenticated','public.take_telegram_intake(text,text,uuid)','execute')
  and not has_function_privilege('anon','public.stage_telegram_intake(text,uuid,uuid,uuid,text,jsonb)','execute')
  and not has_table_privilege('service_role','app.telegram_intake','select'),'TI01 private queue and service-only RPCs');
select repeat('a',64) as chat,repeat('b',64) as nonce,extract(epoch from now())::bigint as sent,
  'https://intake.example.org/scholarship' as link \gset
select app.bind_scholarship_admin(:'chat','00000000-0000-0000-0000-0000000000a1');
insert into public.organisation(name,official_domain,verified_at)
  values('Example University','intake.example.org',now()) returning id as org \gset
insert into public.source(name,organisation_id,url,kind,is_primary,permission_status,permission_basis,permission_note)
  values('Telegram fixture',:'org',:'link','official_page',true,'allowed','written_permission','Offline synthetic permission')
  returning id as src \gset
select app.enable_intake_page(:'src');
select t.ok(not exists(select from public.scholarship_sources() where id=:'src')
  and exists(select from public.telegram_intake_sources() where id=:'src' and not lead)
  and not has_function_privilege('service_role','app.enable_intake_page(uuid)','execute'),
  'IG00 dedicated intake pages are isolated from the daily scanner');
select jsonb_build_object('url',:'link','original_url',:'link','apply_url',:'link'||'/portal','title','Example Scholarship','organiser','Example University',
  'kind','scholarship','eligibility','Open to Nigerian students in all fields of study.','funding','Full tuition and a monthly stipend.',
  'deadline_on',current_date+45,'fee_required',false,'confidence','high','flags','[]'::jsonb,
  'quotes',jsonb_build_object('eligibility','Open to Nigerian students in all fields of study.','funding','Full tuition and a monthly stipend.',
    'deadline','Application deadline: '||(current_date+45),'fee','No application fee.'),
  'lines','{"title":1,"organiser":2,"eligibility":3,"funding":4,"deadline":5,"fee":8,"route":7,"documents":6}'::jsonb,
  'guide',jsonb_build_object('route','Direct application','summary','Tuition support for Nigerian students.',
    'watchOut','Check the required documents.','steps',jsonb_build_array(
      jsonb_build_object('text','Prepare your transcript.','url',:'link','source','Official page · line 6'),
      jsonb_build_object('text','Submit through the admissions portal.','url',:'link','source','Official page · line 7')))) as doc \gset
select t.ok(public.ingest_scholarship(:'src',:'doc'::jsonb-'guide')='denied',
  'IG00b a scheduled scan cannot bypass the guide requirement');
insert into public.source(name,url,kind,is_primary,permission_status,permission_basis,permission_note)
  values('Lead fixture','https://directory.example.org/study','aggregator',false,'allowed','written_permission',
    'Synthetic one-page test') returning id as lead \gset
select t.ok(not exists(select from public.telegram_intake_sources() where id=:'lead'),'IG01 a manual source stays manual');
select app.enable_intake_lead(:'lead');
select t.ok(exists(select from public.telegram_intake_sources() where id=:'lead' and lead)
  and not exists(select from public.scholarship_sources() where id=:'lead'),'IG02 secondary page cannot provide facts');
update public.source set active=false where id=:'lead';
select t.ok(not exists(select from public.telegram_intake_sources() where id=:'lead'),'IG03 lead permission revocation');
select t.ok(app.intake_issue(bad) is not null and not app.scholarship_ready(bad,'Example University'),
  'IG04 reject malformed intake '||name)
from (values
  ('missing direct destination',:'doc'::jsonb-'apply_url'),
  ('unverified portal',jsonb_set(:'doc','{apply_url}','"https://elsewhere.example.org/form"')),
  ('uninvolved source',jsonb_set(:'doc','{guide,steps,0,url}','"https://directory.example.org/study"')),
  ('wrong line',jsonb_set(:'doc','{guide,steps,0,source}','"Official page · line 45"')),
  ('missing funding evidence',:'doc'::jsonb#-'{lines,funding}'),
  ('duplicated step',jsonb_set(:'doc','{guide,steps,0}',:'doc'::jsonb#>'{guide,steps,1}')),
  ('unsubstantiated timestamp',jsonb_set(:'doc','{deadline_at}',to_jsonb((current_date+45)::text||'T01:30:00.000Z')))
) invalid(name,bad);
select jsonb_set(:'doc','{quotes,deadline}',to_jsonb('Student deadline: '||(current_date+45)::text||'T23:30Z'))
  || jsonb_build_object('deadline_at',(current_date+45)::text||'T23:30:00.000Z',
    'profile',jsonb_build_object('deadlineWAT',(current_date+46)::text||' 00:30 WAT')) as timed \gset
select t.ok(app.scholarship_ready(:'timed','Example University') and
  not app.scholarship_ready(jsonb_set(:'timed','{profile,deadlineWAT}','"Wrong day"'),'Example University')
  and not app.scholarship_ready(:'timed'::jsonb-'deadline_at','Example University'),
  'IG05 strict ISO instant, date roll and missing clock');
set local role service_role;
select revision as rev from public.telegram_intake_sources() where id=:'src' \gset
select t.ok(public.telegram_intake_status(:'nonce') is null and
   public.queue_telegram_intake(:'nonce',1,:sent,array[:'link']) is null,'TI02 wrong chat sees and queues nothing');
select t.ok(public.queue_telegram_intake(:'chat',1,:sent,array[:'link',:'link','https://unregistered.example.org/x'])->>'queued'='1',
  'TI03 only one permitted, distinct link queued');
select t.ok(public.queue_telegram_intake(:'chat',1,:sent,array[:'link'])->>'status'='retry_ack',
  'TI03b failed delivery may retry only the acknowledgement');
select t.ok(public.acknowledge_telegram_intake(:'chat',1),'TI03c persist acknowledgement');
select t.ok(public.queue_telegram_intake(:'chat',1,:sent,array[:'link'])->>'status'='replay' and
  public.queue_telegram_intake(:'chat',2,:sent-90000,array[:'link'])->>'status'='invalid','TI04 no replay or stale updates');
select t.ok(public.telegram_intake_status(:'chat')->1->>'state'='duplicate'
  and public.telegram_intake_status(:'chat')->2->>'state'='held','TI05 duplicate and permission holds');
reset role;
select t.ok(app.telegram_intake_due() and not exists(select from app.telegram_intake where link like '%unregistered%'),
 'TI06 never persist an unknown URL');
select t.ok(app.enqueue_telegram_intake() is not null,'TI06b due work wakes the isolated intake worker');
select t.ok(exists(select from app.dispatch_ticket where digest like 'intake:%' and expires_at>now()),
  'TI06c work ticket scoped to intake');
select id as task from app.telegram_intake where position=1 \gset
set local role service_role;
select public.take_telegram_intake(:'chat',:'nonce',:'task') as claim \gset
select t.ok(:'claim'::jsonb->>'kind'='inspect' and public.take_telegram_intake(:'chat',:'nonce',:'task') is null and
  not public.finish_telegram_intake(:'chat',:'task',gen_random_uuid(),true,'wrong'),'TI07 lease protects work');
select t.ok(public.finish_telegram_intake(:'chat',:'task',(:'claim'::jsonb->>'lease')::uuid,false,null)
  and public.take_telegram_intake(:'chat',:'nonce',:'task') is null,'TI08 transient failure backs off');
reset role;
update app.telegram_intake set next_at=now() where id=:'task';
set local role service_role;
savepoint before_permission_tests;
select public.take_telegram_intake(:'chat',:'nonce',:'task') as claim \gset
select t.ok(public.stage_telegram_intake(:'chat',:'task',(:'claim'::jsonb->>'lease')::uuid,:'src',:'rev',
  :'doc'::jsonb||'{"original_url":"https://other.example.org/source"}')='permission',
  'TI08b a different original link cannot be substituted');
rollback to before_permission_tests;
select public.take_telegram_intake(:'chat',:'nonce',:'task') as claim \gset
reset role;
update public.source set active=false where id=:'src';
set local role service_role;
select t.ok(public.stage_telegram_intake(:'chat',:'task',(:'claim'::jsonb->>'lease')::uuid,:'src',:'rev',:'doc')='permission',
  'TI08c a revoked source cannot be used after fetching');
rollback to before_permission_tests;
select public.take_telegram_intake(:'chat',:'nonce',:'task') as claim \gset
select t.ok(public.stage_telegram_intake(:'chat',:'task',(:'claim'::jsonb->>'lease')::uuid,:'src',:'rev',:'doc'::jsonb-'guide')='guide',
  'TI08d a candidate without confirmed application steps cannot be approved');
rollback to before_permission_tests;
select public.take_telegram_intake(:'chat',:'nonce',:'task') as claim \gset
select t.ok(public.stage_telegram_intake(:'chat',:'task',(:'claim'::jsonb->>'lease')::uuid,:'src',:'rev',:'doc')='pending',
  'TI09 approved source with supported guide produces a pending card');
select public.take_telegram_intake(:'chat',:'nonce',:'task') as card \gset
savepoint pending_card;
reset role;
update app.telegram_intake set task='review' where id=:'task';
select t.ok(public.finish_telegram_intake(:'chat',:'task',(:'card'::jsonb->>'lease')::uuid,true,null),
  'TI09a partial card receipt acknowledged');
select t.ok(not exists(select from app.telegram_intake where approval_card_at is not null),
  'TI09b a partial draft does not count as an approval card');
rollback to pending_card;
select t.ok(public.finish_telegram_intake(:'chat',:'task',(:'card'::jsonb->>'lease')::uuid,false,null),
  'TI09c failed ready card delivery acknowledged');
reset role;
select t.ok(not exists(select from app.telegram_intake where approval_card_at is not null),
  'TI09d delivery failure does not record a successful time');
rollback to pending_card;
reset role;
update app.telegram_intake set sent_at=statement_timestamp()-interval '20 seconds' where chat_hash=:'chat' and update_id=1;
set local role service_role;
select t.ok(:'card'::jsonb->>'kind'='card' and :'card'::jsonb#>'{payload,candidate,guide}'=:'doc'::jsonb->'guide'
   and public.finish_telegram_intake(:'chat',:'task',(:'card'::jsonb->>'lease')::uuid,true,null),
   'TI10 preserve guide and acknowledge delivery');
select t.ok(not public.finish_telegram_intake(:'chat',:'task',(:'card'::jsonb->>'lease')::uuid,true,null),
  'TI10a duplicate delivery cannot reset the clock');
reset role;
select approval_card_at as first_card from app.telegram_intake where id=:'task' \gset
select t.ok((select sum(measured)=1 and sum(under_120s)=1 and max(worst_seconds)>=20
  and sum(pasted_links)=3 and sum(duplicates)=1 and sum(held)=1 from app.telegram_card_latency),
  'TI10b first pending receipt measured from the original paste, distinct from holds and duplicates');
savepoint skew;
update app.telegram_intake set sent_at=approval_card_at-interval '120 seconds' where id=:'task';
select t.ok((select sum(measured)=1 and sum(under_120s)=0 and max(worst_seconds)=120 from app.telegram_card_latency),
  'TI10c two minutes exactly misses the strict target');
update app.telegram_intake set sent_at=approval_card_at+interval '5 seconds' where id=:'task';
select t.ok((select sum(measured)=0 and sum(clock_skew)=1 and max(worst_seconds) is null from app.telegram_card_latency),
  'TI10d negative time is invalid rather than a fast success');
rollback to skew;
set local role service_role;
select public.decide_scholarship((:'card'::jsonb#>>'{payload,id}')::uuid,:'nonce',:'chat','approve',null) as decision \gset
select t.ok(:'decision'::jsonb->>'status'='published' and public.telegram_intake_status(:'chat')->0->>'state'='building'
  and not (public.telegram_intake_status(:'chat')->0 ? 'path'),'TI11 approval is not live');
reset role;
select build_id as build from app.telegram_intake where id=:'task' \gset
select t.ok(public.claim_telegram_build() is null,'TI11a no claim before scoped build request');
savepoint before_build;
update public.outbox set status='sending' where id=:build;
select app.accelerate_telegram_release();
select t.ok(not exists(select from intake_calls where url like '%release=build'),'TI11b no second build after handoff');
rollback to before_build;
select app.accelerate_telegram_release();
select app.accelerate_telegram_release();
select t.ok((select count(*) from intake_calls where url like '%release=build')=1 and
  exists(select from app.dispatch_ticket where digest like 'intake-build:%'),'TI11c coalesced scoped build request');
set local role service_role;
select t.ok(public.claim_telegram_build()=:build,'TI11d claim the exact pending build');
select t.ok(public.claim_telegram_build() is null,'TI11e no double claim');
select t.ok(public.outbox_complete(:build,true,null)='sent','TI11f normal completion receipt');
reset role;
update app.telegram_intake set next_probe_at=now() where id=:'task';
select app.accelerate_telegram_release();
select app.accelerate_telegram_release();
select t.ok((select count(*) from intake_calls where url='verify')=1,'TI11g coalesce checks before verifying');
savepoint before_expiry;
update public.publication_version set approved_at=now()-interval '181 seconds' where id=(:'decision'::jsonb->>'version_id')::bigint;
update app.telegram_intake set next_probe_at=now() where id=:'task';
select app.accelerate_telegram_release();
select t.ok((select count(*) from intake_calls where url='verify')=1,'TI11h stop the fast schedule after three minutes');
rollback to before_expiry;
select t.ok(public.mark_version_live((:'decision'::jsonb->>'version_id')::bigint,'wrong')='mismatch','TI12 mismatch detected');
select t.ok(public.telegram_intake_status(:'chat')->0->>'state'='mismatch' and not (public.telegram_intake_status(:'chat')->0 ? 'path'),
  'TI13 mismatch never gets a URL');
select t.ok(public.mark_version_live(id,snapshot_hash)='live','TI14 record simulated matching observation')
  from public.publication_version where id=(:'decision'::jsonb->>'version_id')::bigint;
select public.take_telegram_intake(:'chat',:'nonce',:'task') as notice \gset
select t.ok(:'notice'::jsonb#>>'{payload,state}'='live' and :'notice'::jsonb#>>'{payload,path}'=:'decision'::jsonb->>'path',
  'TI15 only verified matching version gets its exact path');
select t.ok(public.finish_telegram_intake(:'chat',:'task',(:'notice'::jsonb->>'lease')::uuid,true,null)
  and public.take_telegram_intake(:'chat',:'nonce',:'task') is null,'TI16 no redundant live alert');
select t.ok((select approval_card_at=:'first_card'::timestamptz from app.telegram_intake where id=:'task'),
  'TI16a live URL receipt leaves the original card time intact');
select public.publish_cycle((:'decision'::jsonb->>'cycle_id')::uuid)
  from (select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1"}',true)) actor;
select t.ok(public.telegram_intake_status(:'chat')->0->>'state'='unavailable'
  and not (public.telegram_intake_status(:'chat')->0 ? 'path'),'TI17 superseded publication loses URL');
rollback;
