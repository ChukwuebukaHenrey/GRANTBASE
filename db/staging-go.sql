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
  select jsonb_build_object('url', v.doc->>'official_url', 'domain', o.official_domain)
  from public.v_public_cycle v
  join public.cycle c on c.id = v.cycle_id
  join public.publication_version pv on pv.id = v.version_id
  join public.programme p on p.id = c.programme_id
  join public.organisation o on o.id = p.org_id
  where v.cycle_id = p_cycle and v.status = 'published'
    and (v.deadline_at > now() or (v.deadline_at is null and (v.doc->>'rolling')::boolean)
      or (v.doc->>'deadline_on')::date >= (now() at time zone 'Africa/Lagos')::date
      or ((v.doc->>'open_when_checked')::boolean and (v.doc->>'last_checked_at')::timestamptz > now()-interval '168 hours'))
    and (v.doc->>'apply_url' is null or v.doc->>'apply_url' = v.doc->>'official_url')
    and o.verified_at is not null and o.official_domain = v.doc->>'official_domain'
    and app.valid_https_url(v.doc->>'official_url')
    and app.host_allowed(v.doc->>'official_url', o.official_domain, '{}')
    and greatest(c.risk_score, pv.risk_score, app.snapshot_risk(v.doc)) < 20
    and not exists (select from public.edge_blocklist b where b.cycle_id = v.cycle_id)
$$;
create or replace function public.staging_destination(p_cycle uuid) returns jsonb
language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
  select app.staging_destination(p_cycle)
$$;
revoke all on function app.staging_destination(uuid), public.staging_destination(uuid) from public,authenticated;
grant execute on function app.staging_destination(uuid), public.staging_destination(uuid) to anon;
notify pgrst, 'reload schema';
commit;
