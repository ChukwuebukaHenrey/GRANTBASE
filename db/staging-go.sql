-- Staging Pages has no Worker route. Return only the current, public, low-risk
-- organiser page. No clicks or private fields. Never install on production.
begin;
do $$ begin
  if to_regprocedure('app.enqueue_staging_dispatch()') is null then
    raise exception 'Requires staging dispatch';
  end if;
end $$;

create or replace function app.staging_destination(p_cycle uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  -- Read the latest approved snapshot once. The catalogue view builds public
  -- display JSON and joining it back to these tables can repeat that work.
  select jsonb_build_object('url', v.snapshot->>'official_url', 'domain', o.official_domain)
  from public.cycle c
  join lateral (
    select pv.snapshot, pv.risk_score
    from public.publication_version pv
    where pv.cycle_id = c.id
    order by pv.id desc
    limit 1
  ) v on true
  join public.programme p on p.id = c.programme_id
  join public.organisation o on o.id = p.org_id
  where c.id = p_cycle and c.status = 'published'
    and ((v.snapshot->>'deadline_at')::timestamptz > now()
      or (v.snapshot->>'deadline_at' is null and (v.snapshot->>'rolling')::boolean)
      or (v.snapshot->>'deadline_on')::date >= (now() at time zone 'Africa/Lagos')::date
      or ((v.snapshot->>'open_when_checked')::boolean and (v.snapshot->>'last_checked_at')::timestamptz > now()-interval '168 hours'))
    and (v.snapshot->>'apply_url' is null or v.snapshot->>'apply_url' = v.snapshot->>'official_url')
    and o.verified_at is not null and o.official_domain = v.snapshot->>'official_domain'
    and app.valid_https_url(v.snapshot->>'official_url')
    and app.host_allowed(v.snapshot->>'official_url', o.official_domain, '{}')
    and greatest(c.risk_score, v.risk_score, app.snapshot_risk(v.snapshot)) < 20
    and not exists (select from public.edge_blocklist b where b.cycle_id = c.id)
$$;
create or replace function public.staging_destination(p_cycle uuid) returns jsonb
language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
  select app.staging_destination(p_cycle)
$$;
revoke all on function app.staging_destination(uuid), public.staging_destination(uuid) from public,authenticated;
grant execute on function app.staging_destination(uuid), public.staging_destination(uuid) to anon;
notify pgrst, 'reload schema';
commit;
