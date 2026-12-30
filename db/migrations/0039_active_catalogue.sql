-- CHECK constraints only run on writes. Validate the approved interval once,
-- then compare it to statement time on every read, independently of pg_cron.
alter table public.publication_version add constraint publication_open_window check ((
  app.valid_https_url(snapshot->>'official_url')
  and case
    when snapshot->>'deadline_at' is not null then
      isfinite((snapshot->>'deadline_at')::timestamptz) and (snapshot->>'deadline_at')::timestamptz > approved_at
    when snapshot->>'deadline_on' is not null then
      isfinite((snapshot->>'deadline_on')::date)
      and (snapshot->>'deadline_on')::date >= (approved_at at time zone 'Africa/Lagos')::date
    when (snapshot->>'open_when_checked')::boolean then
      (snapshot->>'last_checked_at')::timestamptz <= approved_at
      and (snapshot->>'last_checked_at')::timestamptz > approved_at - interval '168 hours'
    else (snapshot->>'rolling')::boolean
  end
) is true) not valid;
alter table public.publication_version validate constraint publication_open_window;

-- Select the latest approval *before* filtering. Otherwise an expired revision
-- could expose an older version or an editor's unapproved extension.
create view app.latest_approval as
  select c.id as cycle_id, c.status, v.id as version_id, v.snapshot, v.snapshot_hash,
    case when (v.snapshot->>'opens_confirmed')::boolean then (v.snapshot->>'opens_at')::timestamptz
      else '-infinity'::timestamptz end as starts_at,
    case
      when v.snapshot->>'deadline_at' is not null then (v.snapshot->>'deadline_at')::timestamptz
      when v.snapshot->>'deadline_on' is not null then
        ((v.snapshot->>'deadline_on')::date + 1)::timestamp at time zone 'Africa/Lagos'
      when (v.snapshot->>'open_when_checked')::boolean then
        (v.snapshot->>'last_checked_at')::timestamptz + interval '168 hours'
      when (v.snapshot->>'rolling')::boolean then 'infinity'::timestamptz
    end as ends_at
  from public.cycle c
  join lateral (select pv.id,pv.snapshot,pv.snapshot_hash from public.publication_version pv
    where pv.cycle_id=c.id order by pv.id desc limit 1) v on true;
revoke all on app.latest_approval from public, anon, authenticated, service_role;

create or replace view public.v_public_cycle with (security_barrier=true) as
  select snapshot || jsonb_build_object('status',status,'version_id',version_id) as doc,
    cycle_id, snapshot->>'programme_slug' as programme_slug, status,
    (snapshot->>'deadline_at')::timestamptz as deadline_at, version_id, snapshot_hash
  from app.latest_approval a
  where status='published' and starts_at <= statement_timestamp() and statement_timestamp() < ends_at
    and not exists(select from public.edge_blocklist b where b.cycle_id=a.cycle_id);

create or replace function app.cycle_is_public(p uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select exists(select from public.v_public_cycle where cycle_id=p)
$$;

-- Private expiry bookkeeping must not depend on the newly filtered public view.
create or replace function public.expire_cycles(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare stale int := 0; closed int := 0; archived int := 0; r record; weekly boolean;
begin
  for r in select c.id from public.cycle c join app.latest_approval a on a.cycle_id=c.id
    where c.status='published' and a.ends_at <= p_now order by c.id for update of c
  loop
    -- Re-read under the lock. A newer publication may have won while we waited.
    select coalesce((a.snapshot->>'open_when_checked')::boolean,false) into weekly
      from app.latest_approval a where a.cycle_id=r.id and a.status='published' and a.ends_at <= p_now;
    if not found then continue; end if;
    if weekly then
      perform app.set_status(r.id,'quarantined');
      stale := stale + 1;
    else
      perform app.set_status(r.id,'closed');
      closed := closed + 1;
    end if;
  end loop;
  for r in select c.id from public.cycle c
            where c.status in ('closed','withdrawn')
              and coalesce((select coalesce((pv.snapshot ->> 'deadline_at')::timestamptz,
                              ((pv.snapshot ->> 'deadline_on')::date + 1)::timestamp at time zone 'Africa/Lagos')
                            from public.publication_version pv
                             where pv.cycle_id = c.id order by pv.id desc limit 1), c.deadline_at, c.updated_at) < p_now - interval '30 days'
              order by c.id for update of c loop
    perform app.set_status(r.id, 'archived'); archived := archived + 1;
  end loop;
  if closed + stale > 0 then perform app.enqueue_build('expiry'); end if;
  return jsonb_build_object('stale_registrations',stale,'closed',closed,'archived',archived);
end $$;

-- A future start must get a build once the listing is visible, even when
-- nobody publishes anything else that day.
create function app.schedule_opening_build() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if (new.snapshot->>'opens_confirmed')::boolean and (new.snapshot->>'opens_at')::timestamptz > statement_timestamp() then
    insert into public.outbox(channel,priority,template,payload,dedupe_key,next_attempt_at)
      values ('build','P1','site_build','{"reason":"opening"}','opening:'||new.id,(new.snapshot->>'opens_at')::timestamptz);
  end if;
  return null;
end $$;
revoke all on function app.schedule_opening_build() from public, anon, authenticated, service_role;
create trigger schedule_opening_build after insert on public.publication_version
  for each row execute function app.schedule_opening_build();

create or replace function public.pending_versions()
returns table(version_id bigint, programme_slug text, snapshot_hash text)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select p.version_id,p.programme_slug||'/'||p.cycle_id,p.snapshot_hash
  from public.v_public_cycle p join public.publication_version v on v.id=p.version_id
  where v.build_status in ('pending','building','failed') order by p.version_id
$$;

create or replace function public.mark_version_live(p_version bigint, p_observed_hash text) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v public.publication_version; state text;
begin
  select c.status into state from public.cycle c join public.publication_version pv
    on pv.cycle_id=c.id where pv.id=p_version for update of c;
  if not found then return 'not_found'; end if;
  select * into strict v from public.publication_version where id=p_version for update;
  if state <> 'published' or not exists (
    select from public.v_public_cycle where cycle_id=v.cycle_id and version_id=p_version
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

-- Keep the existing click accounting and risk checks for valid links and
-- explicit blocks. A still-published but out-of-window version is unavailable.
create or replace function public.go_resolve(p_cycle uuid, p_token text, p_ip_hash text, p_ua_class text,
                                             p_is_head boolean, p_channel text, p_placement bigint, p_net text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c record; v record; snap jsonb; blocked boolean; target text; h text; org text; allowed_hosts text[]; allowed boolean;
        risk int; since timestamptz; hours numeric; outcome text; filtered boolean := false; why text; pl bigint; logged boolean := false;
        net text := nullif(left(p_net, 128), ''); today date := (now() at time zone 'Africa/Lagos')::date; overflow text; approved_url boolean;
        burst_window constant interval := interval '60 seconds'; burst_max constant int := 30;
        day_cap constant int := 10000; filtered_cap constant int := 2000; ip_cap constant int := 100;
begin
  select cy.id, cy.status, cy.risk_score into c from public.cycle cy where cy.id = p_cycle;
  select pv.id, pv.snapshot, pv.risk_score into v from public.publication_version pv where pv.cycle_id = p_cycle order by pv.id desc limit 1;
  if c.id is null or v.id is null then return jsonb_build_object('found', false); end if;
  blocked := exists (select 1 from public.edge_blocklist where cycle_id = p_cycle);
  if not blocked and c.status='published' and not exists (
    select from public.v_public_cycle where cycle_id=p_cycle and version_id=v.id
  ) then return jsonb_build_object('found',false); end if;
  snap := v.snapshot;
  target := coalesce(snap ->> 'apply_url', snap ->> 'official_url');
  h := app.url_host(target);
  org := case when app.valid_host(lower(snap ->> 'official_domain')) then lower(snap ->> 'official_domain') end;
  -- trusted for the Worker's re-check: the organisation's admin-listed subdomains, and the host of a link an admin approved for THIS exact link
  approved_url := exists (select 1 from public.publication_version pv where pv.cycle_id = p_cycle and pv.offdomain_url is not null
                          and pv.offdomain_url = app.url_exact(target));
  allowed_hosts := array(select distinct x from (
      select lower(s) as x from unnest(app.org_subdomains(org)) s
      union all select h where approved_url) y
    where app.valid_host(x) order by 1);
  allowed := app.valid_https_url(target) and (app.host_allowed(target, org, allowed_hosts) or approved_url);
  risk := greatest(coalesce(c.risk_score, 0), coalesce(v.risk_score, 0), app.snapshot_risk(snap));
  select min(pv.approved_at) into since from public.publication_version pv
   where pv.cycle_id = p_cycle
     and pv.id > coalesce((select max(y.id) from public.publication_version y where y.cycle_id = p_cycle
                           and coalesce(y.snapshot ->> 'apply_url', y.snapshot ->> 'official_url') is distinct from target), 0);
  hours := extract(epoch from now() - coalesce(since, now())) / 3600;
  outcome := case when blocked or not allowed or c.status in ('withdrawn','quarantined') then 'blocked'
                  when c.status in ('closed','archived') then 'closed'
                  when c.status <> 'published' then 'blocked'
                  when risk >= 20 and hours < 72 then 'interstitial'
                  else 'redirect' end;
  -- the decision above is final; everything below only decides how (and whether) the click is recorded
  if p_ua_class = 'limited' then
    overflow := 'rate_limited';
  elsif (select count(*) from (select 1 from public.click where cycle_id = p_cycle and ip_hash = p_ip_hash and wat_day = today limit ip_cap) i) >= ip_cap then
    overflow := 'ip_cap';
  else
    if p_is_head then filtered := true; why := 'head';
    elsif p_ua_class in ('bot','scanner','preview','prefetch') then filtered := true; why := p_ua_class;
    elsif exists (select 1 from public.click where cycle_id = p_cycle and ip_hash = p_ip_hash and at > now() - interval '10 seconds') then
      filtered := true; why := 'burst';
    elsif outcome <> 'redirect' then filtered := true; why := outcome;     -- refused or interstitial: never a delivered click
    elsif (select count(*) from (select 1 from public.click where cycle_id = p_cycle and at > now() - burst_window and not is_filtered
                                   and net_hash is not distinct from net limit burst_max) b) >= burst_max then
      filtered := true; why := 'cycle_burst';
    end if;
    if filtered then
      logged := public.consume_quota('go_filtered:' || p_cycle, filtered_cap, today);
      if not logged then overflow := 'filtered_cap'; end if;
    else
      logged := public.consume_quota('go_click:' || p_cycle, day_cap, today);
      if not logged then overflow := 'day_cap'; end if;
    end if;
  end if;
  if logged then
    if p_placement is not null and exists (select 1 from public.v_active_placement ap where ap.placement_id = p_placement and ap.cycle_id = p_cycle) then
      pl := p_placement;
    end if;
    insert into public.click(cycle_id, token, channel, placement_id, ip_hash, user_agent_class, is_filtered, filter_reason, outcome, net_hash)
    values (p_cycle, case when p_token ~ '^[A-Za-z0-9_-]{1,64}$' then p_token end,
            case when p_channel ~ '^[a-z0-9_-]{1,20}$' then p_channel when p_channel is not null then 'other' end,
            pl, left(p_ip_hash, 128), left(p_ua_class, 20), filtered, why, outcome, net);
  else
    insert into public.click_overflow(cycle_id, wat_day, reason, n) values (p_cycle, today, overflow, 1)
    on conflict (cycle_id, wat_day, reason) do update set n = public.click_overflow.n + 1;
  end if;
  return jsonb_build_object('found', true, 'status', c.status, 'url', target, 'risk_score', risk, 'slug', snap ->> 'programme_slug',
    'published_hours_ago', hours, 'blocklisted', blocked, 'allowed', allowed,
    'official_domain', org, 'allowed_domains', to_jsonb(allowed_hosts), 'outcome', outcome, 'logged', logged);
end $$;

notify pgrst, 'reload schema';
