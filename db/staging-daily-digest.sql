-- Staging only. Install after staging-digest-delivery.sql. No change to
-- the owner's delivery switches, existing consent or weekly cron schedule.
do $$ begin
  if to_regprocedure('app.enqueue_staging_dispatch()') is null
     or to_regprocedure('app.claim_staging_digest(int,int,int)') is null
     or to_regprocedure('app.staging_digest_link_matches(bigint,text)') is null then
    raise exception 'Requires staging digest delivery';
  end if;
end $$;

-- The Worker selects the daily wording only on explicit daily requests.
-- subscribe_confirm records that wording on the double opt-in event. Never
-- infer a change of frequency from a form post, member or pending request.
create or replace function app.staging_digest_frequency(p_sub uuid) returns text
language sql stable set search_path = pg_catalog, pg_temp as $$
  select case
    when granted and source='double_opt_in' and text_version='digest-daily-v1' then 'daily'
    -- Before 0008, the weekly grant was recorded on the form. Every
    -- caller also requires a confirmed, active subscriber.
    when granted and source in ('double_opt_in','subscribe_form') and text_version<>'digest-daily-v1' then 'weekly'
  end from public.consent
  where subject_type='subscriber' and subject_id=p_sub and purpose='digest_email'
  order by at desc, id desc limit 1
$$;

-- Only current, approved snapshots. Never let a rolling flag override a
-- passed final deadline or turn an unknown closing time into midnight.
create or replace function app.staging_digest_live(doc jsonb, at_time timestamptz) returns boolean
language sql stable strict set search_path = pg_catalog, pg_temp as $$
  select doc->>'status'='published'
    and (doc->>'opens_at' is null or (doc->>'opens_at')::timestamptz <= at_time)
    and case
      when doc->>'deadline_at' is not null then (doc->>'deadline_at')::timestamptz > at_time
      when doc->>'deadline_on' is not null then (doc->>'deadline_on')::date >= (at_time at time zone 'Africa/Lagos')::date
      when doc @> '{"open_when_checked":true}' then (doc->>'last_checked_at')::timestamptz > at_time - interval '168 hours'
      else doc @> '{"rolling":true}'
    end
    and case when doc @> '{"fee_required":true}' then
      nullif(btrim(doc->>'fee_note'),'') is not null and exists (
        select from jsonb_array_elements(doc->'evidence') e
        where e->>'field'='fee' and nullif(btrim(e->>'quote'),'') is not null
          and app.host_allowed(e->>'url',doc->>'official_domain',app.org_subdomains(doc->>'official_domain')))
    else not app.fee_text(concat_ws(' ',doc->>'fee_note',doc->>'benefit',doc->>'summary',
      (select string_agg(e->>'quote',' ') from jsonb_array_elements(doc->'evidence') e)))
    end
$$;

-- First approval only for daily editions. A fixed WAT cut-off means a
-- delayed job cannot overlap the next day's issue. Keep Thursday's minimum
-- and closing window. Put each listing in one section and respect the
-- renderer limit of ten items per section. Pin versions for final handoff.
create or replace function app.staging_digest_items(p_now timestamptz, daily boolean) returns jsonb
language sql stable set search_path = pg_catalog, pg_temp as $$
  with window_end as (
    select case when daily then date_trunc('day',p_now,'Africa/Lagos') + interval '7 hours' else p_now end as cutoff
  ), candidates as (
    select v.cycle_id, v.version_id, v.deadline_at, f.first_at,
      coalesce(v.deadline_at <= cutoff + case when daily then interval '24 hours' else interval '168 hours' end,
          daily and (v.doc->>'deadline_on')::date = (p_now at time zone 'Africa/Lagos')::date, false) as closing
    from public.v_public_cycle v cross join window_end
    cross join lateral (select min(pv.approved_at) first_at from public.publication_version pv where pv.cycle_id=v.cycle_id) f
    where v.status='published' and f.first_at <= least(cutoff,p_now)
      and (f.first_at > cutoff - case when daily then interval '24 hours' else interval '168 hours' end
        or (not daily and v.deadline_at <= p_now + interval '168 hours'))
      and not exists(select from public.edge_blocklist b where b.cycle_id=v.cycle_id)
      and app.staging_digest_live(v.doc,p_now)
  ), ranked as (
    select *,row_number() over (partition by closing order by case when closing then deadline_at end,
      first_at desc,cycle_id) as pos from candidates
  )
  select jsonb_build_object(
    'new',coalesce(jsonb_agg(cycle_id order by pos) filter (where not closing),'[]'),
    'closing',coalesce(jsonb_agg(cycle_id order by pos) filter (where closing),'[]'),
    'versions',jsonb_object_agg(cycle_id,version_id))
  from ranked where pos<=10 having count(*)>0
$$;

create or replace function app.build_staging_daily_digest() returns int
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  day_key text := to_char(now() at time zone 'Africa/Lagos','YYYY-MM-DD');
  items jsonb;
  n int;
begin
  update public.outbox set status='skipped', last_error='daily issue expired'
   where channel='email' and template='daily_digest' and status='pending'
     and handed_at is null and created_at < date_trunc('day',now(),'Africa/Lagos');
  update public.outbox set status='skipped', last_error='subscription request expired', payload=payload-'token'
   where channel='email' and template='subscribe_confirm' and status='pending'
     and handed_at is null and created_at <= now()-interval '168 hours';
  if not app.staging_digest_enabled() then return 0; end if;
  items := app.staging_digest_items(now(),true);
  if items is null then return 0; end if;
  insert into public.outbox(channel,priority,recipient,template,payload,dedupe_key)
    select 'email','P3',s.email,'daily_digest',items || jsonb_build_object('day',day_key),
      'daily:' || s.id || ':' || day_key
    from public.subscriber s
    where s.status='active' and s.confirmed_at<=now() and app.staging_digest_frequency(s.id)='daily'
      and not exists(select from public.suppression b where b.email=s.email)
    on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Keep the same signature, grants, ISO week key and weekly job.
create or replace function public.build_weekly_digest(p_now timestamptz default now(), p_min_items int default 5) returns int
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare items jsonb := app.staging_digest_items(p_now,false);
        wk text := to_char(p_now at time zone 'Africa/Lagos','IYYY-"W"IW');
        n int;
begin
  if items is null or jsonb_array_length(items->'new') + jsonb_array_length(items->'closing') < p_min_items then return 0; end if;
  insert into public.outbox(channel,priority,recipient,template,payload,dedupe_key)
    select 'email','P3',s.email,'weekly_digest',items || jsonb_build_object('week',wk),'digest:' || s.id || ':' || wk
    from public.subscriber s
    where s.status='active' and s.confirmed_at<=p_now and app.staging_digest_frequency(s.id)='weekly'
      and not exists(select from public.suppression b where b.email=s.email)
    on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Used by claim, unsubscribe-link verification and final provider handoff.
create or replace function app.staging_digest_recipient(o public.outbox,s public.subscriber) returns boolean
language sql stable set search_path = pg_catalog, pg_temp as $$
  select o.channel='email' and o.priority='P3' and o.member_id is null and o.handed_at is null and o.sent_at is null
    and s.email=lower(o.recipient) and s.status='active' and s.confirmed_at<=o.created_at and s.created_at<=o.created_at
    and o.created_at<=now() and not exists(select from public.suppression b where b.email=s.email)
    and case o.template
      when 'daily_digest' then o.created_at>=date_trunc('day',now(),'Africa/Lagos')
        and o.payload->>'day'=to_char(now() at time zone 'Africa/Lagos','YYYY-MM-DD')
        and o.dedupe_key='daily:' || s.id || ':' || (o.payload->>'day')
        and app.staging_digest_frequency(s.id)='daily'
      when 'weekly_digest' then o.created_at > now()-interval '168 hours'
        and app.staging_digest_frequency(s.id)='weekly'
      else false end
$$;

create or replace function app.staging_digest_link_matches(p_id bigint, p_hash text)
returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select from public.outbox o join public.subscriber s on s.email=lower(o.recipient)
    where o.id=p_id and o.status='sending' and app.staging_digest_recipient(o,s)
      and p_hash ~ '^[0-9a-f]{64}$' and s.unsubscribe_token_hash=p_hash
  )
$$;

-- Keep the staging reminder priority, capacity reservations, confirmation
-- token rotation and SKIP LOCKED semantics from staging-digest-delivery.sql.
create or replace function app.claim_staging_digest(p_remaining int, p_limit int, p_reserve int)
returns setof public.outbox language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  reminders_on boolean;
  available bigint;
  due bigint := 0;
  confirmations int := 0;
  item public.outbox;
  token text;
  frequency text;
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
       and o.created_at > now()-interval '168 hours'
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
      where id = (item.payload ->> 'subscriber_id')::uuid
      returning case when pending_text_version='digest-daily-v1' then 'daily' else 'weekly' end into frequency;
    update public.outbox set status = 'sending', attempts = attempts + 1,
           claimed_at = now(), payload = (payload - 'token') || jsonb_build_object('frequency',frequency)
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
      join public.subscriber s on s.email = lower(o.recipient)
      where o.channel='email' and o.priority='P3' and o.status='pending' and o.next_attempt_at<=now()
        and app.staging_digest_recipient(o,s)
      order by o.created_at, o.id
      limit least(p_limit - confirmations, available)
      for update of o skip locked
    )
    update public.outbox o set status = 'sending', attempts = o.attempts + 1,
           claimed_at = now(), payload = o.payload - 'token'
      from picked where o.id = picked.id
    returning o.*;
end $$;

-- A listing may change after rendering but before handoff. Reject the
-- issue if any item is now unavailable or the approved version changed.
-- Weekly issues queued before this patch have no pinned versions.
create or replace function app.staging_digest_current(o public.outbox) returns boolean
language sql stable set search_path = pg_catalog, pg_temp as $$
  with ids as (
    select jsonb_array_elements_text(o.payload->'new') as id
    union all select jsonb_array_elements_text(o.payload->'closing')
  )
  select count(*)>0 and count(*)=count(distinct ids.id)
    and count(*)=count(v.cycle_id)
    and bool_and(app.staging_digest_live(v.doc,now()) is true and b.cycle_id is null
      and ((o.template='weekly_digest' and not (o.payload ? 'versions'))
        or (o.payload->'versions'->>ids.id = v.version_id::text) is true))
  from ids left join public.v_public_cycle v on v.cycle_id::text=ids.id
  left join public.edge_blocklist b on b.cycle_id=v.cycle_id
$$;

-- Extend 0018 at the existing atomic boundary. Retain all non-digest
-- guards, service-only grants and handoff/unknown-delivery semantics.
create or replace function public.outbox_handoff(p_id bigint) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  o public.outbox;
  reason text;
  scrub boolean := false;
begin
  select * into o from public.outbox where id = p_id and status = 'sending' and handed_at is null for update;
  if not found then return false; end if;
  if o.channel = 'email' then
    if o.recipient is null then
      reason := 'no recipient';
    elsif o.member_id is not null and not exists (
      select 1 from public.member m join auth.users u on u.id = m.id
       where m.id = o.member_id and lower(u.email) = lower(o.recipient)
    ) then
      -- Includes mail planned concurrently with account deletion.
      reason := 'member or address changed';
      scrub := true;
    elsif o.priority <> 'P0' and exists (select 1 from public.suppression where email = lower(o.recipient)) then
      reason := 'suppressed';
    elsif o.priority in ('P3','P4') and not exists (
      select 1 from public.subscriber where email = lower(o.recipient) and status = 'active'
    ) then
      reason := 'not an active subscriber';
    elsif o.template in ('daily_digest','weekly_digest') then
      if not app.staging_digest_enabled() or not exists (
        select from public.subscriber s where s.email=lower(o.recipient) and app.staging_digest_recipient(o,s)
      ) then
        reason := 'digest expired, paused or consent changed';
      elsif not app.staging_digest_current(o) then
        reason := 'digest listings expired, blocked or changed';
      end if;
    elsif o.template = 'subscribe_confirm' and not exists (
      select 1 from public.subscriber s where s.email = lower(o.recipient) and s.status = 'pending'
         and s.id::text = o.payload ->> 'subscriber_id'
         and o.created_at >= coalesce(s.confirm_requested_at,s.created_at)
         and o.created_at > now()-interval '168 hours'
         and app.staging_digest_enabled()
         and not exists(select from public.suppression b where b.email=s.email)
         and o.payload->>'frequency'=case when s.pending_text_version='digest-daily-v1' then 'daily' else 'weekly' end
    ) then
      reason := 'subscriber no longer pending';
    elsif o.template = 'deadline_reminder' then
      if not coalesce((select k.granted from public.consent k
                        where k.subject_type = 'member' and k.subject_id = o.member_id and k.purpose = 'reminder_email'
                        order by k.at desc, k.id desc limit 1), false) then
        reason := 'reminder consent withdrawn';
      elsif not exists (
        select 1 from public.save s where s.member_id = o.member_id and s.cycle_id = (o.payload ->> 'cycle_id')::uuid
          and (o.payload ->> 'days')::int = any(s.remind_days)
      ) then
        reason := 'save or reminder settings changed';
      elsif exists (
        -- When the queue resumes after an outage two offsets may already
        -- be due. The oldest one would send exactly the same message.
        select 1 from public.save s cross join lateral unnest(s.remind_days) d
         where s.member_id = o.member_id and s.cycle_id = (o.payload ->> 'cycle_id')::uuid
           and d < (o.payload ->> 'days')::int
           and now() >= (o.payload ->> 'deadline_at')::timestamptz - make_interval(days => d)
      ) then
        reason := 'a newer reminder window is already open';
      elsif not exists (
        select 1 from public.v_public_cycle v where v.cycle_id = (o.payload ->> 'cycle_id')::uuid
          and v.status = 'published' and v.deadline_at > now()
          and v.deadline_at = (o.payload ->> 'deadline_at')::timestamptz
      ) then
        reason := 'deadline changed or listing no longer published';
      end if;
    end if;
  end if;
  if reason is not null then
    update public.outbox set status = 'skipped', last_error = reason,
           recipient = case when scrub then null else recipient end,
           member_id = case when scrub then null else member_id end,
           payload = case when scrub then '{}'::jsonb else payload - 'token' end
     where id = p_id;
    return false;
  end if;
  update public.outbox set handed_at = now() where id = p_id;
  return true;
end $$;

revoke all on function app.staging_digest_frequency(uuid),
  app.staging_digest_live(jsonb,timestamptz), app.staging_digest_items(timestamptz,boolean),
  app.build_staging_daily_digest(), app.staging_digest_recipient(public.outbox,public.subscriber),
  app.staging_digest_current(public.outbox)
  from public, anon, authenticated, service_role;

-- pg_cron uses UTC. Lagos observes UTC+1 all year.
select cron.schedule('staging-daily-digest','0 6 * * *','select app.build_staging_daily_digest()');
