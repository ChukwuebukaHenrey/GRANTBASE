-- Staging only. Apply after staging-dispatch.sql in a transaction.
-- The dispatcher has a second, exact URL allowlist. No fetching from SQL.
do $$ begin
  if to_regprocedure('app.enqueue_staging_dispatch()') is null then
    raise exception 'Requires staging dispatch';
  end if;
end $$;

-- One current observation per cycle. No bodies, excerpts, URLs or provider errors.
create table if not exists app.link_check (
  cycle_id uuid primary key references public.cycle(id) on delete cascade,
  version_id bigint not null,
  claimed_at timestamptz not null,
  checked_at timestamptz,
  outcome text check (outcome in ('matched','reachable_only','missing','gone','changed',
    'blocked','redirect','partial','unavailable','skipped')),
  failures integer not null default 0
);
alter table app.link_check enable row level security;
revoke all on app.link_check from public, anon, authenticated, service_role;

create or replace view app.link_targets as
  select v.cycle_id, v.version_id, v.doc->>'programme_name' as title, v.doc->>'official_url' as url,
    (select e->>'quote' from jsonb_array_elements(v.doc->'evidence') e
      where e->>'url'=v.doc->>'official_url'
        and e->>'field'=case when (v.doc->>'open_when_checked')::boolean then 'open_status'
                             when v.deadline_at is not null or v.doc->>'deadline_on' is not null then 'deadline' end
      order by (e->>'retrieved_at')::timestamptz desc limit 1) as excerpt,
    coalesce((v.doc->>'open_when_checked')::boolean,false) as registration,
    coalesce(v.doc->>'apply_url'<>v.doc->>'official_url',false) as manual_apply,
    v.doc->>'official_url' in ('https://phd.pages.ista.ac.at/phd-application-admission/',
                                'https://phd.pages.ista.ac.at/scientific-internships/') as permitted
  from public.v_public_cycle v
    left join app.publication_subject s on s.version_id=v.version_id
    -- Legacy approvals lack subject IDs. Require an unambiguous snapshot name
    -- and domain. A subsequent edit to the draft's parent cannot redirect a check.
    join public.organisation o on o.official_domain=v.doc->>'official_domain'
      and (o.id=s.organisation_id or (s.version_id is null and o.name=v.doc->>'org_name'
           and not exists (select from public.organisation other where other.id<>o.id
             and other.official_domain=o.official_domain and other.name=o.name)))
  where v.status='published' and o.verified_at is not null
    and app.valid_https_url(v.doc->>'official_url')
    and app.host_allowed(v.doc->>'official_url', o.official_domain, '{}')
    and not app.is_secondary_url(v.doc->>'official_url')
    and not exists (select from public.source src where src.permission_status in ('restricted','forbidden')
      and app.site_host(app.url_host(src.url)) = any(app.host_suffixes(app.site_host(app.url_host(v.doc->>'official_url')))))
    and not exists (select from public.edge_blocklist b where b.cycle_id=v.cycle_id)
    and (v.deadline_at>now() or (v.doc->>'deadline_on')::date >= (now() at time zone 'Africa/Lagos')::date
      or (v.doc->>'rolling')::boolean or ((v.doc->>'open_when_checked')::boolean
          and (v.doc->>'last_checked_at')::timestamptz > now()-interval '168 hours'));
revoke all on app.link_targets from public, anon, authenticated, service_role;

-- Concurrent calls share the same daily budget. Keep yesterday's observation
-- until the new batch completes. A new approval never inherits a previous flag.
create or replace function public.claim_link_checks() returns jsonb
language sql security definer set search_path = pg_catalog, pg_temp as $$
  with targets as materialized (
    -- Keep manual targets in the review queue. Even an older dispatcher receives
    -- neither their address nor a comparison excerpt. See docs/sources.md.
    select * from app.link_targets
  ),
  claimed as (
    insert into app.link_check as old(cycle_id,version_id,claimed_at)
      select cycle_id,version_id,now() from targets order by cycle_id
    on conflict(cycle_id) do update set claimed_at=now(), version_id=excluded.version_id,
      checked_at=case when old.version_id=excluded.version_id then old.checked_at end,
      outcome=case when old.version_id=excluded.version_id then old.outcome end,
      failures=case when old.version_id=excluded.version_id then old.failures else 0 end
    where (old.version_id<>excluded.version_id or old.outcome is distinct from 'blocked')
      and (old.claimed_at < date_trunc('day', now(), 'UTC')
       or (old.claimed_at < now()-interval '15 minutes'
           and (old.checked_at is null or old.checked_at<old.claimed_at)))
    returning cycle_id,version_id,claimed_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('cycle_id',cycle_id,'version_id',version_id::text,
    'claimed_at',claimed_at,'url',case when permitted then url end,
    'registration',registration,'excerpt',case when permitted then excerpt end)), '[]')
  from targets join claimed using(cycle_id,version_id)
$$;

-- An old, replayed or superseded response cannot clear a newer observation.
create or replace function public.record_link_checks(p_results jsonb) returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare recorded integer;
begin
  update app.link_check c set checked_at=now(), outcome=r.outcome,
    failures=case when r.outcome in ('blocked','redirect','partial','unavailable') then c.failures+1 else 0 end
  from jsonb_to_recordset(p_results) as r(cycle_id uuid, version_id bigint, claimed_at timestamptz, outcome text)
    join app.link_targets t using(cycle_id,version_id)
  where c.cycle_id=r.cycle_id and c.version_id=r.version_id and c.claimed_at=r.claimed_at
    and (c.checked_at is null or c.checked_at<c.claimed_at)
    and (t.permitted or r.outcome='skipped')
    and c.claimed_at>now()-interval '5 minutes' and r.outcome is not null;
  get diagnostics recorded = row_count;
  return recorded;
end $$;
revoke all on function public.claim_link_checks(),public.record_link_checks(jsonb) from public,anon,authenticated;
grant execute on function public.claim_link_checks(),public.record_link_checks(jsonb) to service_role;

create or replace function app.link_review_items() returns jsonb
language sql stable set search_path = pg_catalog, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind','link','title',t.title,'queue','published',
    'cycle_id',t.cycle_id,'priority',case when outcome in ('missing','gone','changed') then 'high'
           when outcome='skipped' then 'low' else 'normal' end,
    'detail',concat_ws(' ',case outcome
      when 'missing' then 'The official page returned 404. Check the link before changing the listing.'
      when 'gone' then 'The official page returned 410. Check for a replacement page.'
      when 'changed' then 'The official page may have changed. Compare the saved ' ||
        case when registration then 'registration' else 'deadline' end || ' quote with the current wording.'
      when 'skipped' then 'This exact URL needs approval for automatic checks. Review it manually.'
      when 'redirect' then 'The organiser redirects the link. Verify the destination manually.'
      when 'blocked' then 'The site limits automated requests. Open the page manually.'
      when 'partial' then 'The automated check could not read enough of the page. Check it in a browser.'
      when 'unavailable' then 'The automated check could not reach the official page. Try it manually.' end,
      case when manual_apply then 'Check the separate application link manually.' end))
    order by t.cycle_id), '[]')
  from app.link_targets t left join app.link_check using(cycle_id,version_id)
  where manual_apply or outcome in ('missing','gone','changed','skipped','blocked') or failures>=2
$$;
create or replace function app.link_check_health() returns jsonb
language sql stable set search_path = pg_catalog, pg_temp as $$
  select jsonb_build_object('eligible',count(*),'checked',count(*) filter(where outcome<>'skipped'),
    'matched',count(*) filter(where outcome='matched'),
    'reachable_only',count(*) filter(where outcome='reachable_only'),
    'missing',count(*) filter(where outcome in ('missing','gone')),
    'changed',count(*) filter(where outcome='changed'),
    'inconclusive',count(*) filter(where failures>0),
    'skipped',count(*) filter(where outcome='skipped'), 'manual_apply',count(*) filter(where manual_apply),
    'late',count(*) filter(where outcome is distinct from 'blocked' and (checked_at is null or checked_at<now()-interval '26 hours')),
    'last_checked_at',max(checked_at) filter(where outcome<>'skipped'))
  from app.link_targets left join app.link_check using(cycle_id,version_id)
$$;
revoke all on function app.link_review_items(),app.link_check_health() from public,anon,authenticated,service_role;
notify pgrst, 'reload schema';
