-- Staging only. Apply after staging-dispatch.sql and staging-hack-club.sql.
-- Optional immediate check: select app.probe_staging(); then, after commit,
-- select app.staging_health(); No application data, tokens or raw responses are copied.
do $$ begin
  if to_regprocedure('app.enqueue_staging_dispatch()') is null
    or to_regclass('app.hack_club_snapshot') is null then
    raise exception 'Requires staging dispatch and Hack Club review';
  end if;
end $$;

create table if not exists app.staging_probe (
  singleton boolean primary key default true check (singleton),
  queued_at timestamptz not null,
  request_id bigint
);
alter table app.staging_probe enable row level security;
revoke all on app.staging_probe from public, anon, authenticated, service_role;

create or replace function app.probe_staging() returns void
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  -- Align deduplication with the scheduled minute. A check at expiry (:00)
  -- must not suppress the post-dispatch sample at :02.
  insert into app.staging_probe(queued_at) values (now())
  on conflict (singleton) do update set queued_at = excluded.queued_at
    where staging_probe.queued_at < date_bin(interval '5 minutes',now(),timestamptz 'epoch' + interval '2 minutes');
  if found then
    update app.staging_probe set request_id = net.http_get(
      url := 'https://grantbase-staging.pages.dev/catalogue-meta.json',
      timeout_milliseconds := 10000) where singleton;
  end if;
end $$;
revoke all on function app.probe_staging() from public, anon, authenticated, service_role;

create or replace function app.staging_health() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  probe record; state text; metadata jsonb; served int; built timestamptz;
  expected bigint := (select count(*) from public.v_public_cycle);
begin
  select p.queued_at, r.id, r.status_code, r.timed_out, r.error_msg is not null as failed,
    case when octet_length(r.content) <= 4096 then r.content end as body into probe
    from app.staging_probe p left join net._http_response r on r.id = p.request_id;
  if not found then state := 'not_started';
  elsif probe.queued_at < now()-interval '20 minutes' then state := 'probe_late';
  elsif probe.id is null then
    state := case when probe.queued_at < now()-interval '1 minute' then 'missing' else 'pending' end;
  elsif probe.timed_out or probe.failed or probe.status_code is distinct from 200 then state := 'unavailable';
  else
    state := 'invalid_metadata';
    begin
      metadata := probe.body::jsonb;
      if jsonb_typeof(metadata->'count') = 'number' and metadata->>'count' ~ '^[0-9]{1,9}$'
        and metadata->>'built_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$' then
        built := (metadata->>'built_at')::timestamptz;
        served := (metadata->>'count')::int;
        state := case when served = 0 then 'empty' when served <> expected then 'count_mismatch'
                      when built > now()+interval '5 minutes' then 'invalid_metadata' else 'ok' end;
      end if;
    exception when data_exception then state := 'invalid_metadata'; end;
  end if;
  return jsonb_build_object(
    'catalogue', state, 'queued_at', probe.queued_at, 'built_at', built,
    'served', served, 'expected', expected,
    -- Cron success means a dispatch was queued, not that a provider sent mail.
    'dispatch_cron_late', not exists (
      select from cron.job j join cron.job_run_details r using(jobid)
       where j.jobname='dispatch' and j.active and r.status='succeeded' and r.end_time>now()-interval '12 minutes'),
    'source_late', not exists (select from app.hack_club_snapshot where checked_at>now()-interval '26 hours'),
    'urgent_overdue', (select count(*) from public.outbox where priority in ('P0','P1')
                       and status in ('pending','sending') and created_at < now()-interval '30 minutes'),
    'dead', (select count(*) from public.outbox where status='dead'));
end $$;
revoke all on function app.staging_health() from public, anon, authenticated;
grant execute on function app.staging_health() to service_role;
select cron.schedule('staging-health','2-57/5 * * * *','select app.probe_staging()');
