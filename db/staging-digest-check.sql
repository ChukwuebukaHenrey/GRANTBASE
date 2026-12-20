-- Staging only. Issues a one-use ticket for two provider sandbox requests.
-- Never submits a real subscriber, email address or outbox message.
do $$ begin
  if to_regprocedure('app.enqueue_staging_dispatch()') is null then raise exception 'Requires staging dispatch'; end if;
end $$;
create or replace function app.enqueue_staging_digest_check()
returns bigint language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  cycle uuid;
  rid bigint;
begin
  select cycle_id into cycle from public.v_public_cycle
   where status='published' and deadline_at > now()+interval '5 minutes'
   order by deadline_at, cycle_id limit 1;
  if cycle is null then raise exception 'No upcoming timed listing'; end if;
  select net.http_post(
    url := 'https://gucafmihsysrqftdeico.supabase.co/functions/v1/dispatcher?digest=sandbox&cycle=' || cycle,
    headers := jsonb_build_object('Authorization','Bearer ' || token,'Content-Type','application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 30000
  ) into strict rid;
  insert into app.dispatch_ticket(digest,expires_at,request_id) values
    ('digest-sandbox:' || cycle || ':' || encode(sha256(convert_to(token,'UTF8')),'hex'),
     clock_timestamp()+interval '60 seconds',rid);
  return rid;
end $$;
revoke all on function app.enqueue_staging_digest_check() from public, anon, authenticated, service_role;
