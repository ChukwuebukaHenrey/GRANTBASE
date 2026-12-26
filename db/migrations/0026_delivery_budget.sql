-- The outbox is the reservation ledger: a sending row already owns its slot.
-- Direct staging checks and watchdog alerts have no outbox row. Retain their
-- charges even after a timeout. No address, message or ticket is stored here.
create table app.direct_email_charge (charged_at timestamptz not null default clock_timestamp());
alter table app.direct_email_charge enable row level security;
revoke all on app.direct_email_charge from public, anon, authenticated, service_role;
create index outbox_email_budget on public.outbox(status,sent_at,handed_at)
  where channel='email' and status in ('sent','sending','dead');

-- All claim paths take this transaction lock before inspecting capacity.
-- A single statement counts each row in exactly one state even when another
-- session finishes an in-flight send. A rolling day covers any provider reset
-- boundary. Recent sends may not yet be reflected in the provider balance.
create function app.mail_capacity()
returns table(used int, digests int, outstanding int)
language plpgsql volatile set search_path = pg_catalog, pg_temp as $$
begin
  perform pg_advisory_xact_lock(7626,1);
  return query
    with charges as (
      select o.template in ('daily_digest','weekly_digest') as digest,
             o.status <> 'sent' or o.sent_at >= now() - interval '5 minutes' as unsettled
      from public.outbox o where o.channel='email' and (
        o.status='sending' or
        (o.status='sent' and o.sent_at >= now() - interval '24 hours') or
        (o.status='dead' and o.last_error like 'delivery unknown%' and o.handed_at >= now() - interval '24 hours'))
      union all
      select false, true from app.direct_email_charge where charged_at >= now() - interval '24 hours'
    )
    select count(*)::int, count(*) filter (where digest)::int, count(*) filter (where unsettled)::int from charges;
end $$;
revoke all on function app.mail_capacity() from public, anon, authenticated, service_role;

-- For callers outside the outbox. Do not consume a slot unless the signed
-- request/ticket has already passed all its own checks.
create function public.reserve_direct_email(p_daily_cap int, p_credits int) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare b record;
begin
  select * into b from app.mail_capacity();
  if b.used >= least(275,coalesce(p_daily_cap,0)) or coalesce(p_credits,0) <= 25+b.outstanding then
    return false;
  end if;
  delete from app.direct_email_charge where charged_at < now() - interval '48 hours';
  insert into app.direct_email_charge default values;
  return true;
end $$;

-- The existing service-only RPCs keep their signatures. p_remaining now
-- means a ceiling, not a stale client-side subtraction. Build dispatch is
-- independent of mail limits. Digests never consume the high-priority tier.
create or replace function public.outbox_claim(p_channel text, p_remaining int, p_reserve int, p_limit int default 100)
returns setof public.outbox language plpgsql security definer set search_path = public, pg_temp as $$
declare n_high int; r record; tok text; b record; digest_slots int := 2147483647;
begin
  if p_channel='email' then
    if coalesce(p_remaining,0)<=0 or coalesce(p_limit,0)<=0 or coalesce(p_reserve,-1)<0 then return; end if;
    select * into b from app.mail_capacity();
    p_remaining := least(275,p_remaining) - b.used;
    digest_slots := greatest(0,200-b.digests);
    if p_remaining<=0 then return; end if;
  end if;
  update public.outbox o set status = 'skipped', last_error = 'suppressed'
   where o.status = 'pending' and o.channel = 'email' and o.priority <> 'P0'
     and exists (select 1 from public.suppression s where s.email = lower(o.recipient));
  update public.outbox o set status = 'skipped', last_error = 'not an active subscriber'
   where o.status = 'pending' and o.channel = 'email' and o.priority in ('P3','P4') and o.member_id is null
     and not exists (select 1 from public.subscriber s where s.email = lower(o.recipient) and s.status = 'active');

  create temporary table if not exists _gb_claimed (id bigint not null, token text) on commit drop;
  -- Clear only rows from this transaction's previous claim. The Data API rejects unqualified deletes.
  delete from pg_temp._gb_claimed where id is not null;
  with picked as (
    select id from public.outbox
     where status = 'pending' and channel = p_channel and next_attempt_at <= now() and priority in ('P0','P1')
       and (channel<>'email' or template not in ('weekly_digest','daily_digest'))
     order by case when priority = 'P0' and template <> 'subscribe_confirm' then 0 when priority = 'P1' then 1 else 2 end, created_at
     limit greatest(0, least(p_limit, p_remaining))
     for update skip locked)
  insert into pg_temp._gb_claimed(id) select id from picked;
  select count(*) into n_high from pg_temp._gb_claimed;
  with picked as (
    select id from public.outbox
     where status = 'pending' and channel = p_channel and next_attempt_at <= now() and priority in ('P2','P3','P4')
     order by priority, created_at limit greatest(0, least(p_limit - n_high, p_remaining - n_high - p_reserve, digest_slots))
     for update skip locked)
  insert into pg_temp._gb_claimed(id) select id from picked;

  update public.outbox o set status = 'sending', attempts = attempts + 1, claimed_at = now(), handed_at = null,
         payload = o.payload - 'token'
    from pg_temp._gb_claimed c where o.id = c.id;

  for r in select o.id, o.payload, o.recipient from public.outbox o join pg_temp._gb_claimed c on c.id = o.id
            where o.template = 'subscribe_confirm' loop
    tok := app.random_token();
    update public.subscriber s set confirm_token_hash = app.sha256_hex(tok), confirm_sent_at = now()
     where s.status = 'pending'
       and (s.id::text = r.payload ->> 'subscriber_id' or (r.payload ->> 'subscriber_id' is null and s.email = lower(r.recipient)));
    if found then
      update pg_temp._gb_claimed set token = tok where id = r.id;
    else
      update public.outbox set status = 'skipped', last_error = 'subscriber no longer pending' where id = r.id;
      delete from pg_temp._gb_claimed where id = r.id;
    end if;
  end loop;

  return query
    select (case when c.token is null then o
                 else jsonb_populate_record(o, jsonb_build_object('payload', o.payload || jsonb_build_object('token', c.token))) end).*
    from public.outbox o join pg_temp._gb_claimed c on c.id = o.id;
end $$;

-- Use the provider balance only to tighten the ceiling. A stale or missing
-- balance must not bypass the atomic DB limit. All nested locks are reentrant.
create function public.claim_budgeted_email(p_scope text, p_daily_cap int, p_digest_cap int,
  p_credits int, p_limit int, p_reserve int) returns setof public.outbox
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare b record; ceiling int; reserved int; claimed record;
begin
  if coalesce(p_credits,0)<=25 or coalesce(p_daily_cap,0)<=0 or coalesce(p_limit,0)<=0
     or coalesce(p_digest_cap,-1)<0 or coalesce(p_reserve,-1)<0 then return; end if;
  select * into b from app.mail_capacity();
  ceiling := least(275, p_daily_cap, b.used + least(300,p_credits) - 25 - b.outstanding);
  if ceiling<=b.used then return; end if;
  p_limit := least(p_limit, ceiling-b.used);
  reserved := greatest(p_reserve, ceiling-b.used-greatest(0,least(200,p_digest_cap)-b.digests));
  case p_scope
    when 'all' then return query select * from public.outbox_claim('email',ceiling,reserved,p_limit);
    when 'reminders' then return query select * from app.claim_staging_reminders(ceiling,p_limit);
    when 'digest' then return query select * from app.claim_staging_digest(ceiling,p_limit,reserved);
    else raise exception 'Invalid mail scope';
  end case;
  -- An older staging installer can still be present during a rollout.
  -- Reject its batch atomically if it ignored the shared reservation.
  if p_scope='digest' then
    select * into claimed from app.mail_capacity();
    if claimed.digests>greatest(b.digests,least(200,p_digest_cap)) then
      raise exception 'Reapply staging digest delivery and daily digest installers';
    end if;
  end if;
end $$;
revoke all on function public.reserve_direct_email(int,int),
  public.claim_budgeted_email(text,int,int,int,int,int) from public, anon, authenticated;
grant execute on function public.reserve_direct_email(int,int),
  public.claim_budgeted_email(text,int,int,int,int,int) to service_role;
