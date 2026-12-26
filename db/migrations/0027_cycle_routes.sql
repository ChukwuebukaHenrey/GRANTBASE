-- The cycle UUID primary key is the permanent final path segment. A snapshot
-- may never direct a reader to another cycle, even on a programme with two intakes.
alter table public.publication_version add constraint publication_route_matches_cycle
  check ((snapshot->>'cycle_id' = cycle_id::text
    and snapshot->>'programme_slug' ~ '^[a-z0-9]+(-[a-z0-9]+)*$') is true) not valid;
alter table public.publication_version validate constraint publication_route_matches_cycle;

-- Retain the existing RPC result names for rolling upgrades. The path under
-- /p/ replaces the ambiguous programme slug. Never drop unresolved failures.
create or replace function public.pending_versions()
returns table(version_id bigint, programme_slug text, snapshot_hash text)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select pv.id, (pv.snapshot ->> 'programme_slug') || '/' || pv.cycle_id, pv.snapshot_hash
  from public.publication_version pv
  join public.cycle c on c.id = pv.cycle_id and c.status in ('published','closed')
  where pv.build_status in ('pending','building','failed')
    and pv.id = (select max(id) from public.publication_version x where x.cycle_id = pv.cycle_id)
  order by pv.id
$$;

-- A new approval or a withdrawal while a probe was in flight supersedes it.
create or replace function public.mark_version_live(p_version bigint, p_observed_hash text) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v public.publication_version; state text;
begin
  select c.status into state from public.cycle c join public.publication_version pv
    on pv.cycle_id=c.id where pv.id=p_version for update of c;
  if not found then return 'not_found'; end if;
  select * into strict v from public.publication_version where id=p_version for update;
  if state not in ('published','closed') or exists (
    select from public.publication_version where cycle_id=v.cycle_id and id>p_version
  ) then return 'superseded'; end if;
  if p_observed_hash is distinct from v.snapshot_hash then
    update public.publication_version set build_status='failed', verified_live_at=null,
      last_error='deployed page mismatch' where id=p_version;
    return 'mismatch';
  end if;
  update public.publication_version set build_status='live', verified_live_at=now(), last_error=null where id=p_version;
  update public.publication_version set build_status='superseded'
    where cycle_id=v.cycle_id and id<p_version and build_status<>'superseded';
  return 'live';
end $$;

create or replace function public.calendar_feed(p_token text)
returns table(title text,label text,deadline_at timestamptz,deadline_tz text,url text)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select v.doc->>'programme_name', v.doc->>'label', v.deadline_at, coalesce(v.doc->>'deadline_tz','Africa/Lagos'),
         app.site_origin() || '/p/' || v.programme_slug || '/' || v.cycle_id
  from public.calendar_token t join public.save s on s.member_id = t.member_id
  join public.v_public_cycle v on v.cycle_id = s.cycle_id
  where t.token_hash = app.sha256_hex(p_token) and t.revoked_at is null
$$;

create or replace function public.email_context(p_cycle uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select v.doc || jsonb_build_object('page_url', app.site_origin() || '/p/' || v.programme_slug || '/' || p_cycle,
                                     'go_url', app.site_origin() || '/go/' || p_cycle)
    from public.v_public_cycle v where v.cycle_id=p_cycle
  union all
  select jsonb_build_object('programme_name', pv.snapshot->>'programme_name', 'label', pv.snapshot->>'label',
    'status', c.status, 'page_url', app.site_origin() || '/discover')
    from public.cycle c join public.publication_version pv on pv.cycle_id=c.id
    where c.id=p_cycle and c.status not in ('published','closed')
      and pv.id=(select max(id) from public.publication_version where cycle_id=p_cycle)
  limit 1
$$;
