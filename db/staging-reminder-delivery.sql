-- Staging only. Apply after 0018, 0021 and staging-dispatch.sql. Reapplying
-- preserves the owner's setting. No client or service role can enable delivery.
do $$ begin
  if to_regprocedure('app.enqueue_staging_dispatch()') is null
     or to_regprocedure('public.outbox_handoff(bigint)') is null
     or to_regprocedure('public.record_email_unsubscribe(text,timestamptz)') is null then
    raise exception 'Requires staging dispatch and email delivery safeguards';
  end if;
end $$;

create table if not exists app.staging_mail_controls (
  singleton boolean primary key default true check (singleton),
  reminders_enabled boolean not null default false
);
alter table app.staging_mail_controls enable row level security;
revoke all on app.staging_mail_controls from public, anon, authenticated, service_role;
insert into app.staging_mail_controls (singleton) values (true) on conflict (singleton) do nothing;

create or replace function app.staging_reminders_enabled() returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from app.staging_mail_controls where singleton and reminders_enabled)
$$;

create or replace function public.staging_reminders_enabled() returns boolean
language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
  select app.staging_reminders_enabled()
$$;

-- Do not call the general claim RPC. Its preflight updates unrelated mail
-- and it may pick another template before a reminder. The caller supplies
-- remaining daily capacity after sent mail, then must use outbox_handoff
-- for the final consent, save, deadline and suppression checks before sending.
create or replace function app.claim_staging_reminders(p_remaining int, p_limit int)
returns setof public.outbox language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  reserved bigint;
begin
  if coalesce(p_remaining, 0) <= 0 or coalesce(p_limit, 0) <= 0 then return; end if;

  -- Serialize the short reservation step with other claims and the owner
  -- switch. A missing switch also disables new claims.
  perform 1 from app.staging_mail_controls where singleton and reminders_enabled for update;
  if not found then return; end if;

  -- Concurrent dispatchers may have observed the same remaining capacity.
  -- Count in-flight mail and uncertain handoffs conservatively.
  select count(*) into reserved from public.outbox o
   where o.channel = 'email' and (o.status = 'sending' or (
     o.status = 'dead' and o.last_error like 'delivery unknown%'
     and o.handed_at >= date_trunc('day', now(), 'Africa/Lagos')));
  if reserved >= p_remaining then return; end if;

  return query
    with picked as (
      select o.id from public.outbox o
      join public.member m on m.id = o.member_id and m.deleted_at is null
      join auth.users u on u.id = m.id and u.email_confirmed_at is not null
       and nullif(lower(btrim(u.email)), '') = lower(o.recipient)
      where o.channel = 'email' and o.priority = 'P1' and o.template = 'deadline_reminder'
        and o.status = 'pending' and o.handed_at is null and o.sent_at is null
        and o.next_attempt_at <= now()
        and not exists (select 1 from public.suppression s where s.email = lower(o.recipient))
      order by o.created_at, o.id
      limit least(p_limit, p_remaining - reserved)
      for update of o skip locked
    )
    update public.outbox o set status = 'sending', attempts = o.attempts + 1,
           claimed_at = now(), payload = o.payload - 'token'
      from picked where o.id = picked.id
    returning o.*;
end $$;

create or replace function public.claim_staging_reminders(p_remaining int, p_limit int)
returns setof public.outbox language sql security invoker set search_path = pg_catalog, pg_temp as $$
  select * from app.claim_staging_reminders(p_remaining, p_limit)
$$;

revoke all on function app.staging_reminders_enabled(), public.staging_reminders_enabled(),
  app.claim_staging_reminders(int,int), public.claim_staging_reminders(int,int)
  from public, anon, authenticated;
grant execute on function app.staging_reminders_enabled(), public.staging_reminders_enabled(),
  app.claim_staging_reminders(int,int), public.claim_staging_reminders(int,int)
  to service_role;

notify pgrst, 'reload schema';
