-- Local stubs only. Roll back all changes including simulated network and run history.
begin;
create table cron.job(jobid bigint, jobname text, active boolean);
alter table cron.job_run_details add column jobid bigint, add column status text;
create table net._http_response(id bigint, status_code int, timed_out boolean, error_msg text, content text);
create temporary sequence mock_req;
create function net.http_get(url text, timeout_milliseconds int) returns bigint
language plpgsql as $$
begin
  if url <> 'https://grantbase-staging.pages.dev/catalogue-meta.json' or timeout_milliseconds <> 10000
    then raise exception 'unexpected probe'; end if;
  return nextval('pg_temp.mock_req');
end $$;
\ir ../staging-dispatch.sql
\ir ../staging-hack-club.sql
\ir ../staging-health.sql
\ir ../staging-health.sql
select t.ok((select count(*)=1 from cron.jobs where name='staging-health' and schedule='2-57/5 * * * *')
  and (app.staging_health()->>'catalogue')='not_started','HM01 idempotent setup has no network side effects');
select t.ok(not has_function_privilege('anon','app.staging_health()','execute')
  and not has_function_privilege('authenticated','app.staging_health()','execute')
  and not has_function_privilege('service_role','app.probe_staging()','execute')
  and not has_table_privilege('service_role','app.staging_probe','select'),'HM02 no browser or direct service access');
select app.probe_staging();
select app.probe_staging();
set local role service_role;
select t.ok(app.staging_health() @> '{"catalogue":"pending","source_late":true,"dispatch_cron_late":true}', 'HM03 initial wait and missing jobs');
reset role;
select t.ok((select request_id=1 from app.staging_probe),'HM04 repeated check queues once');
update app.staging_probe set queued_at=now()-interval '2 minutes';
select t.ok(app.staging_health()->>'catalogue'='missing','HM05 lost response');
insert into net._http_response values(1,null,true,'PRIVATE detail',null);
select t.ok(app.staging_health()->>'catalogue'='unavailable' and app.staging_health()::text not like '%PRIVATE%','HM06 timeout without leaking error');
update net._http_response set status_code=503, timed_out=false, error_msg=null, content='PRIVATE proxy';
select t.ok(app.staging_health()->>'catalogue'='unavailable','HM07 provider error');
update net._http_response set status_code=200, content='<html>PRIVATE proxy error</html>';
select t.ok(app.staging_health()->>'catalogue'='invalid_metadata','HM08 invalid JSON');
update net._http_response set content='{"count":1,"built_at":"2026-13-01T00:00:00.000Z"}';
select t.ok(app.staging_health()->>'catalogue'='invalid_metadata','HM09 invalid date');
update net._http_response set content='{"count":0,"built_at":"2026-01-01T00:00:00.000Z"}';
select t.ok(app.staging_health()->>'catalogue'='empty','HM10 empty build');
update net._http_response set content='{"count":999999,"built_at":"2026-01-01T00:00:00.000Z"}';
select t.ok(app.staging_health()->>'catalogue'='count_mismatch','HM11 unexpected catalogue size');
-- Simulate an early probe just before the scheduled slot. Its stale answer
-- must not win over the next deployment, even within the same quarter hour.
update app.staging_probe set queued_at=date_trunc('hour',now()) +
  (floor((extract(minute from now())-2)/5)*5+2)*interval '1 minute' - interval '1 second';
select app.probe_staging();
select app.probe_staging();
select t.ok((select request_id=2 from app.staging_probe) and app.staging_health()->>'catalogue'='pending',
  'HM11a fresh slot supersedes stale count exactly once');
update app.staging_probe set queued_at=now()-interval '2 minutes';
select t.ok(app.staging_health()->>'catalogue'='missing','HM11b missing answer fails before operations run');
insert into net._http_response values(2,200,false,null,jsonb_build_object('count',(select count(*) from public.v_public_cycle),
  'built_at', to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))::text);
insert into cron.job values(1,'dispatch',true);
insert into cron.job_run_details values(now(),1,'succeeded');
insert into app.hack_club_snapshot(leads) values ('[]');
select t.ok(app.staging_health() @> '{"catalogue":"ok","source_late":false,"dispatch_cron_late":false}', 'HM12 normal run');
update app.hack_club_snapshot set checked_at=now()-interval '27 hours';
update cron.job_run_details set end_time=now()-interval '13 minutes';
update app.staging_probe set queued_at=now()-interval '21 minutes';
select t.ok(app.staging_health() @> '{"catalogue":"probe_late","source_late":true,"dispatch_cron_late":true}', 'HM13 stale checks');
select app.probe_staging();
select t.ok((select count(*)=1 and max(request_id)=3 from app.staging_probe),'HM14 bounded storage');
select (app.staging_health()->>'urgent_overdue')::int as old_count \gset
insert into public.outbox(channel,priority,template,dedupe_key,created_at) values
 ('build','P1','site_build','hm-1', now()-interval '35 minutes'), ('build','P1','site_build','hm-2', now());
select t.ok((app.staging_health()->>'urgent_overdue')::int=:old_count+1,'HM15 only late work counts');
rollback;
