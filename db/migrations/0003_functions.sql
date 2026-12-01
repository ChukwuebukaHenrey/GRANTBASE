-- Server-side operations. Three audiences:
--   service_role  : the Cloudflare Worker, scheduled jobs and the dispatcher (never the browser)
--   authenticated : signed-in members (own data only)
--   staff         : editors/admins, checked inside each function with app.is_staff()/app.is_admin()
-- All state changes that need atomicity happen here, in Postgres (ADR-13).
-- Reference: docs/02-database.md §Functions, docs/03-api.md

-- ================================================================ internal helpers
-- Public site origin; set per environment with:  alter database postgres set app.site_origin = 'https://grantbase.ng';
create or replace function app.site_origin() returns text language sql stable as $$
  select coalesce(nullif(current_setting('app.site_origin', true), ''), 'https://grantbase.ng') $$;

create or replace function app.sha256_hex(t text) returns text language sql immutable as $$
  select encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;

-- Debounced static-site rebuild: one build job per 2-minute window.
create or replace function app.enqueue_build(p_reason text) returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.outbox(channel, priority, template, payload, dedupe_key)
  values ('build', 'P1', 'site_build', jsonb_build_object('reason', p_reason),
          'build:' || floor(extract(epoch from now()) / 120)::bigint)
  on conflict (dedupe_key) do nothing $$;

-- Notify everyone who saved a cycle (corrections, withdrawals). P1, one per member/cycle/kind/version.
create or replace function app.notify_savers(p_cycle uuid, p_kind text, p_version text) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  insert into public.outbox(channel, priority, recipient, member_id, template, payload, dedupe_key)
  select 'email', 'P1', u.email, s.member_id, 'cycle_' || p_kind,
         jsonb_build_object('cycle_id', p_cycle), p_kind || ':' || s.member_id || ':' || p_cycle || ':' || p_version
  from public.save s join auth.users u on u.id = s.member_id
  where s.cycle_id = p_cycle
  on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count; return n;
end $$;

create or replace function app.set_status(p_cycle uuid, p_status text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform set_config('app.via_rpc', 'on', true);
  update public.cycle set status = p_status where id = p_cycle;
  perform set_config('app.via_rpc', 'off', true);
end $$;

-- ================================================================ staff: publishing
create or replace function public.publish_cycle(p_cycle uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.cycle; snap jsonb; prev jsonb; v_id bigint; ev int; notified int := 0;
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  select * into c from public.cycle where id = p_cycle for update;
  if not found then raise exception 'GB021 cycle not found'; end if;
  if c.status in ('withdrawn','archived') then raise exception 'GB022 cannot publish a % cycle', c.status; end if;
  select count(*) into ev from public.cycle_evidence where cycle_id = p_cycle;
  if ev = 0 then raise exception 'GB023 at least one evidence quote is required before publishing'; end if;
  if not c.rolling and c.deadline_at is null then raise exception 'GB024 a deadline (or rolling) is required'; end if;
  if greatest(c.risk_score, app.structural_risk(p_cycle)) >= 40 and not app.is_admin() then
    raise exception 'GB025 risk score % needs an admin', greatest(c.risk_score, app.structural_risk(p_cycle)) using errcode = '42501';
  end if;
  if c.fee_required and coalesce(c.fee_note, '') = '' then raise exception 'GB026 fee_required needs a fee_note'; end if;
  -- medium risk (20-39): a second person must publish. The publisher may not have edited the cycle since it was last published.
  if greatest(c.risk_score, app.structural_risk(p_cycle)) >= 20 and not app.is_admin()
     and exists (select 1 from public.admin_event e where e.entity = 'cycle' and e.entity_id = p_cycle::text and e.actor = auth.uid()
                 and e.at > coalesce((select max(approved_at) from public.publication_version where cycle_id = p_cycle), '-infinity')) then
    raise exception 'GB034 medium-risk listing: a different editor must review and publish it' using errcode = '42501';
  end if;
  -- links that leave the organisation's own domain (Google Forms, a partner portal) need an admin's approval
  if not app.is_admin() and not app.host_allowed(coalesce(c.apply_url, c.official_url),
       (select o.official_domain from public.programme p join public.organisation o on o.id = p.org_id where p.id = c.programme_id), '{}') then
    raise exception 'GB031 the apply link is not on the organisation''s own domain; an admin must approve it' using errcode = '42501';
  end if;
  -- two independent scam reports quarantined it: only an admin can put it back
  if c.status = 'quarantined' and not app.is_admin() then
    raise exception 'GB032 a quarantined cycle needs an admin to republish' using errcode = '42501';
  end if;

  update public.cycle set last_checked_at = now(), last_checked_by = auth.uid(),
         published_at = coalesce(published_at, now()) where id = p_cycle;
  snap := app.cycle_snapshot(p_cycle);
  select snapshot into prev from public.publication_version where cycle_id = p_cycle order by id desc limit 1;
  insert into public.publication_version(cycle_id, snapshot, snapshot_hash, approved_by)
  values (p_cycle, snap, app.sha256_hex(snap::text), auth.uid()) returning id into v_id;
  if c.status <> 'published' then perform app.set_status(p_cycle, 'published'); end if;
  delete from public.edge_blocklist where cycle_id = p_cycle and reason like 'reports:%';
  -- material changes to an already-public cycle notify savers
  if prev is not null and (prev -> 'deadline_at' is distinct from snap -> 'deadline_at'
                           or prev -> 'apply_url' is distinct from snap -> 'apply_url'
                           or prev -> 'official_url' is distinct from snap -> 'official_url') then
    notified := app.notify_savers(p_cycle, 'corrected', v_id::text);
  end if;
  perform app.enqueue_build('publish ' || p_cycle);
  return jsonb_build_object('version_id', v_id, 'notified', notified);
end $$;

create or replace function public.withdraw_cycle(p_cycle uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'GB027 a reason is required'; end if;
  -- block first: /go must stop redirecting even if the static rebuild fails (ADR-14)
  insert into public.edge_blocklist(cycle_id, reason, added_by) values (p_cycle, p_reason, auth.uid())
  on conflict (cycle_id) do update set reason = excluded.reason, added_by = excluded.added_by, added_at = now();
  perform app.set_status(p_cycle, 'withdrawn');
  n := app.notify_savers(p_cycle, 'withdrawn', 'w');
  perform app.enqueue_build('withdraw ' || p_cycle);
  insert into public.admin_event(actor, action, entity, entity_id, detail)
  values (auth.uid(), 'withdraw', 'cycle', p_cycle::text, jsonb_build_object('reason', p_reason, 'notified', n));
  return jsonb_build_object('notified', n);
end $$;

-- Admin-only path back from withdrawn/quarantined: returns the cycle to review and lifts the edge block.
-- It must then pass publish_cycle() again (evidence + checks), so reinstatement is never silent.
create or replace function public.reinstate_cycle(p_cycle uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not app.is_admin() then raise exception 'GB020 admin only' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'GB027 a reason is required'; end if;
  perform set_config('app.via_rpc', 'on', true);
  update public.cycle set status = 'in_review' where id = p_cycle and status in ('withdrawn','quarantined');
  if not found then raise exception 'GB029 only withdrawn or quarantined cycles can be reinstated'; end if;
  perform set_config('app.via_rpc', 'off', true);
  delete from public.edge_blocklist where cycle_id = p_cycle;
  insert into public.admin_event(actor, action, entity, entity_id, detail)
  values (auth.uid(), 'reinstate', 'cycle', p_cycle::text, jsonb_build_object('reason', p_reason));
end $$;

create or replace function public.resolve_report(p_report bigint, p_outcome text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  if p_outcome not in ('confirmed','dismissed') then raise exception 'GB028 bad outcome'; end if;
  update public.report set status = p_outcome, resolved_by = auth.uid(), resolved_at = now() where id = p_report;
end $$;

-- ================================================================ service: build verification (ADR-14)
create or replace function public.mark_build(p_build_id text, p_status text, p_error text default null) returns int
language sql security definer set search_path = public, pg_temp as $$
  with upd as (
    update public.publication_version set build_id = p_build_id, build_status = p_status, last_error = p_error
    where build_status in ('pending','building','failed') returning 1)
  select count(*)::int from upd $$;

create or replace function public.mark_version_live(p_version bigint, p_observed_hash text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.publication_version;
begin
  select * into v from public.publication_version where id = p_version for update;
  if not found then return 'not_found'; end if;
  if v.snapshot_hash <> p_observed_hash then
    update public.publication_version set build_status = 'failed', last_error = 'deployed page hash mismatch' where id = p_version;
    return 'mismatch';
  end if;
  update public.publication_version set build_status = 'live', verified_live_at = now() where id = p_version;
  update public.publication_version set build_status = 'superseded'
   where cycle_id = v.cycle_id and id < p_version and build_status = 'live';
  return 'live';
end $$;

-- ================================================================ service: /go resolution + click logging
create or replace function public.go_resolve(p_cycle uuid, p_token text, p_ip_hash text, p_ua_class text,
                                             p_is_head boolean, p_channel text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c record; snap jsonb; blocked boolean; target text; filtered boolean := false; why text;
begin
  -- The redirect target comes from the latest APPROVED snapshot, never the editable cycle row:
  -- an unpublished edit to apply_url or allowed_domains cannot change where /go sends people (test T19).
  select cy.id, cy.status, cy.risk_score, cy.published_at into c from public.cycle cy where cy.id = p_cycle;
  select pv.snapshot into snap from public.publication_version pv where pv.cycle_id = p_cycle order by pv.id desc limit 1;
  if not found or c.id is null then return jsonb_build_object('found', false); end if;
  blocked := exists (select 1 from public.edge_blocklist where cycle_id = p_cycle);
  target := coalesce(snap ->> 'apply_url', snap ->> 'official_url');
  if p_is_head or p_ua_class in ('bot','scanner','preview') then filtered := true; why := coalesce(p_ua_class, 'head'); end if;
  if not filtered and exists (select 1 from public.click where cycle_id = p_cycle and ip_hash = p_ip_hash
                              and at > now() - interval '10 seconds') then
    filtered := true; why := 'burst';
  end if;
  insert into public.click(cycle_id, token, channel, ip_hash, user_agent_class, is_filtered, filter_reason)
  values (p_cycle, p_token, p_channel, p_ip_hash, p_ua_class, filtered, why);
  return jsonb_build_object('found', true, 'status', c.status, 'url', target, 'risk_score', c.risk_score, 'slug', snap ->> 'programme_slug',
    'published_hours_ago', extract(epoch from now() - coalesce(c.published_at, now())) / 3600,
    'blocklisted', blocked, 'allowed', app.host_allowed(target, snap ->> 'official_domain',
      coalesce(array(select jsonb_array_elements_text(snap -> 'allowed_domains')), '{}')));
end $$;

-- ================================================================ service: public submissions
create or replace function public.submit_report(p_cycle uuid, p_field text, p_note text, p_reporter_hash text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare distinct_reporters int; quarantined boolean := false;
begin
  if not exists (select 1 from public.cycle where id = p_cycle) then return jsonb_build_object('status', 'unknown_cycle'); end if;
  if exists (select 1 from public.report where cycle_id = p_cycle and reporter_hash = p_reporter_hash and status = 'open') then
    return jsonb_build_object('status', 'duplicate');
  end if;
  insert into public.report(cycle_id, field, note, reporter_hash) values (p_cycle, p_field, p_note, p_reporter_hash);
  select count(distinct reporter_hash) into distinct_reporters from public.report where cycle_id = p_cycle and status = 'open';
  if distinct_reporters >= 2 and (select status from public.cycle where id = p_cycle) = 'published' then
    insert into public.edge_blocklist(cycle_id, reason) values (p_cycle, 'reports:' || distinct_reporters)
    on conflict (cycle_id) do nothing;
    perform app.set_status(p_cycle, 'quarantined');
    perform app.enqueue_build('quarantine ' || p_cycle);
    quarantined := true;
  end if;
  return jsonb_build_object('status', 'received', 'quarantined', quarantined);
end $$;

create or replace function public.submit_listing(p_kind text, p_org_name text, p_official_url text, p_contact_email text,
                                                 p_title text, p_deadline_text text, p_notes text) returns bigint
language sql security definer set search_path = public, pg_temp as $$
  insert into public.submission(kind, org_name, official_url, contact_email, title, deadline_text, notes)
  values (p_kind, p_org_name, p_official_url, p_contact_email, p_title, p_deadline_text, p_notes) returning id $$;

create or replace function public.submit_enquiry(p_org_name text, p_contact_name text, p_contact_email text, p_product text, p_message text) returns bigint
language sql security definer set search_path = public, pg_temp as $$
  insert into public.enquiry(org_name, contact_name, contact_email, product, message)
  values (p_org_name, p_contact_name, p_contact_email, p_product, p_message) returning id $$;

-- ================================================================ service: subscriptions and consent
create or replace function public.subscribe_request(p_email text, p_purposes text[], p_text_version text, p_ip_hash text,
                                                    p_confirm_token text, p_unsubscribe_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.subscriber; e text := lower(trim(p_email)); purpose text;
begin
  if exists (select 1 from public.suppression where email = e) then return jsonb_build_object('status', 'suppressed'); end if;
  select * into s from public.subscriber where email = e;
  if found and s.status = 'active' then return jsonb_build_object('status', 'already_active'); end if;
  insert into public.subscriber(email, status, confirm_token_hash, unsubscribe_token_hash)
  values (e, 'pending', app.sha256_hex(p_confirm_token), app.sha256_hex(p_unsubscribe_token))
  on conflict (email) do update set status = 'pending', confirm_token_hash = excluded.confirm_token_hash,
       unsubscribe_token_hash = excluded.unsubscribe_token_hash
  returning * into s;
  foreach purpose in array p_purposes loop
    insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source, ip_hash)
    values ('subscriber', s.id, purpose, true, p_text_version, 'subscribe_form', p_ip_hash);
  end loop;
  -- the confirmation email is transactional (P0); raw token travels only in the payload and is purged after send
  insert into public.outbox(channel, priority, recipient, template, payload, dedupe_key)
  values ('email', 'P0', e, 'subscribe_confirm', jsonb_build_object('token', p_confirm_token),
          'confirm:' || s.id || ':' || left(app.sha256_hex(p_confirm_token), 12))
  on conflict (dedupe_key) do nothing;
  return jsonb_build_object('status', 'pending_confirmation');
end $$;

create or replace function public.subscribe_confirm(p_token text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.subscriber set status = 'active', confirmed_at = now(), confirm_token_hash = null
   where confirm_token_hash = app.sha256_hex(p_token) and status = 'pending';
  return case when found then 'active' else 'invalid_or_used' end;
end $$;

create or replace function public.unsubscribe(p_token text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.subscriber;
begin
  update public.subscriber set status = 'unsubscribed' where unsubscribe_token_hash = app.sha256_hex(p_token)
  returning * into s;
  if not found then return 'invalid'; end if;
  insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source)
  values ('subscriber', s.id, 'digest_email', false, 'unsubscribe', 'unsubscribe_link');
  update public.outbox set status = 'skipped', last_error = 'unsubscribed'
   where recipient = s.email and status = 'pending' and priority in ('P3','P4');
  return 'unsubscribed';
end $$;

create or replace function public.record_bounce(p_email text, p_reason text) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.suppression(email, reason) values (lower(trim(p_email)), p_reason) on conflict (email) do nothing;
  update public.subscriber set status = 'suppressed' where email = lower(trim(p_email)) $$;

-- ================================================================ service: outbox (ADR-13)
-- Claims ready messages for one channel. P0/P1 may use all remaining provider quota; P2-P4 may not touch the
-- reserve. Rows are locked with SKIP LOCKED, so concurrent dispatchers never claim the same row.
create or replace function public.outbox_claim(p_channel text, p_remaining int, p_reserve int, p_limit int default 100)
returns setof public.outbox language plpgsql security definer set search_path = public, pg_temp as $$
declare n_high int;
begin
  -- suppression and marketing consent are enforced at claim time, not only at enqueue time
  update public.outbox o set status = 'skipped', last_error = 'suppressed'
   where o.status = 'pending' and o.channel = 'email' and o.priority <> 'P0'
     and exists (select 1 from public.suppression s where s.email = lower(o.recipient));
  update public.outbox o set status = 'skipped', last_error = 'not an active subscriber'
   where o.status = 'pending' and o.channel = 'email' and o.priority in ('P3','P4') and o.member_id is null
     and not exists (select 1 from public.subscriber s where s.email = lower(o.recipient) and s.status = 'active');

  create temporary table if not exists _claimed (id bigint) on commit drop;
  delete from _claimed;
  with picked as (
    select id from public.outbox
     where status = 'pending' and channel = p_channel and next_attempt_at <= now() and priority in ('P0','P1')
     order by priority, created_at limit greatest(0, least(p_limit, p_remaining))
     for update skip locked)
  insert into _claimed select id from picked;
  select count(*) into n_high from _claimed;
  with picked as (
    select id from public.outbox
     where status = 'pending' and channel = p_channel and next_attempt_at <= now() and priority in ('P2','P3','P4')
     order by priority, created_at limit greatest(0, least(p_limit - n_high, p_remaining - n_high - p_reserve))
     for update skip locked)
  insert into _claimed select id from picked;
  return query
    update public.outbox o set status = 'sending', attempts = attempts + 1, claimed_at = now()
    from _claimed c where o.id = c.id returning o.*;
end $$;

create or replace function public.outbox_complete(p_id bigint, p_ok boolean, p_error text default null) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare a int;
begin
  if p_ok then
    update public.outbox set status = 'sent', sent_at = now(), last_error = null,
           payload = payload - 'token'            -- purge one-time secrets after delivery
     where id = p_id and status = 'sending';
    return 'sent';
  end if;
  select attempts into a from public.outbox where id = p_id;
  if a >= 5 then
    update public.outbox set status = 'dead', last_error = p_error where id = p_id; return 'dead';
  end if;
  update public.outbox set status = 'pending', last_error = p_error,
         next_attempt_at = now() + make_interval(mins => power(2, a)::int)   -- 2, 4, 8, 16 minutes
   where id = p_id;
  return 'retry';
end $$;

-- Requeue rows stuck in 'sending' (dispatcher crashed) after 15 minutes.
-- A message that should not be sent any more (cycle withdrawn before its reminder, empty digest): no retry.
create or replace function public.outbox_skip(p_id bigint, p_reason text) returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.outbox set status = 'skipped', last_error = left(p_reason, 500), payload = payload - 'token'
  where id = p_id and status = 'sending' $$;

create or replace function public.outbox_recover_stuck() returns int
language sql security definer set search_path = public, pg_temp as $$
  with u as (update public.outbox set status = 'pending', last_error = 'recovered after timeout'
             where status = 'sending' and claimed_at < now() - interval '15 minutes' returning 1)
  select count(*)::int from u $$;

-- ================================================================ service: scheduled jobs
create or replace function public.plan_reminders(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  insert into public.outbox(channel, priority, recipient, member_id, template, payload, dedupe_key)
  select 'email', 'P1', u.email, s.member_id, 'deadline_reminder',
         jsonb_build_object('cycle_id', s.cycle_id, 'days', d),
         'rem:' || s.member_id || ':' || s.cycle_id || ':' || d
  from public.save s
  join public.cycle c on c.id = s.cycle_id and c.status = 'published' and c.deadline_at is not null
  join auth.users u on u.id = s.member_id
  cross join lateral unnest(s.remind_days) d
  where p_now >= c.deadline_at - make_interval(days => d) and p_now < c.deadline_at
    and coalesce((select k.granted from public.consent k where k.subject_type = 'member' and k.subject_id = s.member_id
                  and k.purpose = 'reminder_email' order by k.at desc, k.id desc limit 1), false)   -- latest decision wins, ties by id
  on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count; return n;
end $$;

create or replace function public.expire_cycles(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare closed int := 0; archived int := 0; r record;
begin
  for r in select id from public.cycle where status = 'published' and not rolling and deadline_at < p_now loop
    update public.cycle set status = 'closed' where id = r.id; closed := closed + 1;
  end loop;
  update public.cycle set status = 'archived' where status in ('closed','withdrawn') and coalesce(deadline_at, updated_at) < p_now - interval '30 days';
  get diagnostics archived = row_count;
  if closed > 0 then perform app.enqueue_build('expiry'); end if;
  return jsonb_build_object('closed', closed, 'archived', archived);
end $$;

create or replace function public.retention_purge(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare a int; b int; c int;
begin
  update public.click set member_id = null, token = null where at < p_now - interval '90 days' and (member_id is not null or token is not null);
  get diagnostics a = row_count;
  delete from public.click where at < p_now - interval '13 months'; get diagnostics b = row_count;
  delete from public.outbox where status in ('sent','skipped','dead') and created_at < p_now - interval '30 days'; get diagnostics c = row_count;
  return jsonb_build_object('clicks_pseudonymised', a, 'clicks_deleted', b, 'outbox_deleted', c);
end $$;

create or replace function public.consume_quota(p_key text, p_cap int, p_day date default current_date) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.quota_counter(key, period_start, cap) values (p_key, p_day, p_cap) on conflict do nothing;
  update public.quota_counter set used = used + 1 where key = p_key and period_start = p_day and used < cap;
  return found;
end $$;

create or replace function public.record_payment(p_reference text, p_campaign uuid, p_amount int, p_raw jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.payment(reference, campaign_id, amount_ngn, raw) values (p_reference, p_campaign, p_amount, p_raw)
  on conflict (reference) do nothing;
  if not found then return 'duplicate'; end if;
  update public.campaign set status = 'active', paid_reference = p_reference
   where id = p_campaign and status = 'awaiting_payment' and p_amount >= price_ngn;
  return case when found then 'activated' else 'recorded' end;
end $$;

create or replace function public.track_event(p_name text, p_visitor text, p_member uuid, p_props jsonb) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.event(name, visitor_ref, member_id, props) values (p_name, p_visitor, p_member, coalesce(p_props, '{}')) $$;

create or replace function public.calendar_feed(p_token text) returns table(title text, label text, deadline_at timestamptz, deadline_tz text, url text)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.name, c.label, c.deadline_at, c.deadline_tz, app.site_origin() || '/p/' || p.slug
  from public.calendar_token t
  join public.save s on s.member_id = t.member_id
  join public.cycle c on c.id = s.cycle_id and c.status in ('published','closed')
  join public.programme p on p.id = c.programme_id
  where t.token_hash = app.sha256_hex(p_token) and t.revoked_at is null $$;

-- Data the dispatcher needs to render an email about one cycle (public snapshot fields only).
create or replace function public.email_context(p_cycle uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select v.doc || jsonb_build_object('page_url', app.site_origin() || '/p/' || v.programme_slug,
                                     'go_url', app.site_origin() || '/go/' || v.cycle_id)
  from public.v_public_cycle v where v.cycle_id = p_cycle
  union all
  -- withdrawn cycles are no longer in the public view; give the dispatcher just enough to explain
  select jsonb_build_object('programme_name', p.name, 'label', c.label, 'status', c.status,
                            'page_url', app.site_origin() || '/p/' || p.slug)
  from public.cycle c join public.programme p on p.id = c.programme_id
  where c.id = p_cycle and c.status not in ('published','closed')
  limit 1 $$;

-- Weekly digest: one P3 message per active subscriber per ISO week, listing cycles published in the last
-- 7 days and those closing in the next 7. Skips the week (returns 0) if fewer than p_min_items items.
create or replace function public.build_weekly_digest(p_now timestamptz default now(), p_min_items int default 5) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare new_ids jsonb; closing_ids jsonb; n int; wk text := to_char(p_now, 'IYYY-"W"IW');
begin
  select coalesce(jsonb_agg(v.cycle_id order by pv.approved_at desc), '[]') into new_ids
    from public.v_public_cycle v join public.publication_version pv on pv.id = v.version_id
   where v.status = 'published' and pv.approved_at > p_now - interval '7 days';
  select coalesce(jsonb_agg(v.cycle_id order by v.deadline_at), '[]') into closing_ids
    from public.v_public_cycle v where v.status = 'published' and v.deadline_at between p_now and p_now + interval '7 days';
  if jsonb_array_length(new_ids) + jsonb_array_length(closing_ids) < p_min_items then return 0; end if;
  insert into public.outbox(channel, priority, recipient, template, payload, dedupe_key)
  select 'email', 'P3', s.email, 'weekly_digest',
         jsonb_build_object('week', wk, 'new', new_ids, 'closing', closing_ids),
         'digest:' || s.id || ':' || wk
  from public.subscriber s where s.status = 'active'
  on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count; return n;
end $$;

-- Versions awaiting post-deploy verification (used by scripts/verify-deploy.ts after each site build).
create or replace function public.pending_versions() returns table(version_id bigint, programme_slug text, snapshot_hash text)
language sql stable security definer set search_path = public, pg_temp as $$
  select pv.id, pv.snapshot ->> 'programme_slug', pv.snapshot_hash from public.publication_version pv
  where pv.build_status in ('pending','building')
    and pv.id = (select max(id) from public.publication_version x where x.cycle_id = pv.cycle_id) $$;

-- ================================================================ members (authenticated)
create or replace function public.set_reminder_consent(p_granted boolean, p_text_version text) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source)
  select 'member', auth.uid(), 'reminder_email', p_granted, p_text_version, 'account_settings' where auth.uid() is not null $$;

-- What the account page needs to show; consent rows themselves are not readable by members (evidence ledger).
create or replace function public.my_settings() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'reminders', coalesce((select k.granted from public.consent k where k.subject_type = 'member' and k.subject_id = auth.uid()
                           and k.purpose = 'reminder_email' order by k.at desc, k.id desc limit 1), false),
    'calendar', exists (select 1 from public.calendar_token where member_id = auth.uid() and revoked_at is null),
    'saved', (select count(*) from public.save where member_id = auth.uid()))
  where auth.uid() is not null $$;

create or replace function public.create_calendar_token(p_token text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'GB030 sign in required' using errcode = '42501'; end if;
  update public.calendar_token set revoked_at = now() where member_id = auth.uid() and revoked_at is null;
  insert into public.calendar_token(member_id, token_hash) values (auth.uid(), app.sha256_hex(p_token));
end $$;

create or replace function public.delete_me() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'GB030 sign in required' using errcode = '42501'; end if;
  update public.click set member_id = null where member_id = me;
  update public.outbox set status = 'skipped', last_error = 'account deleted', recipient = null, payload = '{}'
   where member_id = me and status in ('pending','failed');
  update public.event set member_id = null where member_id = me;
  delete from auth.users where id = me;           -- cascades to member, profile, save, calendar_token
  -- consent rows are kept as evidence of what was agreed (subject_id only; legal review: docs/legal)
end $$;

-- ================================================================ grants
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.publish_cycle(uuid), public.withdraw_cycle(uuid, text), public.resolve_report(bigint, text),
  public.reinstate_cycle(uuid, text),
  public.set_reminder_consent(boolean, text), public.create_calendar_token(text), public.delete_me(), public.my_settings() to authenticated;
grant execute on all functions in schema public to service_role;
grant execute on all functions in schema app to service_role;
