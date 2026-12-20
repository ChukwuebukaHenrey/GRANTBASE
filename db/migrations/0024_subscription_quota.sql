-- GB-F-059: quota identity follows the Gmail mailbox, while delivery, consent
-- and unsubscribe tokens continue to use the submitted address.
create or replace function app.subscribe_mailbox_hash(p_email text) returns text
language sql immutable strict set search_path = pg_catalog, pg_temp as $$
  select app.sha256_hex(case
    when address ~ '^[a-z0-9.]+([+][^@]*)?@(gmail|googlemail)[.]com$' then
      replace(split_part(split_part(address, '@', 1), '+', 1), '.', '') || '@gmail.com'
    else address end)
  from (select lower(trim(p_email)) as address) normalized
$$;

revoke execute on function app.subscribe_mailbox_hash(text) from public, anon, authenticated, service_role;

-- Preserve the recorded quota for recent addresses already known to the
-- subscriber or confirmation queue. Older logs and addresses already removed
-- from both are hashes only. They expire under the existing retention rule.
with addresses as (
  select lower(trim(email)) as address from public.subscriber
  union
  select lower(trim(recipient)) from public.outbox
  where template = 'subscribe_confirm' and recipient is not null and created_at > now() - interval '7 days'
), mailboxes as (
  select app.sha256_hex(address) as exact_hash, app.subscribe_mailbox_hash(address) as quota_hash
  from addresses where address ~ '@(gmail|googlemail)[.]com$'
)
update public.subscribe_request_log l set email_hash = m.quota_hash
from mailboxes m
where l.email_hash = m.exact_hash and m.exact_hash <> m.quota_hash
  and l.at > now() - interval '7 days';

comment on column public.subscribe_request_log.email_hash is 'Hashed confirmation quota mailbox. Gmail and Googlemail aliases share one hash.';

-- Keep the public RPC signature, service grant and exact-address workflow.
-- Serialize quota checks for the same mailbox or client network before
-- counting queued confirmations. The Worker hashes the IPv6 /64 prefix.
create or replace function public.subscribe_request(p_email text, p_purposes text[], p_text_version text, p_ip_hash text,
                                                    p_confirm_token text, p_unsubscribe_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.subscriber; e text := lower(trim(p_email)); eh text := app.subscribe_mailbox_hash(e);
        addr_day int; addr_week int; net_day int; allowed boolean;
begin
  if exists (select 1 from public.suppression where email = e) then return jsonb_build_object('status', 'suppressed'); end if;
  select * into s from public.subscriber where email = e for update;
  if found and s.status = 'active' then return jsonb_build_object('status', 'already_active'); end if;

  perform pg_advisory_xact_lock(hashtextextended('subscribe:' || eh, 0));
  if p_ip_hash is not null then
    perform pg_advisory_xact_lock(hashtextextended('subscribe network:' || p_ip_hash, 0));
  end if;
  select count(*) filter (where at > now() - interval '24 hours'), count(*) into addr_day, addr_week
    from public.subscribe_request_log where email_hash = eh and queued and at > now() - interval '7 days';
  select count(*) into net_day from public.subscribe_request_log
   where p_ip_hash is not null and ip_hash = p_ip_hash and queued and at > now() - interval '24 hours';
  allowed := addr_day = 0 and addr_week < 3 and net_day < 10;
  if allowed then
    allowed := public.consume_quota('confirm_mail', app.confirm_daily_cap(), (now() at time zone 'Africa/Lagos')::date);
  end if;
  insert into public.subscribe_request_log(email_hash, ip_hash, queued) values (eh, p_ip_hash, allowed);
  if not allowed then return jsonb_build_object('status', 'pending_confirmation'); end if;

  insert into public.subscriber(email, status, confirm_token_hash, unsubscribe_token_hash, confirm_requested_at,
                                pending_purposes, pending_text_version, pending_ip_hash)
  values (e, 'pending', app.sha256_hex(p_confirm_token), app.sha256_hex(p_unsubscribe_token), now(), p_purposes, p_text_version, p_ip_hash)
  on conflict (email) do update set status = 'pending', confirm_token_hash = excluded.confirm_token_hash,
       unsubscribe_token_hash = excluded.unsubscribe_token_hash, confirm_requested_at = now(), confirm_sent_at = null,
       pending_purposes = excluded.pending_purposes, pending_text_version = excluded.pending_text_version,
       pending_ip_hash = excluded.pending_ip_hash
  returning * into s;
  -- A newer eligible request supersedes the older unsent confirmation for that exact address.
  update public.outbox set status = 'skipped', last_error = 'superseded by a newer confirmation request'
   where template = 'subscribe_confirm' and status = 'pending' and payload ->> 'subscriber_id' = s.id::text;
  insert into public.outbox(channel, priority, recipient, template, payload, dedupe_key)
  values ('email', 'P0', e, 'subscribe_confirm', jsonb_build_object('subscriber_id', s.id),
          'confirm:' || s.id || ':' || to_char(clock_timestamp() at time zone 'UTC', 'YYYYMMDDHH24MISSUS'))
  on conflict (dedupe_key) do nothing;
  return jsonb_build_object('status', 'pending_confirmation');
end $$;
