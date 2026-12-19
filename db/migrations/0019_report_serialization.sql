-- Keep duplicate detection, quarantine and the /go block atomic per cycle.
-- Retains the 0008 same-day rule, cleared reports and service-only grants.
create or replace function public.submit_report(p_cycle uuid, p_field text, p_note text, p_reporter_hash text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare quarantined boolean := false; independent boolean; cycle_status text;
begin
  -- Serialize only this listing. At READ COMMITTED the checks below then
  -- see earlier reporters, including a concurrent retry from this network.
  select status into cycle_status from public.cycle where id = p_cycle for update;
  if not found then return jsonb_build_object('status', 'unknown_cycle'); end if;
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
  if independent and cycle_status = 'published' then
    insert into public.edge_blocklist(cycle_id, reason) values (p_cycle, 'reports:scam') on conflict (cycle_id) do nothing;
    perform app.set_status(p_cycle, 'quarantined');
    perform app.enqueue_build('quarantine ' || p_cycle);
    quarantined := true;
  end if;
  return jsonb_build_object('status', 'received', 'quarantined', quarantined);
end $$;
