-- Local cron/net doubles only. Replace the owner clock inside this transaction.
begin;
reset role;
-- Model distinct pg_net IDs, including requests whose tickets never get consumed.
create temporary sequence research_request_id;
create or replace function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int)
  returns bigint language sql as $$ select nextval('pg_temp.research_request_id') $$;
select set_config('request.jwt.claims','',true);
\ir ../staging-dispatch.sql
\ir ../staging-research.sql
\ir ../staging-research.sql
select t.ok((select count(*)=1 from cron.jobs where name='research-prune')
  and not exists(select from cron.jobs where command like '%enqueue_research_tick%'),'R01 no fallback opt-in on install');
select t.ok(not has_function_privilege('service_role','app.submit_chatgpt_research(date,jsonb)','execute')
  and not has_function_privilege('authenticated','app.submit_chatgpt_research(date,jsonb)','execute')
  and not has_function_privilege('anon','public.staging_research_leads()','execute')
  and not has_function_privilege('authenticated','public.reserve_research(uuid,text,int,int)','execute')
  and not has_function_privilege('authenticated','public.take_research_run()','execute')
  and not has_function_privilege('authenticated','public.finish_research_run(uuid,text,jsonb)','execute')
  and not has_table_privilege('service_role','app.research_run','select')
  and not has_table_privilege('authenticated','app.research_lead','select'),'R02 private tables and scoped RPCs');
create or replace function app.research_now() returns timestamp language sql stable as $$
  select current_setting('test.research_time')::timestamp
$$;
set local test.research_time='2030-03-01 05:49:59';
select t.ok(not app.submit_chatgpt_research('2030-03-01','[]') and app.enqueue_research_tick() is null,'R03 too early');
set local test.research_time='2030-03-01 05:50';
select t.ok(not app.submit_chatgpt_research('2030-02-28','[]'),'R04 wrong day');
do $$
declare good jsonb:='{"title":"Test","url":"https://learn.example.org/award","evidence":"Tuition covered"}'; batch jsonb;
begin
  for batch in
    select jsonb_build_array(good,good||jsonb_build_object('url',u)) from unnest(array[
      'http://example.org','https://localhost','https://x.localhost','https://127.0.0.1','https://[::1]',
      'https://example.org@elsewhere.org','https://event.devpost.com','https://devpost.com','https://x.org/%0a']) u
    union all select jsonb_build_array(good,good||patch) from unnest(array[
      '{"title":1}'::jsonb,'{"evidence":null}','{"title":" "}','{"other":"extra"}',
      jsonb_build_object('title',repeat('a',201)),jsonb_build_object('evidence',repeat('a',601)),
      jsonb_build_object('evidence',E'hidden\nline')]) patch
    union all select jsonb_agg(good) from generate_series(1,11)
    union all select '{}'::jsonb
  loop
    begin
      perform app.submit_chatgpt_research('2030-03-01',batch);
      raise exception 'Invalid batch accepted';
    exception when invalid_parameter_value then null; end;
  end loop;
  perform t.ok(not exists(select from app.research_run) and not exists(select from app.research_lead),
    'R05 invalid batches roll back the whole receipt');
  perform t.ok(app.submit_chatgpt_research('2030-03-01',jsonb_build_array(good,good)),'R06 owner submission');
end $$;
select t.ok(not app.submit_chatgpt_research('2030-03-01','[]') and (app.research_status()->>'pending')::int=1,
  'R07 one receipt and one row per URL');
select t.as_user('authenticated','00000000-0000-0000-0000-0000000000b1');
select t.expect_publish_error('select * from public.staging_research_leads()','GB020','R08 member cannot list','42501');
select t.expect_publish_error('select public.staging_research_status()','GB020','R08a member cannot read status','42501');
select t.expect_publish_error('select public.dismiss_research_lead(1)','GB020','R09 member cannot dismiss','42501');
reset role;
select t.as_user('authenticated','00000000-0000-0000-0000-0000000000e1');
select t.ok(public.staging_research_status()='{"day":"2030-03-01","provider":"chatgpt","attempts":0,"held":false}'::jsonb,
  'R09a staff see completion but no budget details');
select id from public.staging_research_leads() where provider='chatgpt' and title='Test' \gset
select t.ok(public.dismiss_research_lead(:id),'R10 staff review');
select t.ok(not exists(select from public.staging_research_leads()),'R11 dismissal hides the lead');
reset role;
set local test.research_time='2030-03-01 06:30';
select t.ok(app.enqueue_research_tick() is null,'R12 handoff suppresses fallback');
set local test.research_time='2030-03-02 06:29:59';
select t.ok(app.submit_chatgpt_research('2030-03-02','[]'),'R13 no results is success');
set local test.research_time='2030-03-02 06:30';
select t.ok(app.enqueue_research_tick() is null,'R14 empty completion suppresses fallback');
set local test.research_time='2030-03-03 06:30';
select t.ok(not app.submit_chatgpt_research('2030-03-03','[]') and public.take_research_run() is null,'R15 cutoff and opt-in');
select t.ok(app.enqueue_research_tick() is not null,'R16 missing handoff dispatches once');
select digest as ticket from app.dispatch_ticket where digest like 'research:%' \gset
set local role service_role;
select t.ok(public.consume_dispatch_ticket(:'ticket'),'R17 scoped worker ticket');
select t.ok(not public.consume_dispatch_ticket(:'ticket'),'R18 one use only');
select public.take_research_run() as lease \gset
select t.ok(public.take_research_run() is null and not public.finish_research_run(gen_random_uuid(),'search','[]')
  and not public.finish_research_run(:'lease','chatgpt','[]'),'R19 exclusive lease and receipt scope');
select t.ok(not public.reserve_research(gen_random_uuid(),'gemini',1,0)
  and not public.reserve_research(:'lease','deepseek',1,10000)
  and not public.reserve_research(:'lease','deepseek',3200,0)
  and not public.reserve_research(:'lease','deepseek',3200,2000001)
  and not public.reserve_research(:'lease','deepseek',3200,null),'R20 no unbudgeted paid calls');
select t.ok(public.reserve_research(:'lease','deepseek',3200,3200),'R21 exact budget accepted');
select t.ok(not public.reserve_research(:'lease','deepseek',3200,3200),'R22 budget exhausted');
select t.ok((select count(*)=3 from generate_series(1,5) where public.reserve_research(:'lease',provider,units,0)),
  'R23 free daily limit '||provider) from (values('tavily',1),('firecrawl',2),('gemini',1)) v(provider,units);
select t.ok(not public.finish_research_run(:'lease','search','[{"title":"No model","url":"https://edu.example.org/","evidence":"Unknown"}]'),
  'R23b a zero-result search cannot supply leads');
select t.ok(public.finish_research_run(:'lease','search','[]'),'R24 empty search acknowledged');
select t.ok(not public.reserve_research(:'lease','gemini',1,0)
  and not public.finish_research_run(:'lease',null,null),'R25 lease consumed');
reset role;
set local test.research_time='2030-03-04 06:30';
select app.enqueue_research_tick();
select public.consume_dispatch_ticket(digest) from app.dispatch_ticket where digest like 'research:%';
select public.take_research_run() as expired \gset
select t.ok(not public.reserve_research(:'expired','deepseek',3200,3200),'R26 monthly budget survives day change');
set local test.research_time='2030-03-04 06:35';
select t.ok(not public.finish_research_run(:'expired','gemini','[]'),'R27 old worker rejected');
select app.enqueue_research_tick();
select public.consume_dispatch_ticket(digest) from app.dispatch_ticket where digest like 'research:%';
select t.ok(public.finish_research_run(public.take_research_run(),null,null),'R28 failed attempt acknowledged');
select t.ok(app.enqueue_research_tick() is null,'R29 no rapid retry');
create table app.scholarship_job(job_key text primary key,kind text,summary text);
set local test.research_time='2030-03-04 06:40';
select app.enqueue_research_tick();
-- No HTTP response at all on attempt three. Subsequent ticks settle the failure once.
set local test.research_time='2030-03-04 06:45';
select app.enqueue_research_tick();
select t.ok(app.enqueue_research_tick() is null and (app.research_status()->>'held')::boolean
  and (select count(*)=1 from app.scholarship_job where kind='alert'),'R30 exhausted dispatches held and alerted once');
-- Lost cron slots can push the last HTTP attempt to the very end of the window.
set local test.research_time='2030-03-05 06:45';
select app.enqueue_research_tick();
set local test.research_time='2030-03-05 06:50';
select app.enqueue_research_tick();
set local test.research_time='2030-03-05 06:55';
select t.ok(app.enqueue_research_tick() is not null,'R30a last slot dispatches');
set local test.research_time='2030-03-05 07:00';
select t.ok(app.enqueue_research_tick() is null,'R30b close without dispatch');
select app.enqueue_research_tick();
select t.ok((app.research_status()->>'held')::boolean and (select count(*)=2 from app.scholarship_job),
  'R30c lost final request settled exactly once');
set local test.research_time='2030-03-06 07:05';
select app.enqueue_research_tick();
select t.ok((app.research_status()->>'held')::boolean and (app.research_status()->>'attempts')::int=0
  and (select count(*)=3 from app.scholarship_job),'R30d entirely missed window held with no invented attempts');
set local test.research_time='2030-03-07 06:59';
select app.enqueue_research_tick();
select public.take_research_run() as late_lease \gset
set local test.research_time='2030-03-07 07:00';
select app.enqueue_research_tick();
select t.ok(public.finish_research_run(:'late_lease','gemini','[]'),'R30e last live lease can finish');
set local test.research_time='2030-03-07 07:05';
select app.enqueue_research_tick();
select t.ok((app.research_status()->>'provider')='gemini' and not (app.research_status()->>'held')::boolean
  and (select count(*)=3 from app.scholarship_job),'R30f successful day remains complete');
set local test.research_time='2030-03-31 00:15';
select app.prune_research();
select t.ok(not exists(select from app.research_lead) and (app.research_status()->>'monthly_micros')::int=3200,
  'R31 prune after 30 days preserves monthly accounting');
rollback;
