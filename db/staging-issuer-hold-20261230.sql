-- Staging-only safety hold, never a publication or an editorial decision.
-- Do not reapply to any later approval of the same programme.
do $$
declare target uuid;
begin
  if to_regprocedure('app.staging_health()') is null then
    raise exception 'Staging health checks required';
  end if;
  select a.cycle_id into target
    from app.latest_approval a
    where a.version_id=26 and a.status='published'
      and a.snapshot->>'programme_slug'='yc-spring-2027'
      and a.snapshot->>'official_url'='https://www.ycombinator.com/apply';
  if target is not null then
    insert into public.edge_blocklist(cycle_id,reason)
      values(target,'Policy hold 2026-12-30. Deadline comparison changed. Manual source and reuse review required.')
      on conflict (cycle_id) do nothing;
    if exists(select from public.v_public_cycle where cycle_id=target)
      or public.staging_destination(target) is not null then
      raise exception 'Held cycle visible';
    end if;
  end if;
end $$;
