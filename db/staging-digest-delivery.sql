-- Staging only. Apply after staging-reminder-delivery.sql and 0021.
-- This adds a separate owner switch. Reapplying changes neither setting.
do $$ begin
  if to_regprocedure('app.enqueue_staging_dispatch()') is null
    or to_regprocedure('app.claim_staging_reminders(int,int)') is null
    or to_regprocedure('public.record_email_unsubscribe(text,timestamptz)') is null then
    raise exception 'Requires staging reminder delivery and email unsubscribe safeguards';
  end if;
end $$;

alter table app.staging_mail_controls add column if not exists digest_enabled boolean not null default false;
revoke all on app.staging_mail_controls from public, anon, authenticated, service_role;

create or replace function app.staging_digest_enabled() returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from app.staging_mail_controls where singleton and digest_enabled)
$$;

create or replace function public.staging_digest_enabled() returns boolean
language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
  select app.staging_digest_enabled()
$$;

-- Pass the same remaining daily capacity as the preceding reminder claim,
-- with only the batch limit reduced. Recheck every row through outbox_handoff.
create or replace function app.claim_staging_digest(p_remaining int, p_limit int, p_reserve int)
returns setof public.outbox language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  reminders_on boolean;
  available bigint;
  due bigint := 0;
  confirmations int := 0;
  item public.outbox;
  token text;
begin
  if coalesce(p_remaining, 0) <= 0 or coalesce(p_limit, 0) <= 0
     or coalesce(p_reserve, -1) < 0 then return; end if;
  select reminders_enabled into reminders_on from app.staging_mail_controls
    where singleton and digest_enabled for update;
  if not found then return; end if;

  -- Serialize reservations with the reminder path. A concurrent dispatch
  -- and a handoff with uncertain delivery may already be using daily quota.
  select p_remaining - count(*) into available from public.outbox o
   where o.channel = 'email' and (o.status = 'sending' or (
     o.status = 'dead' and o.last_error like 'delivery unknown%'
     and o.handed_at >= date_trunc('day', now(), 'Africa/Lagos')));
  if available <= 0 then return; end if;

  -- Even confirmations yield to due, eligible reminders, matching the
  -- safety priority in 0012. Ignore paused and unconfirmed accounts.
  if reminders_on then
    select count(*) into due from public.outbox o
      join public.member m on m.id = o.member_id and m.deleted_at is null
      join auth.users u on u.id = m.id and u.email_confirmed_at is not null
       and nullif(lower(btrim(u.email)), '') = lower(o.recipient)
     where o.channel = 'email' and o.priority = 'P1' and o.template = 'deadline_reminder'
       and o.status = 'pending' and o.handed_at is null and o.sent_at is null
       and o.next_attempt_at <= now()
       and not exists (select 1 from public.suppression s where s.email = lower(o.recipient));
  end if;
  if available <= due then return; end if;

  -- Lock the matching live request as well as the message. Never refresh
  -- an unrelated or superseded request's token. Only the returned row
  -- receives the raw token. Retry after a definite rejection rotates it.
  for item in
    select o.* from public.outbox o
      join public.subscriber s on s.email = lower(o.recipient) and s.status = 'pending'
       and s.id::text = o.payload ->> 'subscriber_id'
       and o.created_at >= coalesce(s.confirm_requested_at, s.created_at)
     where o.channel = 'email' and o.priority = 'P0' and o.template = 'subscribe_confirm'
       and o.member_id is null and o.status = 'pending' and o.sent_at is null and o.handed_at is null
       and o.next_attempt_at <= now()
       and not exists (select 1 from public.suppression b where b.email = s.email)
     order by o.created_at, o.id
     limit least(p_limit, available - due)
     for update of s, o skip locked
  loop
    token := app.random_token();
    update public.subscriber set confirm_token_hash = app.sha256_hex(token), confirm_sent_at = now()
      where id = (item.payload ->> 'subscriber_id')::uuid;
    update public.outbox set status = 'sending', attempts = attempts + 1,
           claimed_at = now(), payload = payload - 'token'
      where id = item.id returning * into item;
    item.payload := item.payload || jsonb_build_object('token', token);
    confirmations := confirmations + 1;
    return next item;
  end loop;

  -- Reserve is a floor for the urgent tier, not a second deduction on
  -- top of the reminder capacity reserved above. Never send a back issue
  -- to a subscriber who confirmed after the digest was queued.
  available := available - confirmations - greatest(due, p_reserve);
  if available <= 0 or confirmations >= p_limit then return; end if;
  return query
    with picked as (
      select o.id from public.outbox o
      join public.subscriber s on s.email = lower(o.recipient) and s.status = 'active'
       and o.created_at >= greatest(s.created_at, s.confirmed_at)
      where o.channel = 'email' and o.priority = 'P3' and o.template = 'weekly_digest'
        and o.member_id is null and o.status = 'pending' and o.sent_at is null and o.handed_at is null
        and o.next_attempt_at <= now() and o.created_at > now() - interval '7 days'
        and not exists (select 1 from public.suppression b where b.email = s.email)
      order by o.created_at, o.id
      limit least(p_limit - confirmations, available)
      for update of o skip locked
    )
    update public.outbox o set status = 'sending', attempts = o.attempts + 1,
           claimed_at = now(), payload = o.payload - 'token'
      from picked where o.id = picked.id
    returning o.*;
end $$;

create or replace function public.claim_staging_digest(p_remaining int, p_limit int, p_reserve int)
returns setof public.outbox language sql security invoker set search_path = pg_catalog, pg_temp as $$
  select * from app.claim_staging_digest(p_remaining, p_limit, p_reserve)
$$;

-- Refuse a digest whose computed unsubscribe link cannot work, e.g. after
-- an accidental secret change. No raw link, email address or stored hash is
-- returned. Only a specific unhanded weekly message can be checked.
create or replace function app.staging_digest_link_matches(p_id bigint, p_hash text)
returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.outbox o
      join public.subscriber s on s.email = lower(o.recipient) and s.status = 'active'
       and o.created_at >= greatest(s.created_at, s.confirmed_at)
     where o.id = p_id and o.channel = 'email' and o.priority = 'P3'
       and o.template = 'weekly_digest' and o.member_id is null
       and o.status = 'sending' and o.handed_at is null and o.sent_at is null
       and p_hash ~ '^[0-9a-f]{64}$' and s.unsubscribe_token_hash = p_hash
       and not exists (select 1 from public.suppression b where b.email = s.email)
  )
$$;

create or replace function public.staging_digest_link_matches(p_id bigint, p_hash text)
returns boolean language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
  select app.staging_digest_link_matches(p_id, p_hash)
$$;

revoke all on function app.staging_digest_enabled(), public.staging_digest_enabled(),
  app.claim_staging_digest(int,int,int), public.claim_staging_digest(int,int,int),
  app.staging_digest_link_matches(bigint,text), public.staging_digest_link_matches(bigint,text)
  from public, anon, authenticated;
grant execute on function app.staging_digest_enabled(), public.staging_digest_enabled(),
  app.claim_staging_digest(int,int,int), public.claim_staging_digest(int,int,int),
  app.staging_digest_link_matches(bigint,text), public.staging_digest_link_matches(bigint,text)
  to service_role;
notify pgrst, 'reload schema';
