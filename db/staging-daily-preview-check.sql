-- One explicitly requested email. Set LOCAL grantbase.notice_admin to the
-- confirmed staging administrator UUID in the same transaction, then commit.
-- An ambiguous provider response must not be retried.
do $preview$
declare
  actor uuid := current_setting('grantbase.notice_admin')::uuid;
  sender text := app.daily_preview_sender(actor);
  token text := replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
  purpose text;
  rid bigint;
begin
  if sender is null then raise exception 'Ineligible owner'; end if;
  select net.http_post(
    url:='https://gucafmihsysrqftdeico.supabase.co/functions/v1/dispatcher?digest=daily-preview&actor='||actor::text,
    headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),
    body:='{}'::jsonb,timeout_milliseconds:=25000
  ) into strict rid;
  purpose := encode(sha256(convert_to(token,'UTF8')),'hex') || ':' || actor::text || ':' || sender;
  insert into app.dispatch_ticket(digest,expires_at,request_id) values
    ('daily-preview:'||encode(sha256(convert_to(purpose,'UTF8')),'hex'),clock_timestamp()+interval '60 seconds',rid);
  perform set_config('grantbase.notice_request',rid::text,true);
end $preview$;
select current_setting('grantbase.notice_request')::bigint as request_id;
