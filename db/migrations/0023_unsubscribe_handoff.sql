-- A digest-link withdrawal cancels subscriber email only until handoff.
-- Afterwards the provider may already have accepted it. Remove delivery data
-- but keep the state, timestamps and attempts needed to reconcile by row ID.
-- CREATE OR REPLACE preserves the existing service-only grants.
create or replace function public.unsubscribe(p_token text) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.subscriber; th text := app.sha256_hex(p_token);
begin
  select * into s from public.subscriber where unsubscribe_token_hash = th for update;
  if not found then
    return case when exists (select 1 from public.marketing_optout where unsubscribe_token_hash = th)
                then 'unsubscribed' else 'invalid' end;
  end if;
  insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source)
  values ('subscriber', s.id, 'digest_email', false, 'unsubscribe', 'unsubscribe_link');

  update public.outbox o
     set status = case when o.handed_at is null then 'skipped' else o.status end,
         last_error = case when o.handed_at is null then 'unsubscribed' else o.last_error end,
         recipient = null, payload = '{}', member_id = null
   where o.channel = 'email' and lower(o.recipient) = s.email
     and o.status in ('pending','sending')
     and (o.priority in ('P3','P4') or o.template = 'subscribe_confirm');

  insert into public.marketing_optout(email_hash, unsubscribe_token_hash)
  values (app.sha256_hex(s.email), th)
  on conflict (email_hash) do update set unsubscribe_token_hash = excluded.unsubscribe_token_hash, at = now();
  delete from public.subscriber where id = s.id;
  return 'unsubscribed';
end $$;

-- As in 0018, an uncertain provider response remains a dead letter that a
-- late success can resolve. Only a definite rejection ends a withdrawn send.
create or replace function public.outbox_complete(p_id bigint, p_ok boolean, p_error text default null) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare a int; handed_email boolean; withdrawn boolean;
begin
  if p_ok then
    update public.outbox set status = 'sent', sent_at = now(), last_error = null, payload = payload - 'token'
     where id = p_id and (status = 'sending' or (status = 'dead' and last_error like 'delivery unknown%'));
    return case when found then 'sent' else 'ignored' end;
  end if;
  select attempts, channel = 'email' and handed_at is not null,
         recipient is null and (priority in ('P3','P4') or template = 'subscribe_confirm')
    into a, handed_email, withdrawn
    from public.outbox where id = p_id and status = 'sending' for update;
  if not found then return 'ignored'; end if;
  if handed_email and coalesce(p_error, '') !~ '^brevo [45][0-9]{2}$' then
    update public.outbox set status = 'dead', last_error = 'delivery unknown: provider response lost',
           payload = payload - 'token' where id = p_id;
    return 'dead';
  end if;
  if handed_email and withdrawn then
    update public.outbox set status = 'skipped', last_error = 'unsubscribed' where id = p_id;
    return 'skipped';
  end if;
  if a >= 5 then
    update public.outbox set status = 'dead', last_error = p_error, payload = payload - 'token' where id = p_id; return 'dead';
  end if;
  update public.outbox set status = 'pending', last_error = p_error, payload = payload - 'token', handed_at = null,
         next_attempt_at = now() + make_interval(mins => power(2, a)::int)   -- 2, 4, 8, 16 minutes
   where id = p_id;
  return 'retry';
end $$;
