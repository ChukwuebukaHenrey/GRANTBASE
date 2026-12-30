-- Staging Pages has no Worker route. Return only the current, public, low-risk
-- organiser page. No clicks or private fields. Never install on production.
begin;
do $$ begin
  if to_regprocedure('app.enqueue_staging_dispatch()') is null then
    raise exception 'Requires staging dispatch';
  end if;
end $$;

create table if not exists app.staging_approved_link (
  version_id bigint primary key references public.publication_version(id) on delete cascade,
  snapshot_hash text not null,
  url text not null,
  domain text not null,
  deadline_at timestamptz,
  deadline_on date,
  rolling boolean,
  registration_checked_at timestamptz
);
alter table app.staging_approved_link add column if not exists starts_at timestamptz;
alter table app.staging_approved_link enable row level security;
revoke all on app.staging_approved_link from public, anon, authenticated, service_role;

create or replace function app.staging_link_projection(v public.publication_version)
returns setof app.staging_approved_link language sql stable set search_path = pg_catalog, pg_temp as $$
  -- For an exact approved host, widening the organisation's allowed subdomains
  -- cannot increase snapshot risk. The resolver still checks live host policy.
  select v.id, v.snapshot_hash, coalesce(v.snapshot->>'apply_url', v.snapshot->>'official_url'), v.snapshot->>'official_domain',
    (v.snapshot->>'deadline_at')::timestamptz, (v.snapshot->>'deadline_on')::date,
    (v.snapshot->>'rolling')::boolean,
    case when (v.snapshot->>'open_when_checked')::boolean then (v.snapshot->>'last_checked_at')::timestamptz end,
    case when (v.snapshot->>'opens_confirmed')::boolean then (v.snapshot->>'opens_at')::timestamptz end
  where v.snapshot_hash = app.sha256_hex(v.snapshot::text)
    and (v.snapshot->>'apply_url' is null or v.snapshot->>'apply_url' = v.snapshot->>'official_url'
      or (v.snapshot#>>'{application_guide,route}'='Direct application'
        and v.snapshot#>>'{source_lines,route}' ~ '^[1-9][0-9]{0,5}$'
        and app.valid_https_url(v.snapshot->>'apply_url')
        and app.host_allowed(v.snapshot->>'apply_url',v.snapshot->>'official_domain','{}')
        and not app.is_secondary_url(v.snapshot->>'apply_url')))
    and app.valid_https_url(v.snapshot->>'official_url')
    and app.host_allowed(v.snapshot->>'official_url', v.snapshot->>'official_domain', '{}')
    and app.snapshot_risk(v.snapshot) < 20
$$;
revoke execute on function app.staging_link_projection(public.publication_version) from public, anon, authenticated, service_role;

create or replace function app.refresh_staging_approved_link() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if tg_op = 'UPDATE' then
    delete from app.staging_approved_link where version_id = new.id;
  end if;
  insert into app.staging_approved_link select * from app.staging_link_projection(new);
  return null;
end $$;
revoke execute on function app.refresh_staging_approved_link() from public, anon, authenticated, service_role;
create or replace trigger refresh_staging_approved_link
  after insert or update of snapshot, snapshot_hash on public.publication_version
  for each row execute function app.refresh_staging_approved_link();

-- Rebuild with the installed link and risk rules. The trigger and backfill are
-- installed together so a concurrent publication cannot leave a missing row.
delete from app.staging_approved_link;
insert into app.staging_approved_link
  select link.* from public.publication_version v cross join lateral app.staging_link_projection(v) link;

create or replace function app.staging_destination(p_cycle uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  return (
    select jsonb_build_object('url', link.url, 'domain', o.official_domain)
    from public.cycle c
    join lateral (
      select pv.id, pv.snapshot_hash, pv.risk_score
      from public.publication_version pv
      where pv.cycle_id = c.id
      order by pv.id desc
      limit 1
    ) v on true
    join app.staging_approved_link link on link.version_id = v.id and link.snapshot_hash = v.snapshot_hash
    join public.programme p on p.id = c.programme_id
    join public.organisation o on o.id = p.org_id
    where c.id = p_cycle and c.status = 'published'
      and (link.starts_at is null or link.starts_at <= statement_timestamp())
      and (link.deadline_at > statement_timestamp() or (link.deadline_at is null and link.rolling)
        or link.deadline_on >= (statement_timestamp() at time zone 'Africa/Lagos')::date
        or link.registration_checked_at > statement_timestamp()-interval '168 hours')
      and o.verified_at is not null and o.official_domain = link.domain
      and app.host_allowed(link.url, o.official_domain, '{}')
      and greatest(c.risk_score, v.risk_score) < 20
      and not exists (select from public.edge_blocklist b where b.cycle_id = c.id)
  );
end;
$$;
create or replace function public.staging_destination(p_cycle uuid) returns jsonb
language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
  select app.staging_destination(p_cycle)
$$;
revoke all on function app.staging_destination(uuid), public.staging_destination(uuid) from public,authenticated;
grant execute on function app.staging_destination(uuid), public.staging_destination(uuid) to anon;
notify pgrst, 'reload schema';
commit;
