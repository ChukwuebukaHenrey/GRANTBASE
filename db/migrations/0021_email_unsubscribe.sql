-- Brevo's transactional "unsubscribed" event identifies an address, not a
-- Grantbase mailing list. Withdraw optional email only. A bounce is a different
-- signal: it must not be created (or cleared) by consent changes.
-- auth.users is private. Keep that lookup inside a service-only private routine.
create or replace function app.apply_email_unsubscribe(p_email text, p_event_at timestamptz)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  address text := lower(btrim(p_email));
  sub public.subscriber;
  member_uuid uuid;
  decision public.consent;
  changed boolean := false;
  -- Brevo reports UTC event time at second precision. An opt-out wins ties.
  cutoff timestamptz := date_trunc('second', p_event_at) + interval '1 second';
begin
  if address is null or address !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or p_event_at is null or p_event_at <= timestamptz 'epoch'
     or p_event_at > clock_timestamp() + interval '5 minutes' then
    raise exception 'Invalid email unsubscribe event' using errcode = '22023';
  end if;

  -- Lock the same row as confirmation and link-based unsubscribe. A later
  -- signup/confirmation supersedes a delayed provider notification.
  select * into sub from public.subscriber where email = address for update;
  if found and greatest(sub.confirmed_at, sub.confirm_requested_at, sub.created_at) < cutoff then
    insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source)
      values ('subscriber', sub.id, 'digest_email', false, 'unsubscribe', 'brevo_webhook');
    if (select k.granted from public.consent k where k.subject_type = 'subscriber'
          and k.subject_id = sub.id and k.purpose = 'marketing_partner'
          order by k.at desc, k.id desc limit 1) then
      insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source)
        values ('subscriber', sub.id, 'marketing_partner', false, 'unsubscribe', 'brevo_webhook');
    end if;
    update public.outbox o set status = 'skipped', last_error = 'unsubscribed', recipient = null, member_id = null, payload = '{}'
      where o.channel = 'email' and lower(o.recipient) = address
        and (o.priority in ('P3','P4') or o.template = 'subscribe_confirm')
        and o.status in ('pending','sending') and o.handed_at is null;
    insert into public.marketing_optout(email_hash, unsubscribe_token_hash)
      values (app.sha256_hex(address), sub.unsubscribe_token_hash)
      on conflict (email_hash) do update set unsubscribe_token_hash = excluded.unsubscribe_token_hash, at = now();
    delete from public.subscriber where id = sub.id;
    changed := true;
  end if;

  -- Members need not be digest subscribers. Serialize duplicate callbacks
  -- before reading the latest reminder choice. Never modify saves or Auth.
  for member_uuid in
    select m.id from public.member m join auth.users u on u.id = m.id
      where lower(u.email) = address and m.deleted_at is null
      order by m.id for update of m
  loop
    select * into decision from public.consent k
      where k.subject_type = 'member' and k.subject_id = member_uuid and k.purpose = 'reminder_email'
      order by k.at desc, k.id desc limit 1;
    if found and decision.granted and decision.at < cutoff then
      insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source, at)
        values ('member', member_uuid, 'reminder_email', false, 'unsubscribe', 'brevo_webhook',
                greatest(decision.at, least(p_event_at, now())));
      update public.outbox o set status = 'skipped', last_error = 'reminder consent withdrawn',
             recipient = null, member_id = null, payload = '{}'
        where o.channel = 'email' and o.member_id = member_uuid and lower(o.recipient) = address
          and o.template = 'deadline_reminder' and o.status in ('pending','sending') and o.handed_at is null;
      changed := true;
    end if;
  end loop;
  return changed;
end $$;

create or replace function public.record_email_unsubscribe(p_email text, p_event_at timestamptz)
returns boolean language sql security invoker set search_path = pg_catalog, pg_temp as $$
  select app.apply_email_unsubscribe(p_email, p_event_at)
$$;

revoke all on function app.apply_email_unsubscribe(text,timestamptz),
  public.record_email_unsubscribe(text,timestamptz) from public, anon, authenticated;
grant execute on function app.apply_email_unsubscribe(text,timestamptz),
  public.record_email_unsubscribe(text,timestamptz) to service_role;

-- Account settings and provider notifications must wait on the same member
-- lock, even when the first reminder grant has not committed yet. Keep the
-- existing signature and grants. An in-flight provider send is irreversible.
create or replace function public.set_reminder_consent(p_granted boolean, p_text_version text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare me uuid := auth.uid();
begin
  perform 1 from public.member where id = me for update;
  if not found then
    raise exception 'GB030 member sign-in required' using errcode = '42501';
  end if;
  insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source)
  values ('member', me, 'reminder_email', p_granted, p_text_version, 'account_settings');
  if not p_granted then
    update public.outbox set status = 'skipped', last_error = 'reminder consent withdrawn'
      where member_id = me and template = 'deadline_reminder' and status in ('pending','sending') and handed_at is null;
  end if;
end $$;
