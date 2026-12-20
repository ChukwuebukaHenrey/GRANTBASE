-- Dedicated staging secret in Vault, never in the browser or operator logs.
-- Idempotency and quota apply only to operational mail. No subscriber access.
create table if not exists app.staging_alert_receipt (
  event_id text primary key,
  kind text not null check (kind in ('degraded','recovered','test')),
  reserved_at timestamptz not null default now(),
  accepted_at timestamptz,
  attempts smallint not null default 1 check(attempts between 1 and 2)
);
alter table app.staging_alert_receipt enable row level security;
revoke all on app.staging_alert_receipt from public,anon,authenticated,service_role;

create or replace function public.reserve_staging_alert(p_timestamp bigint,p_signature text,p_body text,p_sender text)
returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare secret text; signed text; event jsonb; old app.staging_alert_receipt;
begin
  if p_timestamp is null or abs(extract(epoch from now())-p_timestamp)>300 or
    p_signature is null or p_signature !~ '^[a-f0-9]{64}$' or p_body is null or octet_length(p_body)>4096
    then return 'deny'; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name='grantbase_staging_watchdog_token';
  if secret is null or length(secret)<>64 then return 'deny'; end if;
  signed:=encode(extensions.hmac(convert_to(p_timestamp::text||'.'||p_body,'UTF8'),convert_to(secret,'UTF8'),'sha256'),'hex');
  if signed is distinct from p_signature then return 'deny'; end if;
  event:=p_body::jsonb;
  if event->>'source' is distinct from 'grantbase-staging-watchdog' or
      coalesce(event->>'event','') not in ('degraded','recovered','test') or
      coalesce(event->>'id','') !~ '^grantbase-staging-watchdog-([0-9]{1,16}-(healthy|degraded)|test-[a-zA-Z0-9-]{8,64})$'
      or not exists(select from public.staff s join auth.users u on u.id=s.user_id
        where s.role='admin' and u.email_confirmed_at is not null and lower(u.email)=lower(p_sender))
      or exists(select from public.suppression where email=lower(p_sender))
    then return 'deny'; end if;
  perform pg_advisory_xact_lock(128814,3);
  select * into old from app.staging_alert_receipt where event_id=event->>'id' for update;
  if found then
    if old.accepted_at is not null then return 'accepted'; end if;
    if old.reserved_at>now()-interval '2 minutes' or old.attempts>=2 then return 'busy'; end if;
    update app.staging_alert_receipt set attempts=attempts+1,reserved_at=now() where event_id=old.event_id;
  else
    if (select count(*) from app.staging_alert_receipt where reserved_at>now()-interval '2 hours')>=5 then return 'busy'; end if;
    insert into app.staging_alert_receipt(event_id,kind) values(event->>'id',event->>'event');
    delete from app.staging_alert_receipt where reserved_at<now()-interval '30 days';
  end if;
  return 'send';
end $$;

create or replace function public.complete_staging_alert(p_id text) returns boolean
language sql security definer set search_path=pg_catalog,pg_temp as $$
  update app.staging_alert_receipt set accepted_at=now() where event_id=p_id and accepted_at is null returning true
$$;
revoke all on function public.reserve_staging_alert(bigint,text,text,text), public.complete_staging_alert(text)
  from public,anon,authenticated;
grant execute on function public.reserve_staging_alert(bigint,text,text,text), public.complete_staging_alert(text)
  to service_role;
notify pgrst,'reload schema';
