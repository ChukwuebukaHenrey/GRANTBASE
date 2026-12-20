-- Staging only. Install after staging-hack-club.sql and app.daily_ops_items().
-- No outbound requests, draft creation, approvals, notifications or status changes.
do $$ begin
  if to_regclass('app.hack_club_snapshot') is null or to_regprocedure('app.daily_ops_items()') is null then
    raise exception 'Requires staging Hack Club collection and daily operations checks';
  end if;
end $$;

create table if not exists app.daily_review_summary (
  singleton boolean primary key default true check (singleton),
  generated_at timestamptz not null,
  counts jsonb not null
);
alter table app.daily_review_summary enable row level security;
revoke all on app.daily_review_summary from public, anon, authenticated, service_role;

-- Compare the same instants even when a reviewer published from another time zone.
-- Older approved snapshots predate deadline_on and open_when_checked.
create or replace function app.daily_comparable(doc jsonb) returns jsonb
language sql stable strict set search_path=pg_catalog,pg_temp set timezone='UTC' as $$
  select '{"deadline_on":null,"open_when_checked":false}'::jsonb || (doc - 'version_id' - 'status')
    || jsonb_build_object('last_checked_at',(doc->>'last_checked_at')::timestamptz,
      'deadline_at',(doc->>'deadline_at')::timestamptz,'opens_at',(doc->>'opens_at')::timestamptz,
      'evidence',coalesce((select jsonb_agg(e || jsonb_build_object('retrieved_at',(e->>'retrieved_at')::timestamptz) order by n)
        from jsonb_array_elements(doc->'evidence') with ordinality r(e,n)),'[]'::jsonb))
$$;
revoke all on function app.daily_comparable(jsonb) from public,anon,authenticated,service_role;

-- Use working dates for pending drafts. For live listings use only the latest
-- approved facts, just as expire_cycles does. A draft edit cannot reset a timer.
create or replace function app.daily_cycle_items(p_now timestamptz) returns setof jsonb
language sql stable set search_path = pg_catalog, pg_temp set timezone='UTC' as $$
  with cycles as (
    select c.id, c.status, coalesce(v.doc->>'programme_name',p.name) as title,
      case when v.doc is null then c.deadline_at else v.deadline_at end as timed,
      case when v.doc is null then c.deadline_on else (v.doc->>'deadline_on')::date end as dated,
      case when v.doc is null then c.rolling else (v.doc->>'rolling')::boolean end as rolling,
      case when v.doc is null then c.open_when_checked else coalesce((v.doc->>'open_when_checked')::boolean,false) end as weekly,
      case when v.doc is null then c.last_checked_at else (v.doc->>'last_checked_at')::timestamptz end as checked,
      c.open_when_checked as working_weekly,
      -- Keep the approved dates in force until a reviewer republishes.
      case when v.doc is not null then
        app.daily_comparable(v.doc) is distinct from app.daily_comparable(app.cycle_snapshot(c.id))
      else false end as edited
    from public.cycle c join public.programme p on p.id=c.programme_id
    left join public.v_public_cycle v on c.status='published' and v.cycle_id=c.id
    where c.status in ('draft','in_review','quarantined','published','closed')
  ), timing as (
    select *, checked + interval '168 hours' as expires,
      timed <= p_now or dated < (p_now at time zone 'Africa/Lagos')::date as expired,
      timed <= p_now + interval '48 hours' or dated <= (p_now at time zone 'Africa/Lagos')::date + 2 as soon,
      (timed is null and dated is null and not rolling and not weekly) or (rolling and timed is not null) as invalid
    from cycles
  ), tasks as (
    select id,title,status as queue,
      case when expired or invalid then 'deadline' else 'review' end as kind,
      case when expired then 'The deadline has passed. Check for an official extension before approval.'
           when invalid then 'Confirm a single deadline or registration policy with the organiser.'
           when weekly then 'Confirm open registration and record fresh official evidence before approval.'
           when rolling then 'Verify rolling admission, eligibility and fees with the organiser.'
           when dated is not null then 'Verify the closing date of ' || to_char(dated,'DD Mon YYYY') || ' WAT. No time was supplied.'
           else 'Verify the deadline, eligibility, fees and application link before approval.' end as detail,
      case when expired or soon then 'high' when invalid or status='in_review' then 'normal' else 'low' end as priority,
      timed as due_at
    from timing where status in ('draft','in_review')
    union all
    select id,title,case when working_weekly then 'registrations' else status end,'registration',
      case when status='quarantined' then 'Hidden. Review the hold and obtain fresh registration evidence before republishing.'
           when checked is null or expires <= p_now then 'Registration check overdue. Confirm availability with the organiser.'
           else 'Weekly check due soon. Record fresh evidence that registration is still open.' end,
      case when status='quarantined' or checked is null or expires <= p_now then 'high' else 'normal' end,expires
    from timing where weekly and (status='quarantined' or
      (status='published' and (checked is null or expires <= p_now + interval '48 hours')))
    union all
    select id,title,'quarantined','quarantine','Hidden. Investigate the hold and verify the official source.', 'high',null
    from timing where status='quarantined' and not weekly
    union all
    select id,title,'published','correction',
      'The working copy differs from the public listing. Check the proposed changes against the official evidence before publishing.',
      'normal',null from timing where status='published' and edited
    union all
    select id,title,'published','deadline',
      case when expired then 'Published past the approved deadline. Check expiry and any official extension.'
           else 'The published deadline and registration policy need verification.' end,'high',timed
    from timing where status='published' and (expired or invalid)
    union all
    select id,title,'stale','stale','Recheck the official page, eligibility and application link.', 'normal',checked + interval '720 hours'
    from timing where status='published' and not weekly and not coalesce(expired,false) and not invalid
      and (checked is null or checked < p_now - interval '720 hours')
    union all
    select t.id,t.title,'rules','eligibility','A second reviewer must independently check the linked eligibility evidence.', 'normal',null
    from timing t join public.eligibility_spec s on s.cycle_id=t.id
    where not s.verified and s.evidence_id is not null
  )
  select jsonb_strip_nulls(jsonb_build_object('kind',kind,'queue',queue,'cycle_id',id,'priority',priority,
    'title',title,'detail',detail,'due_at',due_at)) from tasks
$$;
revoke all on function app.daily_cycle_items(timestamptz) from public, anon, authenticated, service_role;

-- A damaged event must not prevent review of the catalogue. Match the
-- collector's UTC format without relying on pg_input_is_valid (Postgres 16+).
create or replace function app.daily_event_at(raw text) returns timestamptz
language plpgsql immutable strict set search_path = pg_catalog, pg_temp as $$
begin
  if raw ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{3})?Z$' then
    return raw::timestamptz;
  end if;
  return null;
exception when data_exception then return null;
end $$;
revoke all on function app.daily_event_at(text) from public, anon, authenticated, service_role;

-- Discovery is restricted to the existing permitted snapshot. Compare every
-- cycle (including hidden/closed ones) and the latest approved identity.
create or replace function app.daily_hack_club_items(p_now timestamptz) returns setof jsonb
language sql stable set search_path = pg_catalog, pg_temp as $$
  with events as materialized (
    select e->>'external_id' as external_id, btrim(e->>'title') as title,
      regexp_replace(lower(e->>'title'),'[^a-z0-9]','','g') as title_key,
      app.site_host(app.url_host(e->>'url')) as host, app.link_key(e->>'url') as link,
      app.daily_event_at(e->>'starts_at') as starts, app.daily_event_at(e->>'ends_at') as ends
    from app.hack_club_snapshot s cross join lateral jsonb_array_elements(s.leads) e
    where s.checked_at > p_now - interval '26 hours' and s.checked_at <= p_now + interval '1 minute'
      and (e @> '{"virtual":true}' or e @> '{"hybrid":true}' or e->>'country_code'='NG')
      and jsonb_typeof(e->'external_id')='string' and e->>'external_id' ~ '^[a-zA-Z0-9_-]{1,128}$' and jsonb_typeof(e->'title')='string'
      and length(btrim(e->>'title')) between 1 and 200 and e->>'title' !~ '[<>@[:cntrl:]]'
      and app.valid_https_url(e->>'url')
      and app.url_host(e->>'url') !~ '(^|\.)devpost\.com$|\.(local|localhost|internal|invalid|test|onion|arpa)$'
  ), active as materialized (
    select *,not app.is_shared_host(host) and not app.is_public_suffix(host) as own_site
    from events where starts < ends and ends > p_now
  ), known as materialized (
    select regexp_replace(lower(k.name),'[^a-z0-9]','','g') as title_key, replace(k.slug,'-','') as slug_key,
      app.site_host(k.domain) as org_host, app.site_host(app.url_host(k.url)) as host, app.link_key(k.url) as link
    from public.cycle c join public.programme p on p.id=c.programme_id
    left join public.organisation o on o.id=p.org_id
    left join lateral (select snapshot from public.publication_version where cycle_id=c.id order by id desc limit 1) v on true
    cross join lateral (values
      (p.name,p.slug,o.official_domain,c.official_url),
      (p.name,p.slug,o.official_domain,p.official_home_url),
      (v.snapshot->>'programme_name',v.snapshot->>'programme_slug',v.snapshot->>'official_domain',v.snapshot->>'official_url')
    ) k(name,slug,domain,url) where k.url is not null
  ), leads as (
    select distinct on (external_id) * from active e
    where not exists (
      select from known k where (e.title_key<>'' and e.title_key in (k.title_key,k.slug_key))
        or e.link=k.link or (e.own_site and (e.host in (k.host,k.org_host)
          or right(k.host,length(e.host)+1)='.'||e.host))
    ) order by external_id,starts,link
  )
  select distinct on (link,starts) jsonb_build_object(
    'kind','hackathon','queue','hackathons','priority','normal','title',title,'external_id',external_id,
    'attribution',jsonb_build_object('name','Hack Club Hackathons','url','https://hackathons.hackclub.com/'),
    'detail',case
      -- A manual check found a different date for this occurrence. Do not
      -- suppress the event or carry the warning into later editions.
      when external_id='3kjIky' and host='nextgenstem.xyz' and ends=timestamptz '2027-01-02 23:59:00Z'
        then 'Date conflict. The organiser listed 28 Nov 2026. Hold for confirmation of dates and eligibility.'
      else 'Check eligibility, fees and the registration deadline with the organiser. Event dates alone do not confirm registration.'
    end)
  from leads order by link,starts,external_id
$$;
revoke all on function app.daily_hack_club_items(timestamptz) from public, anon, authenticated, service_role;

-- Rebuildable API metadata. Human decisions stay in the backed-up source_lead table.
create table if not exists app.source_api_presence (
  lead_id bigint primary key references public.source_lead(id) on delete cascade,
  seen_at timestamptz not null default now(),
  opens_at timestamptz, closes_at timestamptz,
  check ((opens_at is null and closes_at is null) or
         (opens_at is not null and closes_at is not null and opens_at < closes_at))
);
alter table app.source_api_presence enable row level security;
revoke all on app.source_api_presence from public,anon,authenticated,service_role;

-- Review and daily counts must agree. A source disappearing from a valid
-- response hides it immediately. A failed refresh cannot extend its lifetime.
create or replace view app.current_source_leads as
  select l.id,l.source_id,l.title,l.url,l.discovered_at,l.decision,a.opens_at,a.closes_at
  from public.source_lead l join public.source_feed f using(source_id)
  join public.source s on s.id=l.source_id
  left join app.source_api_presence a on a.lead_id=l.id
  where s.collection_method <> 'api' or (
    f.enabled and s.active and s.permission_status='allowed' and s.url=f.url
    and a.seen_at > now()-interval '26 hours' and a.seen_at <= now()+interval '1 minute'
    and (a.closes_at is null or a.closes_at > now()));
revoke all on app.current_source_leads from public,anon,authenticated,service_role;

create or replace function public.staging_source_leads()
returns table(id bigint,source_id uuid,title text,url text,discovered_at timestamptz,decision text,
              opens_at timestamptz,closes_at timestamptz)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select * from app.current_source_leads where app.is_staff()
$$;
revoke all on function public.staging_source_leads() from public,anon,authenticated,service_role;
grant execute on function public.staging_source_leads() to authenticated;

-- Aggregate untrusted intake. Never project contacts, raw notes, URLs or
-- reporter details. The source queues apply their own role checks on open.
create or replace function app.daily_review_payload() returns jsonb
language sql stable set search_path = pg_catalog, pg_temp set timezone='UTC' as $$
  with intake(kind,title,detail,priority,n) as (
    select 'reports','Open reports','Review reported listing issues.','high',count(*) from public.report where status='open'
    union all
    select 'submissions','New submissions','Verify the organiser and supporting evidence.','normal',count(*)
    from public.submission where status='new'
    union all
    select 'source_leads','Collected leads','Check for duplicates and verify the official source.','normal',count(*)
    from app.current_source_leads l join public.source_feed f using(source_id) join public.source s on s.id=f.source_id
    where l.decision is null and f.enabled and s.active and s.permission_status='allowed' and s.url=f.url
      and app.url_host(l.url) !~ '(^|\.)devpost\.com$' and app.url_host(f.url) !~ '(^|\.)devpost\.com$'
  ), tasks(item) as (
    select * from app.daily_cycle_items(now())
    union all select * from app.daily_hack_club_items(now())
    union all select jsonb_build_object('kind','service','queue','source_feeds','priority','normal',
        'title','Review an automated source','detail','Check permission and the last result in Source feeds before retrying.')
      where exists(select from public.source_feed f join public.source s on s.id=f.source_id
        where s.collection_method='api' and (f.last_result='denied' or (f.enabled and (
          f.last_result in ('unreachable','invalid_feed') or
          coalesce(s.last_checked_at,s.created_at)<now()-interval '26 hours'))))
    union all select jsonb_build_object('kind',kind,'queue',kind,'title',title,'priority',priority,
      'count',n,'detail',n || ' pending. ' || detail) from intake where n > 0
    union all select jsonb_strip_nulls(to_jsonb(o)) from jsonb_to_recordset(app.daily_ops_items())
      o(kind text,title text,detail text,queue text,cycle_id uuid,priority text,due_at timestamptz)
  ), totals as (
    select item->>'kind' as kind,sum(coalesce((item->>'count')::bigint,1)) as n from tasks group by 1
  )
  select jsonb_build_object('generated_at',now(),
    'last_run_at',(select generated_at from app.daily_review_summary),
    'counts',coalesce((select jsonb_object_agg(kind,n) from totals),'{}'::jsonb),
    'items',coalesce(jsonb_agg(item order by
      case item->>'priority' when 'high' then 1 when 'normal' then 2 else 3 end,
      (item->>'due_at')::timestamptz, item->>'title',item->>'kind',item->>'cycle_id',item->>'external_id'),'[]'::jsonb))
  from tasks
$$;
revoke all on function app.daily_review_payload() from public, anon, authenticated, service_role;

-- One private summary only. The RPC always recomputes decisions and dates.
create or replace function app.capture_daily_review() returns void
language sql set search_path = pg_catalog, pg_temp as $$
  insert into app.daily_review_summary(generated_at,counts)
    values (now(),app.daily_review_payload()->'counts')
  on conflict (singleton) do update set generated_at=excluded.generated_at,counts=excluded.counts
    where daily_review_summary.generated_at <= excluded.generated_at
$$;
revoke all on function app.capture_daily_review() from public, anon, authenticated, service_role;

create or replace function public.daily_review() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if not app.is_admin() then raise exception 'GB020 admin only' using errcode='42501'; end if;
  return app.daily_review_payload();
end $$;
revoke all on function public.daily_review() from public, anon, authenticated, service_role;
grant execute on function public.daily_review() to authenticated;

-- 06:35 WAT, twenty minutes after the Hack Club ingest.
select cron.schedule('daily-review','35 5 * * *','select app.capture_daily_review()');
notify pgrst, 'reload schema';
