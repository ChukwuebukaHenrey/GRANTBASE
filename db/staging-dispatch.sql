-- Grantbase staging ONLY. Apply after pg_net and before db/cron.sql.
-- pg_net's queue may be readable by database roles. Never put a reusable
-- credential there. Store only the hash and consume it once via service_role.
create table if not exists app.dispatch_ticket (
  digest text primary key,
  expires_at timestamptz not null,
  request_id bigint unique
);
alter table app.dispatch_ticket enable row level security;
revoke all on app.dispatch_ticket from public, anon, authenticated, service_role;

create or replace function app.enqueue_staging_dispatch() returns bigint
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  rid bigint;
begin
  delete from app.dispatch_ticket where expires_at <= clock_timestamp();
  select net.http_post(
    url := 'https://gucafmihsysrqftdeico.supabase.co/functions/v1/dispatcher',
    headers := jsonb_build_object('Authorization','Bearer ' || token,'Content-Type','application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 55000
  ) into strict rid;
  insert into app.dispatch_ticket values
    (encode(sha256(convert_to(token,'UTF8')),'hex'),clock_timestamp() + interval '60 seconds',rid);
  return rid;
end $$;
revoke all on function app.enqueue_staging_dispatch() from public, anon, authenticated, service_role;

create or replace function public.consume_dispatch_ticket(p_digest text) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  delete from app.dispatch_ticket where digest = p_digest and expires_at > clock_timestamp();
  return found;
end $$;
revoke all on function public.consume_dispatch_ticket(text) from public, anon, authenticated;
grant execute on function public.consume_dispatch_ticket(text) to service_role;
