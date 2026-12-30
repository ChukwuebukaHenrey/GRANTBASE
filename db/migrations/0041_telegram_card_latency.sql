-- Timestamp the first accepted ready-card delivery, in the same transaction
-- as its lease receipt. Older rows stay unmeasured. Scheduled leads have no
-- Telegram update_id and must never enter the owner-paste denominator.
alter table app.telegram_intake add column approval_card_at timestamptz;

create or replace function public.finish_telegram_intake(p_chat_hash text,p_id uuid,p_lease uuid,p_ok boolean,p_reason text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not app.scholarship_admin_active(p_chat_hash) or p_ok is null then return false; end if;
  update app.telegram_intake set lease=null,
    next_at=case when p_ok then now() else now()+make_interval(secs=>attempts*10) end,
    status=case when p_ok and task='queued' then 'held' else status end,
    reason=case when p_ok and task='queued' then p_reason else reason end,
    approval_card_at=case when p_ok and task='pending' and update_id is not null and approval_card_at is null
      then clock_timestamp() else approval_card_at end,
    notified=case when p_ok and task<>'queued' then task else notified end
    where id=p_id and chat_hash=p_chat_hash and lease=p_lease and next_at>now()
      and (not p_ok or (task='queued' and length(trim(p_reason))>0) or (task<>'queued' and p_reason is null));
  return found;
end $$;

create view app.telegram_card_latency as
  select (sent_at at time zone 'Africa/Lagos')::date as day, count(*) as pasted_links,
    count(*) filter (where status='held') as held,
    count(*) filter (where status='duplicate') as duplicates,
    count(*) filter (where approval_card_at is not null and approval_card_at < sent_at) as clock_skew,
    count(*) filter (where approval_card_at >= sent_at) as measured,
    count(*) filter (where approval_card_at >= sent_at and approval_card_at < sent_at + interval '120 seconds') as under_120s,
    max(extract(epoch from approval_card_at-sent_at)) filter (where approval_card_at >= sent_at) as worst_seconds
  from app.telegram_intake
  where update_id is not null and sent_at > now()-interval '14 days'
  group by 1;
revoke all on app.telegram_card_latency from public,anon,authenticated,service_role;
