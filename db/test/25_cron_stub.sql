-- TEST ONLY: stubs pg_cron, pg_net and Vault so db/cron.sql can be parsed and every scheduled command executed.
create schema if not exists cron; create schema if not exists net; create schema if not exists vault;
create table if not exists cron.jobs(name text primary key, schedule text, command text);
create table if not exists cron.job_run_details(end_time timestamptz);
create or replace function cron.schedule(n text, s text, c text) returns bigint language sql as $$
  insert into cron.jobs values (n, s, c) on conflict (name) do update set schedule = excluded.schedule, command = excluded.command; select 1::bigint $$;
create or replace function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language sql as $$ select 1::bigint $$;
create or replace view vault.decrypted_secrets as select 'dispatch_secret'::text as name, 'x'::text as decrypted_secret
  union all select 'dispatcher_url', 'https://example.test/functions/v1/dispatcher';
