-- Approved feeds provide leads. The collector cannot write drafts, evidence or publications.
alter table public.source drop constraint source_collection_manual_only,
  add constraint source_collection_supported check (
    collection_method = 'manual_check' or (kind = 'rss' and collection_method = 'rss_poll')
  );
-- Approval is the only authenticated path that may opt a source into scheduled collection.
revoke insert (collection_method), update (collection_method) on public.source from authenticated;

create table app.source_collector (
  user_id uuid primary key references auth.users(id) on delete cascade
);
revoke all on app.source_collector from public, anon, authenticated, service_role;

create table public.source_feed (
  source_id uuid primary key references public.source(id),
  url text not null,
  enabled boolean not null,
  approved_by uuid not null,
  approved_at timestamptz not null default now(),
  next_run_at timestamptz not null default now(),
  lease_id uuid,
  lease_until timestamptz,
  last_result text check (last_result in ('ok', 'unreachable', 'invalid_feed', 'truncated', 'denied'))
);

create table public.source_lead (
  id bigint generated always as identity primary key,
  source_id uuid not null references public.source_feed(source_id),
  external_id text check (length(external_id) between 1 and 512),
  url text not null check (app.valid_https_url(url)),
  title text not null check (length(title) between 1 and 200),
  discovered_at timestamptz not null default now(),
  decision text check (decision in ('accepted', 'dismissed')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  unique (source_id, url),
  unique (source_id, external_id)
);
create index source_lead_pending on public.source_lead (discovered_at, id) where decision is null;

alter table public.source_feed enable row level security;
alter table public.source_lead enable row level security;
create policy staff_read on public.source_feed for select to authenticated using (app.is_staff());
create policy staff_read on public.source_lead for select to authenticated using (app.is_staff());
revoke all on public.source_feed, public.source_lead from public, anon, authenticated, service_role;
grant select (source_id, url, enabled, approved_at, next_run_at, last_result) on public.source_feed to authenticated;
grant select on public.source_lead to authenticated;

-- Changing the facts on which the approval depended invalidates it and any in-flight result.
create or replace function app.invalidate_source_feed() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.source_feed set enabled = false, lease_id = null, lease_until = null
  where source_id = new.id and enabled;
  return new;
end $$;
revoke execute on function app.invalidate_source_feed() from public, anon, authenticated, service_role;
create trigger source_feed_invalidate after update on public.source for each row
when (old.url is distinct from new.url or old.active is distinct from new.active
   or old.collection_method is distinct from new.collection_method or old.kind is distinct from new.kind
   or old.permission_status is distinct from new.permission_status
   or old.permission_basis is distinct from new.permission_basis
   or old.permission_note is distinct from new.permission_note)
execute function app.invalidate_source_feed();

-- A separate admin decision fixes the exact URL the machine may fetch. Editing a source URL,
-- disabling it or changing its permission alone cannot enable collection.
create or replace function public.approve_source_feed(p_name text, p_url text, p_basis text, p_note text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_source uuid;
begin
  if not app.is_admin() then raise exception 'GB020 admin only' using errcode = '42501'; end if;
  if not app.valid_https_url(p_url) or p_url ~ '#' then raise exception 'GB042 invalid feed URL'; end if;
  if coalesce(length(btrim(p_name)), 0) not between 3 and 160 then
    raise exception 'GB070 enter a source name';
  end if;
  if p_basis is null or p_basis not in ('terms_of_service','written_permission','partner_agreement')
    or coalesce(length(btrim(p_note)), 0) not between 1 and 1000 then
    raise exception 'GB067 record permission for scheduled collection';
  end if;
  insert into public.source(name, url, kind, collection_method, permission_status, permission_basis, permission_note, check_every_days)
  values (btrim(p_name), p_url, 'rss', 'rss_poll', 'allowed', p_basis, btrim(p_note), 1)
  on conflict (lower(url)) do update set collection_method = 'rss_poll', permission_status = 'allowed',
    permission_basis = excluded.permission_basis, permission_note = excluded.permission_note, active = true
    where source.kind = 'rss' and source.url = excluded.url
  returning id into v_source;
  if not found then raise exception 'GB068 existing source has a different URL or type'; end if;

  insert into public.source_feed(source_id, url, enabled, approved_by)
  values (v_source, p_url, true, auth.uid())
  on conflict (source_id) do update set url = excluded.url, enabled = true, approved_by = auth.uid(),
    approved_at = now(), next_run_at = now(), lease_id = null, lease_until = null, last_result = null;
  insert into public.admin_event(actor, action, entity, entity_id)
  values (auth.uid(), 'approve', 'source_feed', v_source::text);
  return v_source;
end $$;

create or replace function public.pause_source_feed(p_source uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not app.is_admin() then raise exception 'GB020 admin only' using errcode = '42501'; end if;
  update public.source_feed set enabled = false, lease_id = null, lease_until = null
  where source_id = p_source and enabled;
  if not found then return false; end if;
  insert into public.admin_event(actor, action, entity, entity_id)
  values (auth.uid(), 'pause', 'source_feed', p_source::text);
  return true;
end $$;

create or replace function public.review_source_lead(p_lead bigint, p_decision text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not app.is_admin() then raise exception 'GB020 admin only' using errcode = '42501'; end if;
  if p_decision is null or p_decision not in ('accepted','dismissed') then
    raise exception 'GB069 choose a lead review decision';
  end if;
  update public.source_lead set decision = p_decision, reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_lead and decision is null;
  return found;
end $$;

create or replace function public.claim_source_feed(p_allowed text[])
returns table(source_id uuid, url text, lease_id uuid)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if app.is_staff() or not exists (select 1 from app.source_collector c where c.user_id = auth.uid()) then
    raise exception 'GB020 collector only' using errcode = '42501';
  end if;
  return query
  with due as (
    select f.source_id from public.source_feed f join public.source s on s.id = f.source_id
    where f.enabled and f.url = any(p_allowed) and s.url = f.url
      and s.active and s.permission_status = 'allowed' and s.collection_method = 'rss_poll'
      and f.next_run_at <= now() and (f.lease_until is null or f.lease_until <= now())
    order by f.next_run_at, f.source_id
    limit 1 for update of s, f skip locked
  )
  update public.source_feed f set lease_id = gen_random_uuid(), lease_until = now() + interval '5 minutes'
  from due where f.source_id = due.source_id
  returning f.source_id, f.url, f.lease_id;
end $$;

create or replace function public.finish_source_feed(p_source uuid, p_lease uuid, p_result text, p_leads jsonb)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.source; f public.source_feed; added integer := 0;
begin
  if app.is_staff() or not exists (select 1 from app.source_collector c where c.user_id = auth.uid()) then
    raise exception 'GB020 collector only' using errcode = '42501';
  end if;
  if p_result is null or p_result not in ('ok','unreachable','invalid_feed','truncated','denied')
    or jsonb_typeof(p_leads) is distinct from 'array' then
    raise exception 'invalid collection result' using errcode = '22023';
  end if;
  if jsonb_array_length(p_leads) > 100 then raise exception 'too many collection leads' using errcode = '22023'; end if;

  select * into s from public.source where id = p_source for update;
  select * into f from public.source_feed where source_id = p_source for update;
  if not found or not f.enabled or f.lease_id is distinct from p_lease or f.lease_until is null
    or f.lease_until <= now() or s.url <> f.url or not s.active
    or s.permission_status <> 'allowed' or s.collection_method <> 'rss_poll' then
    return 0;
  end if;

  if p_result in ('ok', 'truncated') then
    insert into public.source_lead(source_id, external_id, url, title)
    select p_source, nullif(btrim(item.external_id), ''), item.url, btrim(item.title)
    from jsonb_to_recordset(p_leads) as item(external_id text, url text, title text)
    where app.valid_https_url(item.url) and length(btrim(item.title)) between 1 and 200
      and coalesce(length(btrim(item.external_id)), 0) <= 512
    on conflict do nothing;
    get diagnostics added = row_count;
  end if;

  insert into public.source_check(source_id, checked_by, outcome, note)
  values (p_source, auth.uid(),
    case when p_result not in ('ok','truncated') then 'unreachable'
         when added > 0 then 'changed' else 'no_change' end, 'Scheduled feed: ' || p_result);
  if p_result in ('ok','truncated') then
    update public.source set last_checked_at = now() where id = p_source;
  end if;
  update public.source_feed set lease_id = null, lease_until = null, last_result = p_result, enabled = p_result <> 'denied',
    next_run_at = now() + case when p_result in ('ok','truncated')
      then make_interval(days => s.check_every_days) else interval '1 hour' end
  where source_id = p_source;
  return added;
end $$;

revoke execute on function public.approve_source_feed(text,text,text,text), public.pause_source_feed(uuid),
  public.review_source_lead(bigint,text), public.claim_source_feed(text[]),
  public.finish_source_feed(uuid,uuid,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.approve_source_feed(text,text,text,text), public.pause_source_feed(uuid),
  public.review_source_lead(bigint,text), public.claim_source_feed(text[]),
  public.finish_source_feed(uuid,uuid,text,jsonb) to authenticated;
