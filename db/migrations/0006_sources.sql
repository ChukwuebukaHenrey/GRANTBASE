-- Source registry, re-check queue and duplicate-candidate detection.
-- A source is a place where opportunities are found (an official page, a portal, a feed, an aggregator).
-- Sources are leads for editors; only primary (official/organiser) pages may back a published fact.
-- Reference: docs/13-sources.md
--
-- Decisions recorded here:
--  * No pg_trgm. It is available on plain Postgres 16 and on Supabase, but Supabase installs extensions into the
--    `extensions` schema and plain Postgres into `public`, so qualified calls would differ per environment.
--    Duplicate detection uses deterministic token sets instead (indexed with a built-in GIN array index).
--  * Collection is manual only for now (constraint source_collection_manual_only). Automated methods are listed
--    so the codes are reserved; a later migration drops that constraint once the permission policy allows it.
--  * Secondary sources (aggregators, non-official pages) can never back evidence: checked when evidence is
--    written and again when publish_cycle() writes a publication_version (GB037). Nobody can override it.

-- ================================================================ helpers (app schema, not exposed)
-- Every host a URL host sits under: 'a.b.example.org' -> {a.b.example.org, b.example.org, example.org}
create or replace function app.host_suffixes(h text) returns text[] language sql immutable as $$
  select coalesce(array_agg(array_to_string(parts[i:], '.') order by i), '{}')
  from (select string_to_array(lower(h), '.') as parts) x, generate_series(1, greatest(cardinality(x.parts) - 1, 0)) i $$;

-- Hosts many unrelated organisations share (forms, link shorteners, social and blog platforms). Two links on one of
-- these hosts say nothing about being the same opportunity.
create or replace function app.is_shared_host(h text) returns boolean language sql immutable as $$
  select regexp_replace(lower(coalesce(h, '')), '^www\.', '') in (
      'docs.google.com', 'forms.gle', 'sites.google.com', 'drive.google.com', 'forms.office.com', 'forms.microsoft.com',
      'typeform.com', 'jotform.com', 'form.jotform.com', 'airtable.com', 'eventbrite.com', 'bit.ly', 'tinyurl.com',
      'linktr.ee', 'medium.com', 'facebook.com', 'm.facebook.com', 'instagram.com', 'linkedin.com', 'x.com',
      'twitter.com', 't.me', 'wa.me', 'chat.whatsapp.com', 'youtube.com', 'github.com', 'notion.site')
    or lower(coalesce(h, '')) ~ '\.(typeform\.com|notion\.site|wordpress\.com|blogspot\.com|substack\.com)$' $$;

-- First four-digit year (1900-2099) in a text, e.g. '2027 intake' -> 2027.
create or replace function app.year_in(t text) returns int language sql immutable as $$
  select (substring(t from '\m((?:19|20)[0-9]{2})\M'))::int $$;

create or replace function app.local_year(ts timestamptz, tz text) returns int language sql stable as $$
  select extract(year from ts at time zone coalesce(tz, 'Africa/Lagos'))::int $$;

-- Normalised title as a sorted set of tokens. Lowercase; '&' -> 'and'; years, ordinals and bare numbers removed;
-- punctuation splits words; simple plural folding ('scholarships' -> 'scholarship'); filler words removed.
-- Opportunity words (scholarship, fellowship, ...) are KEPT: a funder's scholarship and its fellowship are different
-- programmes (see app.type_conflict).
create or replace function app.title_tokens(p text) returns text[] language sql immutable parallel safe as $$
  select coalesce(array_agg(distinct w order by w), '{}')
  from (select case when length(w) > 3 and w ~ '[^s]s$' then left(w, -1) else w end as w
        from regexp_split_to_table(
               regexp_replace(
                 regexp_replace(replace(lower(coalesce(p, '')), '&', ' and '), '\m(19|20)[0-9]{2}\M', ' ', 'g'),
                 '[^a-z0-9]+', ' ', 'g'), ' ') as w) x
  where length(w) > 1 and w !~ '^[0-9]+(st|nd|rd|th)?$'
    and w not in ('the', 'of', 'for', 'and', 'an', 'in', 'on', 'to', 'at', 'by', 'with', 'from', 'programme', 'program',
                  'scheme', 'call', 'intake', 'cohort', 'edition', 'annual', 'application', 'apply', 'now', 'open') $$;

-- |a ∩ b| / |a ∪ b| for two token sets.
create or replace function app.jaccard(a text[], b text[]) returns numeric language sql immutable as $$
  select case when coalesce(cardinality(a), 0) = 0 or coalesce(cardinality(b), 0) = 0 then 0::numeric
    else (select count(*) from (select unnest(a) intersect select unnest(b)) i)::numeric
       / (select count(*) from (select unnest(a) union select unnest(b)) u) end $$;

-- True when both titles name an opportunity kind and they share none ('... Scholarship' vs '... Fellowship').
create or replace function app.type_conflict(a text[], b text[]) returns boolean language sql immutable as $$
  with tw as (select array['scholarship','fellowship','internship','apprenticeship','grant','award','prize','bursary',
                           'competition','hackathon','bootcamp','conference','summit','training','exchange','accelerator',
                           'incubator','residency','challenge','job'] as w)
  select (a && w) and (b && w) and not exists (select 1 from unnest(a) x where x = any (b) and x = any (w)) from tw $$;

-- Same intake? Exact deadlines within 60 days, else equal label years, else equal deadline years; null = can't tell.
create or replace function app.same_intake(a_deadline timestamptz, a_label_year int, a_deadline_year int,
                                           b_deadline timestamptz, b_label_year int, b_deadline_year int) returns boolean
language sql immutable as $$
  select case when a_deadline is not null and b_deadline is not null then abs(extract(epoch from a_deadline - b_deadline)) <= 60 * 86400
              when a_label_year is not null and b_label_year is not null then a_label_year = b_label_year
              when a_deadline_year is not null and b_deadline_year is not null then a_deadline_year = b_deadline_year
         end $$;

create or replace function app.append_only() returns trigger language plpgsql as $$
begin raise exception '% is append-only', tg_table_name using errcode = '42501'; end $$;

-- ================================================================ tables
create table public.source (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid references public.organisation(id),
  name text not null check (length(name) between 3 and 160),
  url text not null check (length(url) <= 2000 and url ~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:[0-9]{1,5})?([/?#]\S*)?$'),
  kind text not null check (kind in ('official_page','portal','rss','newsletter','social','aggregator','partner')),
  is_primary boolean not null default false,          -- official/organiser source; only primary pages may be evidence
  disciplines text[] not null default '{}',           -- hints for editors; codes checked against the taxonomy (trigger)
  levels text[] not null default '{}',
  countries text[] not null default '{}' check (app.all_iso2(countries)),
  ng_states text[] not null default '{}' check (app.all_iso2(ng_states)),
  collection_method text not null default 'manual_check'
    check (collection_method in ('manual_check','rss_poll','email_ingest','partner_feed','api')),
  permission_status text not null default 'unknown' check (permission_status in ('unknown','allowed','restricted','forbidden')),
  permission_basis text check (permission_basis in ('robots_txt','terms_of_service','written_permission','official_public_notice','partner_agreement')),
  permission_note text check (length(permission_note) <= 1000),
  permission_checked_at timestamptz, permission_checked_by uuid references auth.users(id),   -- stamped by trigger
  check_every_days int not null default 14 check (check_every_days between 1 and 365),
  last_checked_at timestamptz,                         -- set only by record_source_check()
  next_check_due timestamptz not null,                 -- maintained by trigger: created_at if never checked, else last + interval
  active boolean not null default true,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint source_collection_manual_only check (collection_method = 'manual_check'),
  constraint source_aggregator_not_primary check (kind <> 'aggregator' or not is_primary),
  constraint source_official_is_primary check (kind <> 'official_page' or is_primary),
  constraint source_permission_has_basis check (permission_status = 'unknown' or permission_basis is not null));
create unique index source_url_key on public.source (lower(url));

create table public.source_check (                     -- append-only log of every manual check
  id bigserial primary key,
  source_id uuid not null references public.source(id),
  checked_by uuid references auth.users(id),
  checked_at timestamptz not null default now(),
  outcome text not null check (outcome in ('no_change','new_cycle_found','changed','closed','unreachable')),
  note text check (length(note) <= 1000),
  cycle_id uuid references public.cycle(id));

-- Where the editor found this cycle (a lead). Evidence still has to come from the official page.
alter table public.cycle add column source_id uuid references public.source(id);

-- ================================================================ triggers
create or replace function app.source_before_write() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare bad text[];
begin
  select array_agg(x) into bad from unnest(new.disciplines) x where not exists (select 1 from public.discipline d where d.code = x);
  if bad is not null then raise exception 'unknown discipline code(s): %', bad using errcode = '23514'; end if;
  select array_agg(x) into bad from unnest(new.levels) x where not exists (select 1 from public.study_level l where l.code = x);
  if bad is not null then raise exception 'unknown study level code(s): %', bad using errcode = '23514'; end if;
  select array_agg(x) into bad from unnest(new.ng_states) x where not exists (select 1 from public.ng_state s where s.code = x);
  if bad is not null then raise exception 'unknown state code(s): %', bad using errcode = '23514'; end if;
  if tg_op = 'INSERT' then
    if new.permission_status <> 'unknown' then
      new.permission_checked_at := now(); new.permission_checked_by := auth.uid();
    else
      new.permission_checked_at := null; new.permission_checked_by := null;
    end if;
  else
    new.created_at := old.created_at; new.created_by := old.created_by; new.updated_at := now();
    if new.permission_status is distinct from old.permission_status or new.permission_basis is distinct from old.permission_basis
       or new.permission_note is distinct from old.permission_note then
      new.permission_checked_at := now(); new.permission_checked_by := auth.uid();
    end if;
  end if;
  new.next_check_due := case when new.last_checked_at is null then new.created_at
                             else new.last_checked_at + make_interval(days => new.check_every_days) end;
  return new;
end $$;
create trigger source_before_write before insert or update on public.source for each row execute function app.source_before_write();

-- Audit like cycles. Routine check bookkeeping is skipped: source_check already records it.
create or replace function app.audit_source() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare changed text[];
begin
  if tg_op = 'UPDATE' then
    select array_agg(k) into changed from jsonb_each(to_jsonb(new)) n(k, v)
     where to_jsonb(old) -> k is distinct from v and k not in ('updated_at', 'last_checked_at', 'next_check_due');
    if changed is null then return new; end if;
  end if;
  insert into public.admin_event(actor, action, entity, entity_id, detail)
  values (auth.uid(), tg_op, 'source', new.id::text, jsonb_build_object('changed', changed));
  return new;
end $$;
create trigger source_audit after insert or update on public.source for each row execute function app.audit_source();

create trigger source_check_append_only before update or delete on public.source_check for each row execute function app.append_only();
create trigger source_check_no_truncate before truncate on public.source_check for each statement execute function app.append_only();

-- Is this URL from a secondary source? Aggregators: the whole host (and its subdomains). Other non-primary sources
-- (a blog's social page, a partner's newsletter): anything under the registered URL.
create or replace function app.is_secondary_url(p_url text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.source s
    where app.url_host(s.url) = any (app.host_suffixes(app.url_host(p_url))) and not s.is_primary
      and (s.kind = 'aggregator'
           or (left(lower(p_url), length(rtrim(lower(s.url), '/'))) = rtrim(lower(s.url), '/')
               and (length(p_url) = length(rtrim(s.url, '/'))
                    or substr(p_url, length(rtrim(s.url, '/')) + 1, 1) in ('/', '?', '#'))))) $$;

create or replace function app.guard_evidence_source() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if app.is_secondary_url(new.url) then
    raise exception 'GB037 evidence % is from a secondary source; quote the official page', new.url;
  end if;
  return new;
end $$;
create trigger cycle_evidence_source_guard before insert or update of url on public.cycle_evidence
  for each row execute function app.guard_evidence_source();

-- Backstop at publish time: a source may be marked aggregator after its URL was used as evidence.
create or replace function app.guard_publish_evidence() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare bad text;
begin
  select e.url into bad from public.cycle_evidence e where e.cycle_id = new.cycle_id and app.is_secondary_url(e.url) limit 1;
  if bad is not null then
    raise exception 'GB037 evidence % is from a secondary source; replace it with the official page before publishing', bad;
  end if;
  return new;
end $$;
create trigger publication_version_evidence_guard before insert on public.publication_version
  for each row execute function app.guard_publish_evidence();

-- ================================================================ staff functions
create or replace function public.record_source_check(p_source uuid, p_outcome text, p_note text default null, p_cycle uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.source; v_id bigint; v_due timestamptz;
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  if p_outcome is null or p_outcome not in ('no_change','new_cycle_found','changed','closed','unreachable') then
    raise exception 'GB036 outcome must be no_change, new_cycle_found, changed, closed or unreachable';
  end if;
  select * into s from public.source where id = p_source for update;
  if not found then raise exception 'GB038 source not found'; end if;
  if not s.active or s.permission_status not in ('allowed','restricted') then
    raise exception 'GB035 source cannot be checked (active: %, permission: %)', s.active, s.permission_status;
  end if;
  insert into public.source_check(source_id, checked_by, outcome, note, cycle_id)
  values (p_source, auth.uid(), p_outcome, nullif(trim(p_note), ''), p_cycle) returning id into v_id;
  update public.source set last_checked_at = now() where id = p_source returning next_check_due into v_due;
  return jsonb_build_object('check_id', v_id, 'next_check_due', v_due);
end $$;

-- Editor queue: active, not forbidden, due on or before p_as_of; most overdue first.
create or replace function public.sources_due(p_as_of timestamptz default now(), p_limit int default 100)
returns table(source_id uuid, name text, url text, kind text, is_primary boolean, organisation_name text,
              permission_status text, check_every_days int, last_checked_at timestamptz, next_check_due timestamptz,
              days_overdue int, last_outcome text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  return query
  select s.id, s.name, s.url, s.kind, s.is_primary, o.name, s.permission_status, s.check_every_days, s.last_checked_at,
         s.next_check_due, floor(extract(epoch from p_as_of - s.next_check_due) / 86400)::int, l.outcome
  from public.source s
  left join public.organisation o on o.id = s.organisation_id
  left join lateral (select sc.outcome from public.source_check sc where sc.source_id = s.id
                     order by sc.checked_at desc, sc.id desc limit 1) l on true
  where s.active and s.permission_status <> 'forbidden' and s.next_check_due <= p_as_of
  order by s.next_check_due, s.id
  limit greatest(coalesce(p_limit, 100), 0);
end $$;

-- Likely existing programmes/cycles for a submission or a cycle (normally a draft). Read-only (STABLE): it never merges,
-- rejects or edits anything; an editor decides. One row per programme, best first. Scoring (0-100):
--   title: identical token set 40; else 35 × Jaccard when Jaccard ≥ 0.5 (≥ 0.34 if the organisation/host matches)
--   organisation: same organisation or official-domain match 40; same non-shared link host 30; same organisation name 20
--   intake: +20 when an existing cycle of a strongly matched programme is the same intake
--   different opportunity words (scholarship vs fellowship): capped at 30 and never a strong match
-- Rows need a title score > 0. Verdicts: possible_duplicate_cycle · new_cycle_of_existing_programme ·
-- existing_programme_check_intake (intake unknown) · weak_match.
create or replace function public.duplicate_candidates(p_submission bigint default null, p_cycle uuid default null)
returns table(programme_id uuid, programme_slug text, programme_name text, cycle_id uuid, cycle_label text,
              score int, verdict text, reasons text[], title_similarity numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_title text; v_org_name text; v_org uuid; v_own uuid; v_hosts text[];
  v_deadline timestamptz; v_label_year int; v_deadline_year int; v_tokens text[]; v_org_tokens text[];
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  if (p_submission is null) = (p_cycle is null) then
    raise exception 'GB039 pass exactly one of p_submission or p_cycle';
  end if;
  if p_submission is not null then
    select s.title, s.org_name, array[app.url_host(s.official_url)], app.year_in(s.title), app.year_in(s.deadline_text)
      into v_title, v_org_name, v_hosts, v_label_year, v_deadline_year
      from public.submission s where s.id = p_submission;
    if not found then raise exception 'GB038 submission not found'; end if;
  else
    select p.name, o.name, p.org_id, p.id,
           array_remove(array[app.url_host(c.official_url), app.url_host(c.apply_url), app.url_host(p.official_home_url)], null),
           c.deadline_at, app.year_in(c.label), app.local_year(c.deadline_at, c.deadline_tz)
      into v_title, v_org_name, v_org, v_own, v_hosts, v_deadline, v_label_year, v_deadline_year
      from public.cycle c join public.programme p on p.id = c.programme_id left join public.organisation o on o.id = p.org_id
     where c.id = p_cycle;
    if not found then raise exception 'GB038 cycle not found'; end if;
  end if;
  v_tokens := app.title_tokens(v_title);
  v_org_tokens := app.title_tokens(v_org_name);
  if cardinality(v_tokens) = 0 then return; end if;

  return query
  with cand as (                                       -- uses programme_title_tokens_idx (GIN)
    select p.id as pid, p.slug as pslug, p.name as pname, p.org_id as porg, o.official_domain as dom, o.name as oname,
           p.official_home_url as home, app.title_tokens(p.name) as toks
    from public.programme p left join public.organisation o on o.id = p.org_id
    where app.title_tokens(p.name) && v_tokens),
  s1 as (
    select cand.*, app.jaccard(toks, v_tokens) as j, app.type_conflict(toks, v_tokens) as tconf,
           (v_org is not null and porg = v_org) as same_org,
           (dom is not null and exists (select 1 from unnest(v_hosts) h where app.host_allowed('https://' || h, dom, '{}'))) as dom_match,
           exists (select 1 from unnest(v_hosts) h
                   where not app.is_shared_host(h)
                     and (h = app.url_host(home)
                          or exists (select 1 from public.cycle cy where cy.programme_id = pid
                                     and h in (app.url_host(cy.official_url), app.url_host(cy.apply_url))))) as host_match,
           (cardinality(v_org_tokens) > 0 and app.title_tokens(oname) = v_org_tokens) as org_name_match
    from cand),
  s2 as (
    select s1.*, case when same_org or dom_match then 40 when host_match then 30 when org_name_match then 20 else 0 end as org_pts
    from s1),
  s3 as (
    select s2.*, case when toks = v_tokens then 40
                      when j >= 0.5 or (j >= 0.34 and org_pts >= 30) then round(35 * j)::int else 0 end as title_pts
    from s2),
  s4 as (
    select s3.*, (title_pts > 0 and org_pts >= 20 and not tconf) as strong, m.cid, m.clabel,
           (select count(*) from public.cycle cy where cy.programme_id = pid and cy.id is distinct from p_cycle
              and app.same_intake(v_deadline, v_label_year, v_deadline_year, cy.deadline_at, app.year_in(cy.label),
                                  app.local_year(cy.deadline_at, cy.deadline_tz)) is null) as n_unknown
    from s3
    left join lateral (
      select cy.id as cid, cy.label as clabel from public.cycle cy
      where cy.programme_id = s3.pid and cy.id is distinct from p_cycle
        and app.same_intake(v_deadline, v_label_year, v_deadline_year, cy.deadline_at, app.year_in(cy.label),
                            app.local_year(cy.deadline_at, cy.deadline_tz))
      order by abs(extract(epoch from coalesce(cy.deadline_at - v_deadline, interval '0'))), cy.created_at, cy.id
      limit 1) m on true
    where title_pts > 0),
  res as (
    select pid, pslug, pname,
           case when strong then cid end as o_cid, case when strong then clabel end as o_clabel,
           case when tconf then least(title_pts + org_pts, 30)
                else least(100, title_pts + org_pts + case when strong and cid is not null then 20 else 0 end) end as o_score,
           case when not strong then 'weak_match'
                when cid is not null then 'possible_duplicate_cycle'
                when n_unknown > 0 then 'existing_programme_check_intake'
                else 'new_cycle_of_existing_programme' end as o_verdict,
           array_remove(array[
             case when toks = v_tokens then 'title_exact' else 'title_similar' end,
             case when same_org then 'same_organisation' end,
             case when dom_match and not same_org then 'official_domain_match' end,
             case when host_match and not (same_org or dom_match) then 'same_link_host' end,
             case when org_name_match and org_pts = 20 then 'same_organisation_name' end,
             case when tconf then 'different_opportunity_word' end,
             case when strong and cid is not null then 'same_intake' end,
             case when strong and cid is null and n_unknown = 0 then 'new_intake_of_existing_programme' end,
             case when strong and cid is null and n_unknown > 0 then 'intake_unknown' end,
             case when pid = v_own then 'same_programme_as_input' end], null) as o_reasons,
           round(j, 2) as o_j
    from s4
    -- the input cycle's own programme is only interesting if a sibling cycle is the same intake
    where pid is distinct from v_own or (strong and cid is not null))
  select pid, pslug, pname, o_cid, o_clabel, o_score, o_verdict, o_reasons, o_j
  from res order by 6 desc, 3, 1
  limit 20;
end $$;

-- ================================================================ indexes
create index source_due_idx on public.source (next_check_due) where active and permission_status <> 'forbidden';   -- sources_due
create index source_host_idx on public.source (app.url_host(url));                                               -- is_secondary_url
create index source_org_idx on public.source (organisation_id) where organisation_id is not null;
create index source_check_source_idx on public.source_check (source_id, checked_at desc);                        -- last outcome
create index source_check_cycle_idx on public.source_check (cycle_id) where cycle_id is not null;
create index cycle_source_idx on public.cycle (source_id) where source_id is not null;
create index programme_title_tokens_idx on public.programme using gin (app.title_tokens(name));                  -- duplicate_candidates

-- ================================================================ privileges and RLS
alter table public.source enable row level security;
alter table public.source_check enable row level security;
create policy staff_rw on public.source for all using (app.is_staff()) with check (app.is_staff());
create policy staff_read on public.source_check for select using (app.is_staff());

revoke all on public.source, public.source_check from anon, authenticated;
grant select on public.source, public.source_check to authenticated;
-- staff edit sources directly, except the check bookkeeping (record_source_check) and audit stamps (trigger)
grant insert (id, organisation_id, name, url, kind, is_primary, disciplines, levels, countries, ng_states, collection_method,
              permission_status, permission_basis, permission_note, check_every_days, active) on public.source to authenticated;
grant update (organisation_id, name, url, kind, is_primary, disciplines, levels, countries, ng_states, collection_method,
              permission_status, permission_basis, permission_note, check_every_days, active) on public.source to authenticated;
grant all on public.source, public.source_check to service_role;
grant usage, select on sequence public.source_check_id_seq to service_role;

revoke execute on function public.record_source_check(uuid, text, text, uuid), public.sources_due(timestamptz, int),
  public.duplicate_candidates(bigint, uuid) from public, anon, authenticated;
grant execute on function public.record_source_check(uuid, text, text, uuid), public.sources_due(timestamptz, int),
  public.duplicate_candidates(bigint, uuid) to authenticated, service_role;

revoke execute on function app.host_suffixes(text), app.is_shared_host(text), app.year_in(text), app.local_year(timestamptz, text),
  app.title_tokens(text), app.jaccard(text[], text[]), app.type_conflict(text[], text[]),
  app.same_intake(timestamptz, int, int, timestamptz, int, int), app.append_only(), app.source_before_write(), app.audit_source(),
  app.is_secondary_url(text), app.guard_evidence_source(), app.guard_publish_evidence() from public, anon, authenticated;
-- title_tokens backs an index on programme, which editors write to
grant execute on function app.title_tokens(text) to authenticated;
grant execute on all functions in schema app to service_role;
