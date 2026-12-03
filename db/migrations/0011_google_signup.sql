-- First-time Google identities complete the same adult confirmation as email users.
-- Auth owns provider metadata. User-editable metadata cannot identify a Google signup.
create or replace function app.on_auth_user_created() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.raw_app_meta_data ->> 'provider' = 'google' then
    return new;
  end if;
  if coalesce(new.raw_user_meta_data ->> 'is_adult', 'false') <> 'true' then
    raise exception 'GB001 accounts are for people aged 18 or over' using errcode = 'P0001';
  end if;
  insert into public.member(id, is_adult) values (new.id, true);
  return new;
end $$;

-- A pending Auth identity has no member profile and cannot hold a staff or collector role.
alter table public.staff add constraint staff_member_required
  foreign key (user_id) references public.member(id) on delete cascade;
alter table app.source_collector add constraint source_collector_member_required
  foreign key (user_id) references public.member(id) on delete cascade;

create function public.finish_google_signup(p_confirm_adult boolean) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid();
begin
  -- Serialize completion and cancellation for this identity. Keep this check against Auth's data.
  perform 1 from auth.users
    where id = me and email_confirmed_at is not null and raw_app_meta_data ->> 'provider' = 'google'
    for update;
  if not found or p_confirm_adult is null then
    raise exception 'GB030 verified Google sign-in required' using errcode = '42501';
  end if;
  if exists (select 1 from public.member where id = me) then
    return 'complete';
  end if;
  if p_confirm_adult then
    insert into public.member(id, is_adult) values (me, true);
    return 'complete';
  end if;
  delete from auth.users where id = me;
  return 'cancelled';
end $$;

revoke execute on function public.finish_google_signup(boolean) from public, anon, authenticated, service_role;
grant execute on function public.finish_google_signup(boolean) to authenticated;

-- Unlike saves and calendar links, the append-only consent ledger has no foreign key
-- to a member. Check membership explicitly before recording consent.
create or replace function public.set_reminder_consent(p_granted boolean, p_text_version text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid();
begin
  if not exists (select 1 from public.member where id = me) then
    raise exception 'GB030 member sign-in required' using errcode = '42501';
  end if;
  insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source)
  values ('member', me, 'reminder_email', p_granted, p_text_version, 'account_settings');
  if not p_granted then
    update public.outbox set status = 'skipped', last_error = 'reminder consent withdrawn'
      where member_id = me and template = 'deadline_reminder' and status in ('pending','sending');
  end if;
end $$;

create or replace function public.retention_purge(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare a int; b int; c int; d int; e int; f int; g int := 0; pending_id uuid;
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
  -- Limit retention of OAuth identities whose owners leave before confirming their age.
  for pending_id in
    select u.id from auth.users u
    where u.raw_app_meta_data ->> 'provider' = 'google'
      and u.created_at < p_now - interval '1 day'
      and not exists (select 1 from public.member m where m.id = u.id)
    for update of u skip locked
  loop
    -- Recheck after acquiring the same lock used by finish_google_signup.
    delete from auth.users u where u.id = pending_id
      and not exists (select 1 from public.member m where m.id = u.id);
    if found then g := g + 1; end if;
  end loop;
  return jsonb_build_object('pending_google_removed', g, 'clicks_pseudonymised', a, 'clicks_deleted', b, 'outbox_deleted', c,
                            'subscribers_removed', d, 'unconfirmed_removed', e, 'subscribe_log_deleted', f);
end $$;
