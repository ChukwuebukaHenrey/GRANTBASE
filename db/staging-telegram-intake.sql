-- Staging only. Requires staging-dispatch.sql and migrations 0032/0033.
-- Keep the existing scan and research schedules independent of owner traffic.
create or replace function app.enqueue_telegram_intake() returns bigint
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare token text; rid bigint;
begin
  if not pg_try_advisory_xact_lock(7626,32) or not app.telegram_intake_due() then return null; end if;
  token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  select net.http_post(url:='https://gucafmihsysrqftdeico.supabase.co/functions/v1/automation/intake',
    headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),
    body:='{}'::jsonb,timeout_milliseconds:=55000) into strict rid;
  insert into app.dispatch_ticket values
    ('intake:'||encode(sha256(convert_to(token,'UTF8')),'hex'),clock_timestamp()+interval '60 seconds',rid);
  return rid;
end $$;
revoke all on function app.enqueue_telegram_intake() from public,anon,authenticated,service_role;
select cron.schedule('telegram-intake','15 seconds','select app.enqueue_telegram_intake()');
select cron.schedule('telegram-intake-retention','17 3 * * *',
  $job$
    delete from app.telegram_intake where sent_at<now()-interval '14 days';
    -- These two 15-second jobs generate 11,520 rows per day even when idle.
    -- Keep failures for investigation. Leave all other job history alone.
    delete from cron.job_run_details r using cron.job j
      where j.jobid=r.jobid and j.jobname in ('telegram-intake','telegram-release')
        and j.database=current_database() and j.username=current_user
        and ((r.status='succeeded' and r.end_time<now()-interval '24 hours')
          or (r.status='failed' and r.end_time<now()-interval '7 days'));
  $job$);

-- Bind a fast wake-up to the exact pending build selected by 0030 in the
-- approval transaction. Network failures must never roll back an approval.
alter table app.telegram_intake
  add column if not exists build_id bigint,
  add column if not exists build_requested_at timestamptz,
  add column if not exists next_probe_at timestamptz;
create or replace function app.bind_telegram_build() returns trigger
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  select id into new.build_id from public.outbox
    where channel='build' and template='site_build' and status='pending' and next_attempt_at<=now()
    order by id limit 1;
  new.next_probe_at:=now()+interval '15 seconds';
  return new;
end $$;
drop trigger if exists bind_telegram_build on app.telegram_intake;
create trigger bind_telegram_build before update of version_id on app.telegram_intake
  for each row when (new.version_id is not null and old.version_id is distinct from new.version_id)
  execute function app.bind_telegram_build();

create or replace view app.telegram_release_window as
  select t.id,t.version_id,t.build_id,t.build_requested_at,t.next_probe_at
  from app.telegram_intake t
  join public.publication_version v on v.id=t.version_id
  join public.v_public_cycle p on p.version_id=v.id and p.status='published'
  where v.approved_at>now()-interval '3 minutes' and v.approved_at<=now()
    and v.build_status in ('pending','building','failed') and t.build_id is not null
    and not exists(select from public.edge_blocklist b where b.cycle_id=v.cycle_id);
revoke all on app.telegram_release_window from public,anon,authenticated,service_role;

-- The general outbox claim also processes email suppression. This isolated
-- claim only competes for a single pending site build and returns its ID.
create or replace function public.claim_telegram_build() returns bigint
language sql security definer set search_path=pg_catalog,pg_temp as $$
  with picked as (
    select o.id from public.outbox o where o.status='pending' and o.channel='build'
      and o.template='site_build' and o.next_attempt_at<=now()
      and exists(select from app.telegram_release_window w where w.build_id=o.id and w.build_requested_at is not null)
    order by o.id limit 1 for update of o skip locked
  )
  update public.outbox o set status='sending',attempts=attempts+1,claimed_at=now()
    from picked where o.id=picked.id returning o.id
$$;

create or replace function app.accelerate_telegram_release() returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare token text; rid bigint; build bigint;
begin
  if not pg_try_advisory_xact_lock(7626,33) then return; end if;
  select o.id into build from app.telegram_release_window w join public.outbox o on o.id=w.build_id
    where w.build_requested_at is null and o.channel='build' and o.template='site_build'
      and o.status='pending' and o.next_attempt_at<=now()
    order by o.id limit 1;
  if found then
    update app.telegram_intake set build_requested_at=now() where build_id=build and build_requested_at is null;
    token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    select net.http_post(url:='https://gucafmihsysrqftdeico.supabase.co/functions/v1/dispatcher?release=build',
      headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),
      body:='{}'::jsonb,timeout_milliseconds:=30000) into strict rid;
    insert into app.dispatch_ticket values
      ('intake-build:'||encode(sha256(convert_to(token,'UTF8')),'hex'),clock_timestamp()+interval '45 seconds',rid);
  end if;
  -- One existing release check covers simultaneous approvals. Never probe
  -- before build handoff or for more than three minutes after approval.
  if to_regprocedure('app.check_staging_release()') is not null then
    update app.telegram_intake t set next_probe_at=now()+interval '15 seconds'
      from app.telegram_release_window w join public.outbox o on o.id=w.build_id
      where t.id=w.id and w.next_probe_at<=now() and o.status='sent';
    if found then perform app.check_staging_release(); end if;
  end if;
end $$;
revoke all on function app.bind_telegram_build(),app.accelerate_telegram_release(),public.claim_telegram_build()
  from public,anon,authenticated,service_role;
grant execute on function public.claim_telegram_build() to service_role;
select cron.schedule('telegram-release','15 seconds','select app.accelerate_telegram_release()');
notify pgrst,'reload schema';
