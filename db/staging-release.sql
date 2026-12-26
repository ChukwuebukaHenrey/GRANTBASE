-- Only after 0027 and the staging dispatcher, never via the production release job.
begin;
create or replace function app.check_staging_release() returns bigint
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare token text; rid bigint;
begin
  if not exists(select from public.pending_versions()) then return null; end if;
  token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  select net.http_post(
    url:='https://gucafmihsysrqftdeico.supabase.co/functions/v1/dispatcher?release=check',
    headers:=jsonb_build_object('Authorization','Bearer ' || token,'Content-Type','application/json'),
    body:='{}'::jsonb, timeout_milliseconds:=55000) into strict rid;
  insert into app.dispatch_ticket values
    ('release:'||encode(sha256(convert_to(token,'UTF8')),'hex'),clock_timestamp()+interval '60 seconds',rid);
  return rid;
end $$;
revoke all on function app.check_staging_release() from public, anon, authenticated, service_role;
select cron.schedule('staging-release','2-57/5 * * * *','select app.check_staging_release()');
commit;
