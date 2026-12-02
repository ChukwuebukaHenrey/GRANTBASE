-- 0008 · Lifecycle, notifications and privacy remediation (Team I, task R2b).
-- Findings: GB-F-013 (LOG-01, LOG-22, SEC-10a calendar), GB-F-016 (SEC-04, LOG-13), GB-F-017 (SEC-06), GB-F-018 (SEC-12),
-- GB-F-020 (LOG-11, LOG-12, LOG-18, LOG-20, LOG-23), GB-F-025 (LOG-17), GB-F-027 (SEC-09, SEC-19, I11),
-- GB-F-028 SQL part (LOG-19), GB-F-029 (LOG-24). Evidence: docs/audit/AUDIT-LOGIC.md, docs/audit/AUDIT-SECURITY.md.
-- Tests: db/test/60_lifecycle.sql. Prose: docs/07-notifications.md, docs/02-database.md (retention, notifications).
--
-- Applies on top of 0007_integrity.sql. It redefines NO 0007 function (publish_cycle, go_resolve, consume_quota,
-- pending_versions, guard_cycle_transition, cycle_is_public, ...). Status changes go through app.set_status() inside
-- SECURITY DEFINER functions, so 0007's transition table and trusted-writer rule apply unchanged.
-- New error code: GB050 (a version whose deadline has already passed). GB051-GB059 are reserved for this area.
-- Every function created here is revoked from public/anon/authenticated; only outbox_overview() and
-- outbox_dead_letters() are granted to authenticated (staff-only, redacted; see db/test/50_integrity.sql I40a).

-- ================================================================ schema additions
alter table public.outbox add column if not exists handed_at timestamptz;          -- set by outbox_handoff() just before the provider call
alter table public.report add column if not exists cleared_at timestamptz;         -- set when an admin releases a quarantine
alter table public.subscriber add column if not exists confirm_requested_at timestamptz;
alter table public.subscriber add column if not exists confirm_sent_at timestamptz;
alter table public.subscriber add column if not exists pending_purposes text[];     -- consent is written at confirmation (SEC-19)
alter table public.subscriber add column if not exists pending_text_version text;
alter table public.subscriber add column if not exists pending_ip_hash text;
alter table public.payment add column if not exists currency text not null default 'NGN';
alter table public.payment add column if not exists review_reason text;            -- non-null: not counted, an admin must look

-- After unsubscribing only a hash of the address is kept (docs/legal/privacy.md "How long we keep it"), so a repeated
-- click on an old unsubscribe link still answers "unsubscribed". Service only.
create table if not exists public.marketing_optout (
  email_hash text primary key,                       -- sha256(lower(email))
  unsubscribe_token_hash text,
  at timestamptz not null default now());
create index if not exists marketing_optout_token_idx on public.marketing_optout (unsubscribe_token_hash);

-- Subscribe attempts, for the per-address and per-network limits (SEC-12). Hashes only; purged after 7 days.
create table if not exists public.subscribe_request_log (
  id bigserial primary key,
  email_hash text not null, ip_hash text, queued boolean not null, at timestamptz not null default now());
create index if not exists subscribe_log_email_idx on public.subscribe_request_log (email_hash, at desc);
create index if not exists subscribe_log_ip_idx on public.subscribe_request_log (ip_hash, at desc);

alter table public.marketing_optout enable row level security;          -- no policies: service only
alter table public.subscribe_request_log enable row level security;
revoke all on public.marketing_optout, public.subscribe_request_log from public, anon, authenticated;
revoke all on sequence public.subscribe_request_log_id_seq from public, anon, authenticated;
grant all on public.marketing_optout, public.subscribe_request_log to service_role;
grant usage, select on sequence public.subscribe_request_log_id_seq to service_role;

create index if not exists outbox_template_status_idx on public.outbox (template, status);
create index if not exists report_cycle_open_idx on public.report (cycle_id, created_at) where status = 'open' and cleared_at is null;

-- ================================================================ helpers
create or replace function app.random_token() returns text language sql volatile as $$
  -- 22 url-safe characters (132 bits) from two gen_random_uuid() values (pg_strong_random)
  select left(translate(encode(sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())), 'base64'), '+/', '-_'), 22) $$;

-- Confirmation emails per Lagos day, across all addresses (SEC-12). Per environment:
--   alter database postgres set app.confirm_daily_cap = '100';
create or replace function app.confirm_daily_cap() returns int language sql stable as $$
  select coalesce(nullif(current_setting('app.confirm_daily_cap', true), '')::int, 100) $$;

-- ================================================================ GB-F-013: publishing a past deadline (LOG-22b)
-- Backstop on the snapshot itself, so it holds whatever publish_cycle() looks like (0007 today, 0009 later): a version
-- whose deadline has already passed is refused, rolling or not. A closed listing stays closed; its last snapshot remains
-- the record. An extension is published by correcting the deadline first.
create or replace function app.guard_version_deadline() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if (new.snapshot ->> 'deadline_at') is not null and (new.snapshot ->> 'deadline_at')::timestamptz <= now() then
    raise exception 'GB050 the deadline (%) has already passed; correct it from the official page or leave the listing closed',
      new.snapshot ->> 'deadline_at' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists publication_version_deadline_guard on public.publication_version;
create trigger publication_version_deadline_guard before insert on public.publication_version
  for each row execute function app.guard_version_deadline();

-- ================================================================ GB-F-013: expiry reads the approved snapshot (LOG-01, LOG-22)
-- Closes every published cycle whose APPROVED deadline has passed, rolling cycles with a final date included. An
-- unpublished edit to cycle.deadline_at changes nothing here until it is published. Archiving 30 days after close also
-- uses the approved deadline (the live row is only a fallback for cycles that were never published).
create or replace function public.expire_cycles(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare closed int := 0; archived int := 0; r record;
begin
  for r in select v.cycle_id from public.v_public_cycle v where v.status = 'published' and v.deadline_at < p_now loop
    perform app.set_status(r.cycle_id, 'closed'); closed := closed + 1;
  end loop;
  for r in select c.id from public.cycle c
            where c.status in ('closed','withdrawn')
              and coalesce((select (pv.snapshot ->> 'deadline_at')::timestamptz from public.publication_version pv
                             where pv.cycle_id = c.id order by pv.id desc limit 1), c.deadline_at, c.updated_at) < p_now - interval '30 days' loop
    perform app.set_status(r.id, 'archived'); archived := archived + 1;
  end loop;
  if closed > 0 then perform app.enqueue_build('expiry'); end if;
  return jsonb_build_object('closed', closed, 'archived', archived);
end $$;

-- ================================================================ GB-F-013 / GB-F-020: reminders (LOG-01c, LOG-11, LOG-12, I11)
-- * Timing comes from the approved snapshot (v_public_cycle), never the editable row.
-- * Per save, only the SMALLEST offset whose window has opened is planned, so a late save never queues 7d + 2d at once.
--   If that window opened more than 24 h ago and the next smaller offset opens within 24 h, nothing is planned now
--   (the smaller one follows): a save 3 days out with {7,2} gets the 2-day reminder only, a save 4 days out gets both,
--   a day apart. With no smaller offset left, the late reminder is still sent (a save 5 h out gets exactly one).
--   The copy is computed from the real time left at send time.
-- * The dedupe key carries the approved deadline (epoch): a published correction re-plans. Pending reminders whose
--   deadline no longer matches the snapshot, whose cycle is no longer published, or whose member withdrew consent are
--   cancelled here.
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
  on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count; return n;
end $$;

-- Turning reminders off cancels what is already queued, including a claimed row not yet handed to the provider (I11).
create or replace function public.set_reminder_consent(p_granted boolean, p_text_version text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then return; end if;
  insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source)
  values ('member', auth.uid(), 'reminder_email', p_granted, p_text_version, 'account_settings');
  if not p_granted then
    update public.outbox set status = 'skipped', last_error = 'reminder consent withdrawn'
     where member_id = auth.uid() and template = 'deadline_reminder' and status in ('pending','sending');
  end if;
end $$;

-- ================================================================ GB-F-013: calendar feed reads the snapshot (LOG-01d, SEC-10a)
create or replace function public.calendar_feed(p_token text) returns table(title text, label text, deadline_at timestamptz, deadline_tz text, url text)
language sql stable security definer set search_path = public, pg_temp as $$
  select v.doc ->> 'programme_name', v.doc ->> 'label', v.deadline_at, coalesce(v.doc ->> 'deadline_tz', 'Africa/Lagos'),
         app.site_origin() || '/p/' || v.programme_slug
  from public.calendar_token t
  join public.save s on s.member_id = t.member_id
  join public.v_public_cycle v on v.cycle_id = s.cycle_id
  where t.token_hash = app.sha256_hex(p_token) and t.revoked_at is null $$;

-- ================================================================ GB-F-020: a second withdrawal is told (LOG-18)
-- withdraw_cycle() passes the constant version 'w'. A withdrawal notice now belongs to the approved version the savers
-- last saw: withdraw -> reinstate -> republish -> withdraw notifies again, while a repeated click on "withdraw" (or a
-- withdraw of a cycle that was never republished in between) does not. Other kinds are unchanged.
create or replace function app.notify_savers(p_cycle uuid, p_kind text, p_version text) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int; v text := p_version;
begin
  if p_kind = 'withdrawn' and p_version = 'w' then
    v := 'w' || coalesce((select max(pv.id) from public.publication_version pv where pv.cycle_id = p_cycle), 0)::text;
  end if;
  insert into public.outbox(channel, priority, recipient, member_id, template, payload, dedupe_key)
  select 'email', 'P1', u.email, s.member_id, 'cycle_' || p_kind,
         jsonb_build_object('cycle_id', p_cycle), p_kind || ':' || s.member_id || ':' || p_cycle || ':' || v
  from public.save s join auth.users u on u.id = s.member_id
  where s.cycle_id = p_cycle
  on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count; return n;
end $$;

-- ================================================================ GB-F-016: report-based quarantine (SEC-04, LOG-13)
-- Automatic quarantine needs two OPEN, not-yet-cleared reports of type 'scam' from different reporter hashes made on the
-- same UTC day. The Worker's reporter hash is HMAC(ip, secret, UTC date), so within one UTC day different hashes mean
-- different networks, while one person on two days (two hashes) is not two people. Other report types go to the editor
-- queue only. When an admin takes a cycle out of quarantine (publish or reinstate), its open reports are marked cleared:
-- they stay open for triage but no longer count, so one new report cannot re-quarantine the listing.
create or replace function public.submit_report(p_cycle uuid, p_field text, p_note text, p_reporter_hash text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare quarantined boolean := false; independent boolean;
begin
  if not exists (select 1 from public.cycle where id = p_cycle) then return jsonb_build_object('status', 'unknown_cycle'); end if;
  if exists (select 1 from public.report where cycle_id = p_cycle and reporter_hash = p_reporter_hash and status = 'open') then
    return jsonb_build_object('status', 'duplicate');
  end if;
  insert into public.report(cycle_id, field, note, reporter_hash) values (p_cycle, p_field, p_note, p_reporter_hash);
  select exists (select 1 from public.report a join public.report b
                  on b.cycle_id = a.cycle_id and a.reporter_hash < b.reporter_hash
                 and (a.created_at at time zone 'UTC')::date = (b.created_at at time zone 'UTC')::date
                 where a.cycle_id = p_cycle
                   and a.status = 'open' and a.cleared_at is null and a.field = 'scam'
                   and b.status = 'open' and b.cleared_at is null and b.field = 'scam')
    into independent;
  if independent and (select status from public.cycle where id = p_cycle) = 'published' then
    insert into public.edge_blocklist(cycle_id, reason) values (p_cycle, 'reports:scam') on conflict (cycle_id) do nothing;
    perform app.set_status(p_cycle, 'quarantined');
    perform app.enqueue_build('quarantine ' || p_cycle);
    quarantined := true;
  end if;
  return jsonb_build_object('status', 'received', 'quarantined', quarantined);
end $$;

create or replace function app.clear_reports_on_release() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.report set cleared_at = now() where cycle_id = new.id and status = 'open' and cleared_at is null;
  return null;
end $$;
drop trigger if exists cycle_reports_release on public.cycle;
create trigger cycle_reports_release after update of status on public.cycle for each row
  when (old.status = 'quarantined' and new.status is distinct from 'quarantined')
  execute function app.clear_reports_on_release();

-- ================================================================ GB-F-018 / GB-F-027: subscriptions and consent (SEC-12, SEC-19)
-- Limits (the Worker answers every outcome identically, so nothing reveals whether an address is known):
--   per address: at most 1 confirmation per 24 h and 3 per 7 days; per network hash: 10 per 24 h;
--   all addresses: app.confirm_daily_cap() per Lagos day (default 100), so P1 mail keeps most of the provider cap.
-- No consent row is written here: the request is held on the subscriber row and becomes consent at confirmation.
-- The raw confirmation token never rests in the outbox; outbox_claim() issues it at send time (p_confirm_token is kept
-- for signature compatibility; its hash only works until the email is actually sent).
create or replace function public.subscribe_request(p_email text, p_purposes text[], p_text_version text, p_ip_hash text,
                                                    p_confirm_token text, p_unsubscribe_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.subscriber; e text := lower(trim(p_email)); eh text := app.sha256_hex(lower(trim(p_email)));
        addr_day int; addr_week int; net_day int; allowed boolean;
begin
  if exists (select 1 from public.suppression where email = e) then return jsonb_build_object('status', 'suppressed'); end if;
  select * into s from public.subscriber where email = e for update;
  if found and s.status = 'active' then return jsonb_build_object('status', 'already_active'); end if;

  perform pg_advisory_xact_lock(hashtextextended('subscribe:' || eh, 0));        -- concurrent requests for one address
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
  -- an older unsent confirmation for the same address is superseded (only the latest link will work)
  update public.outbox set status = 'skipped', last_error = 'superseded by a newer confirmation request'
   where template = 'subscribe_confirm' and status = 'pending' and payload ->> 'subscriber_id' = s.id::text;
  insert into public.outbox(channel, priority, recipient, template, payload, dedupe_key)
  values ('email', 'P0', e, 'subscribe_confirm', jsonb_build_object('subscriber_id', s.id),
          'confirm:' || s.id || ':' || to_char(clock_timestamp() at time zone 'UTC', 'YYYYMMDDHH24MISSUS'))
  on conflict (dedupe_key) do nothing;
  return jsonb_build_object('status', 'pending_confirmation');
end $$;

-- Confirmation records the consent (granted, source 'double_opt_in', the request's wording version and network hash),
-- timestamped now. Links expire 7 days after the email was sent, as the email says.
create or replace function public.subscribe_confirm(p_token text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.subscriber; purpose text;
begin
  select * into s from public.subscriber
   where confirm_token_hash = app.sha256_hex(p_token) and status = 'pending'
     and coalesce(confirm_sent_at, confirm_requested_at, created_at) > now() - interval '7 days'
   for update;
  if not found then return 'invalid_or_used'; end if;
  foreach purpose in array coalesce(s.pending_purposes, array['digest_email']) loop
    insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source, ip_hash)
    values ('subscriber', s.id, purpose, true, coalesce(s.pending_text_version, 'unknown'), 'double_opt_in', s.pending_ip_hash);
  end loop;
  update public.subscriber set status = 'active', confirmed_at = now(), confirm_token_hash = null,
         pending_purposes = null, pending_text_version = null, pending_ip_hash = null
   where id = s.id;
  delete from public.marketing_optout where email_hash = app.sha256_hex(s.email);
  return 'active';
end $$;

-- Unsubscribing records the withdrawal, cancels queued subscriber mail (also a claimed row not yet handed off), deletes
-- the subscriber row and keeps only a hash of the address. Repeating an old link still answers 'unsubscribed'.
create or replace function public.unsubscribe(p_token text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.subscriber; th text := app.sha256_hex(p_token);
begin
  select * into s from public.subscriber where unsubscribe_token_hash = th for update;
  if not found then
    return case when exists (select 1 from public.marketing_optout where unsubscribe_token_hash = th) then 'unsubscribed' else 'invalid' end;
  end if;
  insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source)
  values ('subscriber', s.id, 'digest_email', false, 'unsubscribe', 'unsubscribe_link');
  update public.outbox set status = 'skipped', last_error = 'unsubscribed', recipient = null, payload = '{}'
   where lower(recipient) = s.email and status in ('pending','sending') and priority in ('P0','P3','P4') and member_id is null;
  insert into public.marketing_optout(email_hash, unsubscribe_token_hash) values (app.sha256_hex(s.email), th)
  on conflict (email_hash) do update set unsubscribe_token_hash = excluded.unsubscribe_token_hash, at = now();
  delete from public.subscriber where id = s.id;
  return 'unsubscribed';
end $$;

-- The email webhook passes provider event names (hard_bounce, spam, invalid_email, blocked, complaint); map them onto
-- the reasons suppression.reason accepts (an unmapped name used to violate its CHECK and fail the webhook forever).
create or replace function public.record_bounce(p_email text, p_reason text) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.suppression(email, reason)
  values (lower(trim(p_email)), case when p_reason in ('spam','complaint') then 'complaint'
                                     when p_reason = 'manual' then 'manual' else 'hard_bounce' end)
  on conflict (email) do nothing;
  update public.subscriber set status = 'suppressed' where email = lower(trim(p_email)) $$;

-- ================================================================ GB-F-017 / GB-F-018 / GB-F-020: outbox (SEC-06, SEC-12, LOG-23)
-- Claims as before (P0/P1 may use all remaining quota, P2-P4 keep the reserve, SKIP LOCKED), with two changes:
-- * within the urgent tier, safety mail (P1: reminders, withdrawal warnings) is claimed before subscribe confirmations,
--   so a confirmation flood can never starve it (SEC-12); other P0 mail still comes first.
-- * a claimed subscribe_confirm row gets a fresh one-time token here; only its hash is stored (on the subscriber), the
--   raw token travels in the returned row and never rests in the outbox (SEC-06).
create or replace function public.outbox_claim(p_channel text, p_remaining int, p_reserve int, p_limit int default 100)
returns setof public.outbox language plpgsql security definer set search_path = public, pg_temp as $$
declare n_high int; r record; tok text;
begin
  update public.outbox o set status = 'skipped', last_error = 'suppressed'
   where o.status = 'pending' and o.channel = 'email' and o.priority <> 'P0'
     and exists (select 1 from public.suppression s where s.email = lower(o.recipient));
  update public.outbox o set status = 'skipped', last_error = 'not an active subscriber'
   where o.status = 'pending' and o.channel = 'email' and o.priority in ('P3','P4') and o.member_id is null
     and not exists (select 1 from public.subscriber s where s.email = lower(o.recipient) and s.status = 'active');

  create temporary table if not exists _gb_claimed (id bigint, token text) on commit drop;
  delete from _gb_claimed;
  with picked as (
    select id from public.outbox
     where status = 'pending' and channel = p_channel and next_attempt_at <= now() and priority in ('P0','P1')
     order by case when priority = 'P0' and template <> 'subscribe_confirm' then 0 when priority = 'P1' then 1 else 2 end, created_at
     limit greatest(0, least(p_limit, p_remaining))
     for update skip locked)
  insert into _gb_claimed(id) select id from picked;
  select count(*) into n_high from _gb_claimed;
  with picked as (
    select id from public.outbox
     where status = 'pending' and channel = p_channel and next_attempt_at <= now() and priority in ('P2','P3','P4')
     order by priority, created_at limit greatest(0, least(p_limit - n_high, p_remaining - n_high - p_reserve))
     for update skip locked)
  insert into _gb_claimed(id) select id from picked;

  update public.outbox o set status = 'sending', attempts = attempts + 1, claimed_at = now(), handed_at = null,
         payload = o.payload - 'token'
    from _gb_claimed c where o.id = c.id;

  for r in select o.id, o.payload, o.recipient from public.outbox o join _gb_claimed c on c.id = o.id
            where o.template = 'subscribe_confirm' loop
    tok := app.random_token();
    update public.subscriber s set confirm_token_hash = app.sha256_hex(tok), confirm_sent_at = now()
     where s.status = 'pending'
       and (s.id::text = r.payload ->> 'subscriber_id' or (r.payload ->> 'subscriber_id' is null and s.email = lower(r.recipient)));
    if found then
      update _gb_claimed set token = tok where id = r.id;
    else
      update public.outbox set status = 'skipped', last_error = 'subscriber no longer pending' where id = r.id;
      delete from _gb_claimed where id = r.id;
    end if;
  end loop;

  return query
    select (case when c.token is null then o
                 else jsonb_populate_record(o, jsonb_build_object('payload', o.payload || jsonb_build_object('token', c.token))) end).*
    from public.outbox o join _gb_claimed c on c.id = o.id;
end $$;

-- The dispatcher calls this immediately before handing a message to the provider. false = do not send: the row was
-- cancelled meanwhile (account deleted, consent withdrawn, unsubscribed, superseded) or reclaimed by recovery.
create or replace function public.outbox_handoff(p_id bigint) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.outbox set handed_at = now()
   where id = p_id and status = 'sending' and handed_at is null and (channel <> 'email' or recipient is not null);
  return found;
end $$;

-- Completion is idempotent: success applies to a row still 'sending' (or one dead-lettered as "delivery unknown", which a
-- late success report resolves); a failure applies only to a row still 'sending', so a late failure report can never
-- un-send a sent row or resurrect a cancelled one.
create or replace function public.outbox_complete(p_id bigint, p_ok boolean, p_error text default null) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare a int;
begin
  if p_ok then
    update public.outbox set status = 'sent', sent_at = now(), last_error = null, payload = payload - 'token'
     where id = p_id and (status = 'sending' or (status = 'dead' and last_error like 'delivery unknown%'));
    return case when found then 'sent' else 'ignored' end;
  end if;
  select attempts into a from public.outbox where id = p_id and status = 'sending' for update;
  if not found then return 'ignored'; end if;
  if a >= 5 then
    update public.outbox set status = 'dead', last_error = p_error, payload = payload - 'token' where id = p_id; return 'dead';
  end if;
  update public.outbox set status = 'pending', last_error = p_error, payload = payload - 'token', handed_at = null,
         next_attempt_at = now() + make_interval(mins => power(2, a)::int)   -- 2, 4, 8, 16 minutes
   where id = p_id;
  return 'retry';
end $$;

-- Rows stuck in 'sending' for 15 minutes (the dispatcher died or lost the completion call):
-- * never handed to the provider (handed_at is null): safe to send, so they go back to pending;
-- * handed to the provider: it may already have accepted the email, so it is NOT re-sent (no duplicate); it is
--   dead-lettered as "delivery unknown" for staff to check (outbox_dead_letters). A late success report resolves it.
-- Site builds are idempotent and are always re-queued.
create or replace function public.outbox_recover_stuck() returns int
language sql security definer set search_path = public, pg_temp as $$
  with b as (update public.outbox set status = 'pending', last_error = 'recovered after timeout (not handed to the provider)'
              where status = 'sending' and claimed_at < now() - interval '15 minutes'
                and (channel <> 'email' or handed_at is null) returning 1),
       e as (update public.outbox set status = 'dead', payload = payload - 'token',
                    last_error = 'delivery unknown: handed to the provider, completion lost; not re-sent'
              where status = 'sending' and channel = 'email' and handed_at is not null
                and claimed_at < now() - interval '15 minutes' returning 1)
  select ((select count(*) from b) + (select count(*) from e))::int $$;

-- Editors no longer read outbox rows (recipient addresses, payloads) or click rows (SEC-06). outbox keeps its table
-- grant with no policy, so a staff query returns no rows; click is not readable at all.
drop policy if exists staff_read on public.outbox;
drop policy if exists staff_read on public.click;
revoke select on public.click from authenticated;

-- What the console may show instead (staff): counts and dead letters, never addresses, member ids or payloads.
create or replace function public.outbox_overview() returns table(channel text, priority text, template text, status text, n bigint, oldest timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  return query select o.channel, o.priority, o.template, o.status, count(*), min(o.created_at)
                 from public.outbox o group by 1, 2, 3, 4 order by 1, 2, 3, 4;
end $$;
create or replace function public.outbox_dead_letters(p_limit int default 50)
returns table(id bigint, channel text, priority text, template text, attempts int, last_error text, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  return query select o.id, o.channel, o.priority, o.template, o.attempts, left(o.last_error, 200), o.created_at
                 from public.outbox o where o.status = 'dead' order by o.created_at desc limit least(greatest(p_limit, 1), 500);
end $$;

-- ================================================================ GB-F-027: deletion propagates (SEC-09, I11)
-- Every outbox row of the member loses its address, payload and member id at once; queued and claimed rows are
-- cancelled (outbox_handoff() then refuses to send a claimed one; outbox_complete() can't resurrect it).
create or replace function public.delete_me() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'GB030 sign in required' using errcode = '42501'; end if;
  update public.click set member_id = null where member_id = me;
  update public.outbox
     set status = case when status in ('pending','sending','failed') then 'skipped' else status end,
         last_error = case when status in ('pending','sending','failed') then 'account deleted' else last_error end,
         recipient = null, payload = '{}', member_id = null
   where member_id = me;
  update public.event set member_id = null where member_id = me;
  delete from auth.users where id = me;           -- cascades to member, profile, save, calendar_token
  -- consent rows are kept as evidence of what was agreed (subject_id only; docs/legal/privacy.md)
end $$;

-- ================================================================ GB-F-025: digest "New this week" (LOG-17)
-- New = FIRST approved in the last 7 days (a routine re-check is not new). An item closing within 7 days is listed only
-- under "Closing", so every item counts once toward the thin-week threshold.
create or replace function public.build_weekly_digest(p_now timestamptz default now(), p_min_items int default 5) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare new_ids jsonb; closing_ids jsonb; n int; wk text := to_char(p_now, 'IYYY-"W"IW');
begin
  select coalesce(jsonb_agg(v.cycle_id order by v.deadline_at), '[]') into closing_ids
    from public.v_public_cycle v where v.status = 'published' and v.deadline_at between p_now and p_now + interval '7 days';
  select coalesce(jsonb_agg(v.cycle_id order by f.first_at desc), '[]') into new_ids
    from public.v_public_cycle v
    cross join lateral (select min(pv.approved_at) as first_at from public.publication_version pv where pv.cycle_id = v.cycle_id) f
   where v.status = 'published' and f.first_at > p_now - interval '7 days' and f.first_at <= p_now
     and not (closing_ids ? v.cycle_id::text);
  if jsonb_array_length(new_ids) + jsonb_array_length(closing_ids) < p_min_items then return 0; end if;
  insert into public.outbox(channel, priority, recipient, template, payload, dedupe_key)
  select 'email', 'P3', s.email, 'weekly_digest',
         jsonb_build_object('week', wk, 'new', new_ids, 'closing', closing_ids),
         'digest:' || s.id || ':' || wk
  from public.subscriber s where s.status = 'active'
  on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count; return n;
end $$;

-- ================================================================ GB-F-028 (SQL): payments (LOG-19)
-- Only NGN counts. A campaign activates when its NGN payments (not flagged) add up to the price, so instalments work.
-- Anything inconsistent (other currency, amount <= 0, unknown campaign, campaign not awaiting payment) is recorded, not
-- counted, and flagged for an admin (payment.review_reason + an admin_event). A part payment is recorded and also
-- logged for an admin. Returns: 'activated' | 'recorded' (still short of the price) | 'flagged' | 'duplicate'.
-- A missing currency is read as NGN (Paystack always sends one; the Worker forwards the raw event).
create or replace function public.record_payment(p_reference text, p_campaign uuid, p_amount int, p_raw jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare cur text := upper(coalesce(p_raw #>> '{data,currency}', p_raw ->> 'currency', 'NGN'));
        camp public.campaign; problem text; paid bigint;
begin
  select * into camp from public.campaign where id = p_campaign for update;
  problem := case when cur <> 'NGN' then 'currency ' || left(cur, 8) || ' is not NGN'
                  when p_amount is null or p_amount <= 0 then 'amount is not positive'
                  when camp.id is null then 'unknown campaign'
                  when camp.status <> 'awaiting_payment' then 'campaign is ' || camp.status end;
  insert into public.payment(reference, campaign_id, amount_ngn, raw, currency, review_reason)
  values (p_reference, camp.id, case when cur = 'NGN' then coalesce(p_amount, 0) else 0 end, p_raw, left(cur, 8), problem)
  on conflict (reference) do nothing;
  if not found then return 'duplicate'; end if;
  if problem is not null then
    insert into public.admin_event(actor, action, entity, entity_id, detail)
    values (null, 'payment_review', 'payment', p_reference, jsonb_build_object('reason', problem, 'campaign_id', p_campaign));
    return 'flagged';
  end if;
  select coalesce(sum(amount_ngn), 0) into paid from public.payment
   where campaign_id = camp.id and currency = 'NGN' and review_reason is null;
  if paid >= camp.price_ngn then
    update public.campaign set status = 'active', paid_reference = p_reference where id = camp.id and status = 'awaiting_payment';
    return 'activated';
  end if;
  insert into public.admin_event(actor, action, entity, entity_id, detail)
  values (null, 'payment_partial', 'payment', p_reference, jsonb_build_object('campaign_id', camp.id, 'paid_ngn', paid, 'price_ngn', camp.price_ngn));
  return 'recorded';
end $$;

-- ================================================================ GB-F-029: placements only on live listings (LOG-24, I1)
-- Only a published cycle with an approved snapshot whose deadline has not passed (no app.* call: anon reads this view,
-- and functions in a view run with the reader's privileges).
create or replace view public.v_active_placement as
  select pl.id as placement_id, pl.cycle_id, pl.slot, pl.label, pl.starts_at, pl.ends_at
  from public.placement pl
  join public.campaign ca on ca.id = pl.campaign_id
  join public.v_public_cycle v on v.cycle_id = pl.cycle_id
  where ca.status = 'active' and now() >= pl.starts_at and now() < pl.ends_at
    and v.status = 'published' and (v.deadline_at is null or v.deadline_at > now());

-- ================================================================ GB-F-027: retention (privacy.md "How long we keep it")
create or replace function public.retention_purge(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare a int; b int; c int; d int; e int; f int;
begin
  update public.click set member_id = null, token = null where at < p_now - interval '90 days' and (member_id is not null or token is not null);
  get diagnostics a = row_count;
  delete from public.click where at < p_now - interval '13 months'; get diagnostics b = row_count;
  -- "30 days after sending"
  delete from public.outbox where status in ('sent','skipped','dead') and coalesce(sent_at, created_at) < p_now - interval '30 days';
  get diagnostics c = row_count;
  -- unsubscribed / bounced subscribers: keep only the do-not-email entry (hash for opt-outs, address for bounces)
  insert into public.marketing_optout(email_hash, unsubscribe_token_hash)
  select app.sha256_hex(email), unsubscribe_token_hash from public.subscriber where status = 'unsubscribed'
  on conflict (email_hash) do nothing;
  delete from public.subscriber where status in ('unsubscribed','suppressed'); get diagnostics d = row_count;
  -- never-confirmed requests
  delete from public.subscriber where status = 'pending'
     and coalesce(confirm_sent_at, confirm_requested_at, created_at) < p_now - interval '30 days';
  get diagnostics e = row_count;
  delete from public.subscribe_request_log where at < p_now - interval '7 days'; get diagnostics f = row_count;
  return jsonb_build_object('clicks_pseudonymised', a, 'clicks_deleted', b, 'outbox_deleted', c,
                            'subscribers_removed', d, 'unconfirmed_removed', e, 'subscribe_log_deleted', f);
end $$;

-- ================================================================ one-off data fixes
update public.outbox set payload = payload - 'token' where payload ? 'token';     -- no raw token rests in the outbox
-- reminders planned under the old key (rem:{m}:{c}:{d}) are re-keyed to the current approved deadline, so they are not
-- planned a second time under the new key; a pending one for a cycle no longer published is cancelled by the next run.
update public.outbox o set dedupe_key = o.dedupe_key || ':' || floor(extract(epoch from v.deadline_at))::bigint,
       payload = o.payload || jsonb_build_object('deadline_at', v.doc -> 'deadline_at', 'version_id', v.version_id)
  from public.v_public_cycle v
 where o.template = 'deadline_reminder' and o.dedupe_key ~ '^rem:[^:]+:[^:]+:[0-9]+$'
   and v.cycle_id::text = o.payload ->> 'cycle_id' and v.deadline_at is not null
   and not exists (select 1 from public.outbox x where x.dedupe_key = o.dedupe_key || ':' || floor(extract(epoch from v.deadline_at))::bigint);
insert into public.marketing_optout(email_hash, unsubscribe_token_hash)
select app.sha256_hex(email), unsubscribe_token_hash from public.subscriber where status = 'unsubscribed'
on conflict (email_hash) do nothing;
delete from public.subscriber where status = 'unsubscribed';

-- ================================================================ grants
revoke execute on function app.random_token(), app.confirm_daily_cap(), app.guard_version_deadline(), app.clear_reports_on_release()
  from public, anon, authenticated;
grant execute on function app.random_token(), app.confirm_daily_cap() to service_role;
revoke execute on function public.outbox_handoff(bigint), public.outbox_overview(), public.outbox_dead_letters(int)
  from public, anon, authenticated;
grant execute on function public.outbox_handoff(bigint) to service_role;
-- staff console, redacted (checked inside with app.is_staff()); listed in the I40a allowlist
grant execute on function public.outbox_overview(), public.outbox_dead_letters(int) to authenticated, service_role;
-- re-assert the member/service split for the functions redefined above (create or replace keeps ACLs; belt and braces)
revoke execute on function public.expire_cycles(timestamptz), public.plan_reminders(timestamptz), public.calendar_feed(text),
  public.submit_report(uuid, text, text, text), public.subscribe_request(text, text[], text, text, text, text),
  public.subscribe_confirm(text), public.unsubscribe(text), public.record_bounce(text, text),
  public.outbox_claim(text, int, int, int), public.outbox_complete(bigint, boolean, text), public.outbox_recover_stuck(),
  public.build_weekly_digest(timestamptz, int), public.record_payment(text, uuid, int, jsonb), public.retention_purge(timestamptz),
  app.notify_savers(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.expire_cycles(timestamptz), public.plan_reminders(timestamptz), public.calendar_feed(text),
  public.submit_report(uuid, text, text, text), public.subscribe_request(text, text[], text, text, text, text),
  public.subscribe_confirm(text), public.unsubscribe(text), public.record_bounce(text, text),
  public.outbox_claim(text, int, int, int), public.outbox_complete(bigint, boolean, text), public.outbox_recover_stuck(),
  public.build_weekly_digest(timestamptz, int), public.record_payment(text, uuid, int, jsonb), public.retention_purge(timestamptz),
  app.notify_savers(uuid, text, text)
  to service_role;
revoke execute on function public.set_reminder_consent(boolean, text), public.delete_me() from public, anon;
grant execute on function public.set_reminder_consent(boolean, text), public.delete_me() to authenticated;
