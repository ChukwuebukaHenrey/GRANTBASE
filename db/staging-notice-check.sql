-- One self-addressed preview. In a transaction set local grantbase.notice_admin
-- to the verified admin UUID and grantbase.notice_template to cycle_corrected
-- or cycle_withdrawn. Run this block, commit, then inspect the request ID.
-- No ordinary queue, subscriptions or catalogue rows are touched.
do $preview$
declare
  actor uuid := current_setting('grantbase.notice_admin')::uuid;
  mode text := current_setting('grantbase.notice_template');
  example constant text := '00000000-0000-4000-8000-000000000000';
  sender text;
  token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  rid bigint;
  purpose text;
begin
  if mode is null or mode not in ('cycle_corrected','cycle_withdrawn') then
    raise exception 'Unsupported preview';
  end if;
  select lower(trim(u.email)) into strict sender
  from auth.users u join public.staff st on st.user_id=u.id join public.member m on m.id=u.id
  where u.id=actor and st.role='admin' and m.deleted_at is null and u.email_confirmed_at is not null
    and nullif(trim(u.email),'') is not null
    and not exists(select 1 from public.suppression s where s.email=lower(trim(u.email)));
  select net.http_post(
    url:='https://gucafmihsysrqftdeico.supabase.co/functions/v1/dispatcher?reminder='||mode||'&cycle='||example,
    headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),
    body:='{}'::jsonb,timeout_milliseconds:=25000
  ) into strict rid;
  purpose := encode(sha256(convert_to(token,'UTF8')),'hex') || ':' || mode || ':' || example || ':' || sender;
  insert into app.dispatch_ticket(digest,expires_at,request_id) values
    ('reminder:'||encode(sha256(convert_to(purpose,'UTF8')),'hex'),clock_timestamp()+interval '60 seconds',rid);
  perform set_config('grantbase.notice_request',rid::text,true);
end $preview$;
select current_setting('grantbase.notice_request')::bigint as request_id;
