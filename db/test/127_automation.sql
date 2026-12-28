-- Network and cron are local test doubles. Roll back all staging-only objects.
begin;
reset role;
select set_config('request.jwt.claims','',true);
create table cron.job(jobid bigint primary key,jobname text,active boolean);
alter table cron.job_run_details add column jobid bigint, add column status text;
create table app.operation_incident(id bigint primary key,title text,resolved_at timestamptz);
\ir ../staging-dispatch.sql
\ir ../staging-automation.sql
\ir ../staging-automation.sql
select t.ok((select count(*)=1 from cron.jobs where name='scholarship-automation')
  and not has_function_privilege('authenticated','public.take_scholarship_job(text,text)','execute')
  and not has_function_privilege('anon','public.reserve_scholarship_ai()','execute')
  and not has_table_privilege('service_role','app.scholarship_job','select'),'AJ01 scoped grants and single schedule');
select app.bind_scholarship_admin(repeat('a',64),'00000000-0000-0000-0000-0000000000a1');
do $$ begin
  begin
    perform public.take_scholarship_job(repeat('b',64),repeat('1',64));
    raise exception 'Wrong administrator accepted';
  exception when insufficient_privilege then if sqlerrm<>'Unpaired administrator' then raise; end if; end;
end $$;
select t.ok(not app.scholarship_healthy(),'AJ02 missing schedule fails health');
insert into cron.job values (312,'scholarship-automation',true);
insert into cron.job_run_details(jobid,end_time,status) values(312,now(),'succeeded');
select t.ok(app.scholarship_healthy(),'AJ03 healthy cron');
insert into app.operation_incident values(1,'Release failed',null);
select app.enqueue_scholarship_tick();
select digest as ticket from app.dispatch_ticket where digest like 'scholarship:%' \gset
select t.ok(public.consume_dispatch_ticket(:'ticket'),'AJ04 valid scoped ticket');
select t.ok(not public.consume_dispatch_ticket(:'ticket'),'AJ05 ticket cannot be replayed');
select app.plan_scholarship_jobs();
select t.ok((select count(*)=1 from app.scholarship_job where job_key='ops:1'),'AJ06 incident deduplicated');
select public.take_scholarship_job(repeat('a',64),repeat('1',64)) as task \gset
select t.ok(:'task'::jsonb->>'kind'='alert' and :'task'::jsonb->>'payload'='Release failed','AJ07 alert before discovery');
select t.ok(public.take_scholarship_job(repeat('a',64),repeat('2',64)) is null,'AJ08 active lease not claimed twice');
select t.ok(not public.finish_scholarship_job((:'task'::jsonb->>'id')::bigint,gen_random_uuid(),true),'AJ09 forged lease rejected');
select t.ok(public.finish_scholarship_job((:'task'::jsonb->>'id')::bigint,(:'task'::jsonb->>'lease')::uuid,false)
  ,'AJ10 failed work acknowledged');
select t.ok((select next_at=now()+interval '5 minutes' from app.scholarship_job where job_key='ops:1'),'AJ11 retry delayed');
do $$ declare j jsonb; a int;
begin
 for a in 2..4 loop
   update app.scholarship_job set next_at=now() where job_key='ops:1';
   j:=public.take_scholarship_job(repeat('a',64),repeat('1',64));
   perform t.ok(public.finish_scholarship_job((j->>'id')::bigint,(j->>'lease')::uuid,false),'AJ12 worker receipt');
   if a<4 then perform t.ok((select next_at=now()+make_interval(mins=>5*(1<<(a-1))) from app.scholarship_job where job_key='ops:1'),'AJ13 backoff'); end if;
 end loop;
end $$;
select t.ok((select failed and attempts=4 from app.scholarship_job where job_key='ops:1') and not app.scholarship_healthy(),
  'AJ14 failed Telegram delivery reaches watchdog without recursive alerts');
insert into app.scholarship_job(job_key,kind,attempts,next_at) values('scan:expired','scan',4,now()-interval '1 hour');
select app.plan_scholarship_jobs();
select app.plan_scholarship_jobs();
select t.ok((select count(*)=1 from app.scholarship_job where job_key like 'failure:%'),'AJ15 lost worker produces exactly one alert');
select t.ok((select count(*)=6 from generate_series(1,10) i where public.reserve_scholarship_ai()),'AJ16 daily model allowance');
insert into app.ai_allowance values(current_date-9,6);
update app.scholarship_job set finished_at=now()-interval '15 days' where job_key='scan:expired';
select app.plan_scholarship_jobs();
select t.ok(not exists(select from app.ai_allowance where day<current_date-7) and
  not exists(select from app.scholarship_job where job_key='scan:expired'),'AJ17 bounded history');
delete from public.outbox where channel='build';
select app.enqueue_build('first approval');
select app.enqueue_build('second approval');
select t.ok((select count(*)=1 from public.outbox where channel='build'),'AJ18 unclaimed changes coalesce');
select id from public.outbox_claim('build',10,0,1) \gset build_
select app.enqueue_build('later approval');
select t.ok((select count(*)=1 from public.outbox where channel='build' and status='pending' and
  payload->>'reason'='later approval') and (select status='sending' from public.outbox where id=:build_id),
  'AJ19 an approval after the previous handoff cannot be lost');
savepoint review_reminder;
select t.ok((select count(*)=1 from cron.jobs where name='staging-review-reminder'
  and schedule='10 6 * * *' and command like '%app.queue_review_reminder()%')
  and not exists(select from unnest(array['anon','authenticated','service_role']) r
    where has_function_privilege(r,'app.queue_review_reminder()','execute')),'AJ20 one daily owner-only reminder');
-- Isolate the approved catalogue projection from unrelated lifecycle fixtures.
alter view public.v_public_cycle rename to v_public_cycle_before_reminder_test;
create table public.v_public_cycle(cycle_id uuid default gen_random_uuid(),status text,doc jsonb);
select app.queue_review_reminder();
select t.ok(not exists(select from app.scholarship_job where job_key like 'review-reminder:%'),
  'AJ21 empty queue without optional research installation stays quiet');
insert into public.v_public_cycle(status,doc)
  select status,jsonb_build_object('open_when_checked',weekly,'last_checked_at',now()-age)
  from (values ('published',true,interval '120 hours'),('published',true,interval '167 hours'),
    ('published',true,interval '168 hours'),('published',true,interval '119 hours'),
    ('published',false,interval '121 hours'),('closed',true,interval '121 hours')) f(status,weekly,age);
\ir ../staging-research.sql
insert into app.research_run(day) values((now() at time zone 'Africa/Lagos')::date);
insert into app.research_lead(day,url,title,evidence,created_at,dismissed)
  select (now() at time zone 'Africa/Lagos')::date,'https://learn.example.org/'||i,'Lead','Evidence',
    now()-make_interval(hours=>hours_old),dismissed
  from (values (1,1,false),(2,2,false),(3,23,false),(4,25,false),(5,1,true)) f(i,hours_old,dismissed);
update cron.job set active=false where jobname='scholarship-automation';
select app.queue_review_reminder();
select t.ok(not exists(select from app.scholarship_job where job_key like 'review-reminder:%'),
  'AJ22 paused scholarship automation suppresses reminders');
update cron.job set active=true where jobname='scholarship-automation';
select app.queue_review_reminder();
select app.queue_review_reminder();
select t.ok((select count(*)=1 and bool_and(kind='alert' and summary like '3 new research leads%/admin?queue=research%2 registrations need%'
    and summary not like '%Evidence%')
  from app.scholarship_job where job_key='review-reminder:'||(now() at time zone 'Africa/Lagos')::date),
  'AJ23 one alert for two due registrations and three recent pending leads');
rollback to review_reminder;
rollback;
