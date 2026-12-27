-- Staging only, after staging-health, staging-link-checks and staging-snapshots.
create table if not exists app.operation_request (
  request_id bigint primary key, task text not null, queued_at timestamptz not null default now()
);
create table if not exists app.operation_health (
  singleton boolean primary key default true check(singleton), checked_at timestamptz not null, ok boolean not null
);
create table if not exists app.operation_incident (
  id bigint generated always as identity primary key, code text not null, title text not null, detail text not null,
  opened_at timestamptz not null default now(), resolved_at timestamptz
);
create unique index if not exists operation_incident_active on app.operation_incident(code) where resolved_at is null;
alter table app.operation_request enable row level security;
alter table app.operation_health enable row level security;
alter table app.operation_incident enable row level security;
revoke all on app.operation_request, app.operation_health, app.operation_incident from public, anon, authenticated, service_role;

-- Keep pg_net request IDs, never tokens, recipients or provider response bodies.
create or replace function app.track_dispatch() returns trigger
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if new.digest ~ '^[0-9a-f]{64}$' then
    insert into app.operation_request(request_id,task) values(new.request_id,'dispatch');
  end if;
  return new;
end $$;
revoke all on function app.track_dispatch() from public,anon,authenticated,service_role;
create or replace trigger track_dispatch after insert on app.dispatch_ticket for each row execute function app.track_dispatch();

create or replace function app.enqueue_staging_operation(p_task text) returns bigint
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  token text:=replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
  rid bigint;
begin
  if p_task is null or p_task not in ('links','backup') then raise exception 'Invalid operation'; end if;
  select net.http_post(
    url:='https://gucafmihsysrqftdeico.supabase.co/functions/v1/dispatcher?operations='||p_task,
    headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),
    body:='{}'::jsonb, timeout_milliseconds:=55000
  ) into strict rid;
  insert into app.dispatch_ticket values
    ('operations:'||p_task||':'||encode(sha256(convert_to(token,'UTF8')),'hex'),clock_timestamp()+interval '60 seconds',rid);
  insert into app.operation_request(request_id,task) values(rid,p_task);
  return rid;
end $$;
revoke all on function app.enqueue_staging_operation(text) from public, anon, authenticated, service_role;

create or replace function app.refresh_staging_operations() returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare h jsonb:=app.staging_health(); l jsonb:=app.link_check_health(); daily_ok boolean:=false; automation_ok boolean:=true;
  digest_on boolean:=false;
  required_schedules text[]:=array['dispatch','expire-cycles','outbox-recover','plan-reminders','retention',
    'staging-health','hack-club-review','staging-links','staging-backup','daily-review','staging-operations'];
  alerts text[]:='{}'; row_data record;
begin
  perform pg_advisory_xact_lock(128814,2);
  if to_regclass('app.daily_review_summary') is not null then
    execute 'select exists(select from app.daily_review_summary where generated_at between now()-interval ''26 hours'' and now()+interval ''1 minute'')' into daily_ok;
  end if;
  if to_regprocedure('app.scholarship_healthy()') is not null then
    execute 'select app.scholarship_healthy()' into automation_ok;
  end if;
  if to_regprocedure('app.check_staging_release()') is not null then
    required_schedules:=array_append(required_schedules,'staging-release');
  end if;
  if to_regprocedure('app.staging_digest_enabled()') is not null then
    execute 'select app.staging_digest_enabled()' into digest_on;
  end if;
  if digest_on then
    required_schedules:=array_append(required_schedules,'weekly-digest');
    if to_regprocedure('app.build_staging_daily_digest()') is not null then
      required_schedules:=array_append(required_schedules,'staging-daily-digest');
    end if;
  end if;
  for row_data in select * from (values
    ('automation','Scholarship automation needs attention','Check database size, recent cron runs, pending jobs and Telegram configuration.',not automation_ok),
    ('catalogue','Catalogue check failed','Check the Pages deployment and compare the published count with the database.',
      h->>'catalogue' not in ('ok','pending')),
    ('dispatch','Dispatcher is overdue','Check the dispatcher logs and the delivery queue. A scheduled request must finish successfully.',
      (h->>'dispatch_cron_late')::boolean or not exists(select from app.operation_request q join net._http_response r on r.id=q.request_id
      where q.task='dispatch' and q.queued_at>now()-interval '12 minutes' and r.status_code=200 and r.error_msg is null
        and r.timed_out is not true and r.content like '%"buildsEnabled":true%' and r.content not like '%"paused":true%')),
    ('release','Catalogue release unverified','Inspect the Pages build and retry verification before enabling delivery.',
      exists(select from public.pending_versions() p join public.publication_version v on v.id=p.version_id
        where v.build_status='failed' or v.approved_at<now()-interval '30 minutes')),
    ('delivery','Delivery queue needs attention','Inspect overdue reminders and failed outbox entries before retrying.',
      (h->>'dead')::int>0 or (h->>'urgent_overdue')::int>0),
    ('source','Hack Club refresh overdue','Check the source connection and rerun the approved Hack Club import.',
      not exists(select from app.hack_club_snapshot where checked_at between now()-interval '26 hours' and now()+interval '1 minute')),
    ('links','Official link checks overdue','Inspect the link checker and retry the daily scan.',
      exists(select from app.link_targets t left join app.link_check c using(cycle_id,version_id)
        where c.checked_at<now()-interval '26 hours' or (c.checked_at is null and
          exists(select from public.publication_version v where v.id=t.version_id and v.approved_at<now()-interval '26 hours')))
      or ((l->>'eligible')::int>0 and coalesce((l->>'last_checked_at')::timestamptz,'-infinity'::timestamptz)<now()-interval '26 hours'
        and (l->>'skipped')::int<(l->>'eligible')::int)),
    ('daily','Daily review has not refreshed','Run the daily summary and inspect the review schedule.',not daily_ok),
    ('backup','Verified backup overdue','Check private Storage, Vault and the offsite copy. Retry and confirm both readbacks.',
      not exists(select from app.recovery_point where verified_at is not null and offsite_verified_at is not null
        and created_at>now()-interval '26 hours')),
    ('expiry','Deadline checks overdue','Check the expire-cycles job before relying on the catalogue.',
      not exists(select from cron.job j join cron.job_run_details r using(jobid) where j.jobname='expire-cycles'
         and j.active and r.status='succeeded' and r.end_time>now()-interval '35 minutes')),
    ('schedule','A required schedule is disabled','Review the staging schedules for collection, review, backups, release verification, delivery and retention.',
      exists(select from unnest(required_schedules) as x(name)
        where not exists(select from cron.job where jobname=x.name and active)))
  ) v(code,title,detail,failed) where failed loop
    alerts:=array_append(alerts,row_data.code);
    insert into app.operation_incident(code,title,detail) values(row_data.code,row_data.title,row_data.detail)
      on conflict(code) where resolved_at is null do nothing;
  end loop;
  update app.operation_incident set resolved_at=now() where resolved_at is null and not (code=any(alerts));
  insert into app.operation_health(checked_at,ok) values(now(),cardinality(alerts)=0)
    on conflict(singleton) do update set checked_at=excluded.checked_at,ok=excluded.ok;
  delete from app.operation_request where queued_at<now()-interval '2 days';
  delete from app.operation_incident where resolved_at<now()-interval '90 days';
end $$;
revoke all on function app.refresh_staging_operations() from public,anon,authenticated,service_role;

create or replace function public.ops_heartbeat() returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select exists(select from app.operation_health where ok and checked_at between now()-interval '12 minutes' and now()+interval '1 minute')
$$;
revoke all on function public.ops_heartbeat() from public,anon,authenticated;
grant execute on function public.ops_heartbeat() to service_role;

create or replace function app.daily_ops_items() returns jsonb
language sql stable set search_path=pg_catalog,pg_temp as $$
  select app.link_review_items() ||
    coalesce((select jsonb_agg(jsonb_build_object('kind',case when code='backup' then 'backup' else 'service' end,
      'priority','high','queue','daily','title',title,'detail',detail)) from app.operation_incident where resolved_at is null),'[]') ||
    case when exists(select from app.operation_health where checked_at>now()-interval '12 minutes') then '[]'::jsonb
      else '[{"kind":"monitoring","priority":"high","title":"Monitoring overdue","detail":"Check the staging operations schedule in Supabase.","queue":"daily"}]'::jsonb end
$$;
revoke all on function app.daily_ops_items() from public,anon,authenticated,service_role;
-- A second pass only retries incomplete work. No duplicate HTTP checks or verified copies.
select cron.schedule('staging-links','5,25 5 * * *',$job$select app.enqueue_staging_operation('links')$job$);
select cron.schedule('staging-backup','5,25 3 * * *',$job$select app.enqueue_staging_operation('backup')$job$);
-- Allow the probe's one-minute pending window to expire before evaluating it.
select cron.schedule('staging-operations','4-59/5 * * * *','select app.refresh_staging_operations()');
notify pgrst,'reload schema';
