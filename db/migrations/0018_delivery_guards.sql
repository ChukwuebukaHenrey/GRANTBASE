-- Recheck recipient and consent immediately before the provider call. A
-- previously claimed batch may have spent several minutes waiting to send.
-- Keep the existing RPC signatures and service-only grants.
create or replace function public.outbox_handoff(p_id bigint) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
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
    elsif o.template = 'subscribe_confirm' and not exists (
      select 1 from public.subscriber s where s.email = lower(o.recipient) and s.status = 'pending'
         and (o.payload ->> 'subscriber_id' is null or s.id::text = o.payload ->> 'subscriber_id')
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

-- LOG-40. Only an explicit Brevo error response makes a post-handoff
-- retry safe. A transport error or lost acknowledgement may mean success.
create or replace function public.outbox_complete(p_id bigint, p_ok boolean, p_error text default null) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare a int; handed_email boolean;
begin
  if p_ok then
    update public.outbox set status = 'sent', sent_at = now(), last_error = null, payload = payload - 'token'
     where id = p_id and (status = 'sending' or (status = 'dead' and last_error like 'delivery unknown%'));
    return case when found then 'sent' else 'ignored' end;
  end if;
  select attempts, channel = 'email' and handed_at is not null into a, handed_email
    from public.outbox where id = p_id and status = 'sending' for update;
  if not found then return 'ignored'; end if;
  if handed_email and coalesce(p_error, '') !~ '^brevo [45][0-9]{2}$' then
    update public.outbox set status = 'dead', last_error = 'delivery unknown: provider response lost',
           payload = payload - 'token' where id = p_id;
    return 'dead';
  end if;
  if a >= 5 then
    update public.outbox set status = 'dead', last_error = p_error, payload = payload - 'token' where id = p_id; return 'dead';
  end if;
  update public.outbox set status = 'pending', last_error = p_error, payload = payload - 'token', handed_at = null,
         next_attempt_at = now() + make_interval(mins => power(2, a)::int)   -- 2, 4, 8, 16 minutes
   where id = p_id;
  return 'retry';
end $$;

create or replace function public.plan_reminders(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  update public.outbox o set status = 'skipped', last_error = 'deadline changed or listing no longer published'
   where o.template = 'deadline_reminder' and o.status = 'pending'
     and not exists (select 1 from public.v_public_cycle v
                      where v.cycle_id::text = o.payload ->> 'cycle_id' and v.status = 'published'
                        and v.deadline_at = (o.payload ->> 'deadline_at')::timestamptz);
  update public.outbox o set status = 'skipped', last_error = 'reminder consent withdrawn'
   where o.template = 'deadline_reminder' and o.status = 'pending' and o.member_id is not null
     and not coalesce((select k.granted from public.consent k where k.subject_type = 'member' and k.subject_id = o.member_id
                       and k.purpose = 'reminder_email' order by k.at desc, k.id desc limit 1), false);

  insert into public.outbox(channel, priority, recipient, member_id, template, payload, dedupe_key)
  select 'email', 'P1', u.email, s.member_id, 'deadline_reminder',
         jsonb_build_object('cycle_id', s.cycle_id, 'days', x.d, 'deadline_at', v.doc -> 'deadline_at', 'version_id', v.version_id),
         'rem:' || s.member_id || ':' || s.cycle_id || ':' || x.d || ':' || floor(extract(epoch from v.deadline_at))::bigint
  from public.save s
  join public.v_public_cycle v on v.cycle_id = s.cycle_id and v.status = 'published' and v.deadline_at is not null
  join auth.users u on u.id = s.member_id
  cross join lateral (select min(d) as d from unnest(s.remind_days) d where p_now >= v.deadline_at - make_interval(days => d)) x
  where x.d is not null and p_now < v.deadline_at
    and not (p_now >= v.deadline_at - make_interval(days => x.d) + interval '24 hours'          -- stale window ...
             and exists (select 1 from unnest(s.remind_days) y                                -- ... and the next one opens
                          where y < x.d and p_now >= v.deadline_at - make_interval(days => y) - interval '24 hours'))   -- within 24 h
    and coalesce((select k.granted from public.consent k where k.subject_type = 'member' and k.subject_id = s.member_id
                  and k.purpose = 'reminder_email' order by k.at desc, k.id desc limit 1), false)   -- latest decision wins
  -- LOG-41. Restore only an unsent reminder cancelled for a temporary
  -- listing change. Never revive opt-outs, suppression or uncertain sends.
  on conflict (dedupe_key) do update
     set status = 'pending', payload = excluded.payload, recipient = excluded.recipient,
         last_error = null, claimed_at = null, next_attempt_at = now()
   where outbox.status = 'skipped' and outbox.template = 'deadline_reminder'
     and outbox.member_id = excluded.member_id and outbox.handed_at is null and outbox.sent_at is null
     and outbox.last_error in ('deadline changed or listing no longer published',
       'skip: cycle is quarantined', 'skip: cycle is withdrawn', 'skip: cycle is closed',
       'skip: deadline changed since planning', 'skip: listing has no deadline');
  get diagnostics n = row_count; return n;
end $$;
