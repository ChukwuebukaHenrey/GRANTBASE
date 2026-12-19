-- Scheduled jobs (Supabase: enable the pg_cron and pg_net extensions first; Dashboard → Database → Extensions).
-- Staging uses db/staging-dispatch.sql instead of the production Vault credentials below.
-- Applied once per environment, NOT as a migration, because it reads secrets from Supabase Vault:
--   select vault.create_secret('<random 32+ chars>', 'dispatch_secret');
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/dispatcher', 'dispatcher_url');
-- All times are UTC. Lagos (WAT) = UTC+1, no daylight saving.
-- Re-running this file is safe: cron.schedule with an existing job name replaces it.

-- every 5 minutes: send queued email and trigger site builds
select cron.schedule('dispatch', '*/5 * * * *',
case when to_regprocedure('app.enqueue_staging_dispatch()') is not null
  then 'select app.enqueue_staging_dispatch()'
  else $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'dispatcher_url'),
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'dispatch_secret'),
                                  'Content-Type', 'application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 55000)
$job$ end);

-- every 10 minutes: release rows stuck in 'sending' after a crashed dispatcher run
select cron.schedule('outbox-recover', '*/10 * * * *', $job$ select public.outbox_recover_stuck() $job$);

-- hourly at :07: plan deadline reminders (dedupe keys make re-runs harmless)
select cron.schedule('plan-reminders', '7 * * * *', $job$ select public.plan_reminders(now()) $job$);

-- every 15 minutes: close cycles whose deadline passed; archive old ones
select cron.schedule('expire-cycles', '*/15 * * * *', $job$ select public.expire_cycles(now()) $job$);

-- Thursdays 06:00 UTC (07:00 WAT): build the weekly digest (skips thin weeks)
select cron.schedule('weekly-digest', '0 6 * * 4', $job$ select public.build_weekly_digest(now(), 5) $job$);

-- daily 02:30 UTC: privacy retention (pseudonymise clicks at 90 days, delete at 13 months, purge sent outbox at 30 days)
select cron.schedule('retention', '30 2 * * *', $job$ select public.retention_purge(now()) $job$);

-- daily 03:00 UTC: prune pg_cron's own run history (it grows without bound otherwise)
select cron.schedule('cron-history-prune', '0 3 * * *', $job$ delete from cron.job_run_details where end_time < now() - interval '14 days' $job$);
