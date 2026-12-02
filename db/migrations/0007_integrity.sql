-- 0007 · Publishing integrity (remediation R1).
-- Fixes: GB-F-010 (status state machine), GB-F-011 SQL side (canonical links and hosts), GB-F-012 (editor
-- self-certification: org domain, risk floor, four-eyes, verified rules), GB-F-021 (click ledger), GB-F-022 (/go agrees
-- with publishing), GB-F-026 (function grants), GB-F-033..036 (source registry host matching, reclassification,
-- public suffixes, erasure of former staff).
-- Reference: docs/02-database.md, docs/CANONICAL_SPEC.md §6.1, docs/audit/AUDIT-SECURITY.md, docs/audit/AUDIT-LOGIC.md.
--
-- Who is "trusted" here: rows written by the migration owner (SECURITY DEFINER functions, maintenance as the owner) are
-- trusted; rows written through the API roles (authenticated, service_role, anon) are checked. The owner can disable any
-- trigger anyway, so checking it would add nothing but noise. app.trusted_writer() tells the two apart.
--
-- New error codes: GB040 org domain is admin-only · GB041 verified rule needs a different second encoder · GB042 link is
-- not a canonical https address · GB043 source reclassification is admin-only · GB044 source host is a public suffix ·
-- GB045 publication versions are written only by publish_cycle. Status changes keep GB010. GB046-GB049 are reserved.
-- Also: saves may point only at public cycles on UPDATE (SEC-10b); /go click ledger is capped per cycle per Lagos day and
-- flags rotating-hash bursts (SEC-16); go_resolve gains a seven-argument form with p_placement bigint.

-- ================================================================ 1. one shared host canonicaliser (SEC-02, SEC-20)
-- Canonical host of an https URL as written, or NULL when the URL is not plainly unambiguous: backslash, whitespace or
-- control characters anywhere; userinfo; a port; a trailing dot; percent-escapes; an IP literal; empty labels. Lowercased.
-- A NULL means "not allowed" everywhere it is used, so every parser trick fails closed.
create or replace function app.canonical_host(u text) returns text language sql immutable parallel safe as $$
  select case when u is null or u ~ '[\\[:space:][:cntrl:]]' then null else (
    select case when h ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$' then h end
    from (select lower(substring(u from '^[Hh][Tt][Tt][Pp][Ss]://([^/?#]*)')) as h) x) end $$;

-- Where a browser would actually go (WHATWG-style, lenient): tabs/newlines dropped, '\' read as '/', userinfo and port
-- stripped, trailing dot dropped, lowercased. Used only to DETECT risk and secondary sources, never to allow anything.
create or replace function app.browser_host(u text) returns text language sql immutable parallel safe as $$
  select nullif(rtrim(lower(regexp_replace(regexp_replace(
           substring(replace(regexp_replace(coalesce(u, ''), '[\t\n\r]', '', 'g'), '\', '/') from '^[A-Za-z][A-Za-z0-9+.-]*:/*([^/?#]*)'),
           '^.*@', ''), ':[^:]*$', '')), '.'), '') $$;

-- Lowercased path of a URL (no query or fragment), without trailing slashes; '' for the root.
create or replace function app.url_path(u text) returns text language sql immutable parallel safe as $$
  select rtrim(lower(coalesce(substring(replace(coalesce(u, ''), '\', '/') from '^[A-Za-z][A-Za-z0-9+.-]*:/*[^/?#]*(/[^?#]*)'), '')), '/') $$;

-- www. and m. are the same site for matching purposes.
create or replace function app.site_host(h text) returns text language sql immutable parallel safe as $$
  select regexp_replace(h, '^(www|m)\.', '') $$;

-- A link we are willing to store: https, canonical host exactly as written (lowercase), sane length.
create or replace function app.valid_https_url(u text) returns boolean language sql immutable parallel safe as $$
  select coalesce(u is not null and length(u) <= 2000 and app.canonical_host(u) is not null
     and substring(u from '^https://([^/?#]*)') = app.canonical_host(u), false) $$;

-- A bare host (organisation domain, allowed_domains entry): canonical and lowercase. Never NULL: a NULL here would pass
-- a CHECK constraint and drop out of a "where not valid_host(x)" filter.
create or replace function app.valid_host(h text) returns boolean language sql immutable parallel safe as $$
  select coalesce(h is not null and app.canonical_host('https://' || h) = h, false) $$;

-- Public suffixes a source must never be registered on (SEC-22). A small built-in list for the markets served plus common
-- gTLDs; single-label hosts are refused by canonical_host already. Limitation: not the full Public Suffix List.
create or replace function app.is_public_suffix(h text) returns boolean language sql immutable parallel safe as $$
  select h is not null and (h !~ '\.' or h in (
    'com.ng','edu.ng','gov.ng','org.ng','net.ng','sch.ng','mil.ng','name.ng','mobi.ng','i.ng',
    'co.uk','ac.uk','gov.uk','org.uk','co.za','ac.za','gov.za','org.za','co.ke','ac.ke','go.ke','or.ke',
    'com.gh','edu.gh','gov.gh','org.gh','co.in','ac.in','gov.in','edu.au','com.au','gov.au',
    'blogspot.com','github.io','netlify.app','vercel.app','pages.dev','web.app','firebaseapp.com','herokuapp.com',
    'wordpress.com','substack.com','notion.site')) $$;

-- The old regex extractor disagreed with browsers. url_host is now the canonical host (NULL = not allowed).
create or replace function app.url_host(u text) returns text language sql immutable parallel safe as $$
  select app.canonical_host(u) $$;
reindex index public.source_host_idx;   -- its expression uses url_host

create or replace function app.host_allowed(p_url text, p_org_domain text, p_allowed text[]) returns boolean language sql immutable as $$
  select coalesce(h is not null and (
       (d is not null and (h = d or right(h, length(d) + 1) = '.' || d))
    or h = any (array(select lower(x) from unnest(coalesce(p_allowed, '{}')) x where app.valid_host(lower(x))))), false)
  from (select app.url_host(p_url) as h,
               case when app.valid_host(lower(p_org_domain)) then lower(p_org_domain) end as d) x $$;

-- Is the caller trusted (the migration owner, i.e. inside a SECURITY DEFINER function or owner maintenance)?
-- Must stay SECURITY INVOKER: it reads current_user.
create or replace function app.trusted_writer() returns boolean language sql stable as $$
  select pg_has_role(current_user, (select c.relowner from pg_class c where c.oid = 'public.cycle'::regclass), 'MEMBER') $$;

-- ================================================================ 2. risk floor computed server-side (GB-F-012, LOG-15)
-- Fee wording, as in packages/catalogue riskScore FEE_PATTERN, after removing negated forms ("no application fee").
create or replace function app.fee_text(t text) returns boolean language sql immutable as $$
  select regexp_replace(lower(coalesce(t, '')),
           '\m(no|without|zero|free of|waived|waiver of|covers?|covered)\s+(the\s+|an?\s+|any\s+|your\s+)?((processing|registration|verification|application|admin|administrative)\s+)?fees?\M',
           ' ', 'g')
         ~ '\m(processing|registration|verification|application|admin(istrative)?)\s+fee\M|\mpay\s+(a\s+)?fee\M|\mfee\s+of\s+(₦|n|ngn)\s?[0-9]' $$;

-- Structural risk of an approved snapshot (what /go will send people to): fee +50, off the snapshot's organisation domain
-- +25, URL shortener (where a browser really goes) +20.
create or replace function app.snapshot_risk(s jsonb) returns int language sql immutable as $$
  select case when s is null then 0 else
      (case when coalesce((s ->> 'fee_required')::boolean, false)
                 or app.fee_text(concat_ws(' ', s ->> 'fee_note', s ->> 'benefit', s ->> 'summary',
                                           (select string_agg(e ->> 'quote', ' ') from jsonb_array_elements(coalesce(s -> 'evidence', '[]')) e)))
            then 50 else 0 end)
    + (case when not app.host_allowed(coalesce(s ->> 'apply_url', s ->> 'official_url'), s ->> 'official_domain', '{}') then 25 else 0 end)
    + (case when app.browser_host(coalesce(s ->> 'apply_url', s ->> 'official_url'))
                 ~ '^(bit\.ly|tinyurl\.com|t\.co|goo\.gl|is\.gd|cutt\.ly|rb\.gy|shorturl\.at)$' then 20 else 0 end) end $$;

-- Structural floor of the LIVE cycle (publish time). Same rules, read from the rows being approved.
create or replace function app.structural_risk(p_cycle uuid) returns int language sql stable security definer set search_path = public, pg_temp as $$
  select app.snapshot_risk(app.cycle_snapshot(p_cycle)) $$;

-- Effective floor at publish: structural risk, and never below the highest risk an editor or admin gave any other cycle of
-- the same programme, or any other cycle that sends people to the same link (a clone of a risky cycle with risk 0, in the
-- same programme or a new one, inherits it; only an admin can lower risk, GB033).
create or replace function app.risk_floor(p_cycle uuid) returns int language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(app.structural_risk(p_cycle),
                  coalesce((select max(s.risk_score) from public.cycle c join public.cycle s on s.id <> c.id
                              and (s.programme_id = c.programme_id
                                   or lower(coalesce(s.apply_url, s.official_url)) = lower(coalesce(c.apply_url, c.official_url)))
                            where c.id = p_cycle), 0)) $$;

-- ================================================================ 3. cycle status state machine (GB-F-010, ADR-28)
-- Canonical transitions (docs/CANONICAL_SPEC.md §6.1). Anything else is refused for every role.
create or replace function app.cycle_transition_ok(p_from text, p_to text) returns boolean language sql immutable as $$
  select (p_from, p_to) in (
    ('draft','in_review'), ('in_review','draft'),
    ('draft','published'), ('in_review','published'), ('closed','published'), ('quarantined','published'),   -- publish_cycle
    ('published','closed'),                                                                                  -- expire_cycles
    ('draft','withdrawn'), ('in_review','withdrawn'), ('published','withdrawn'), ('closed','withdrawn'), ('quarantined','withdrawn'),
    ('published','quarantined'),                                                                             -- submit_report
    ('withdrawn','in_review'), ('quarantined','in_review'),                                                  -- reinstate_cycle (admin)
    ('closed','archived'), ('withdrawn','archived')) $$;                                                     -- expire_cycles

create or replace function app.guard_cycle_transition() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'draft' then
      raise exception 'GB010 a new cycle starts as draft; status % can only be reached through the publishing functions', new.status using errcode = 'P0001';
    end if;
    return new;
  end if;
  if new.status is not distinct from old.status then return new; end if;
  -- API roles (the console, the Worker): only the private workflow states, never in or out of anything public or blocked
  if not app.trusted_writer() then
    if (old.status, new.status) in (('draft','in_review'), ('in_review','draft')) then return new; end if;
    raise exception 'GB010 status % -> % can only be changed through the publishing functions', old.status, new.status using errcode = 'P0001';
  end if;
  if not app.cycle_transition_ok(old.status, new.status) then
    raise exception 'GB010 status % -> % is not an allowed transition', old.status, new.status using errcode = 'P0001';
  end if;
  -- public only with an approved snapshot written by publish_cycle (ADR-28/29)
  if new.status = 'published' and not exists (select 1 from public.publication_version v where v.cycle_id = new.id) then
    raise exception 'GB010 a cycle can only become published through publish_cycle' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists cycle_guard on public.cycle;
create trigger cycle_guard before insert or update of status on public.cycle for each row execute function app.guard_cycle_transition();

-- Public = published/closed AND an approved snapshot exists (SEC-10c).
create or replace function app.cycle_is_public(p uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.cycle c where c.id = p and c.status in ('published','closed')
                 and exists (select 1 from public.publication_version v where v.cycle_id = c.id)) $$;

-- Versions are written only inside publish_cycle (it sets app.publishing to the cycle id) and never rewritten (ADR-29).
alter table public.publication_version add column risk_score int, add column offdomain_host text;
comment on column public.publication_version.risk_score is 'effective risk (editor score vs server floor) when approved';
comment on column public.publication_version.offdomain_host is 'host off the organisation domain that an admin approved with this version (GB031 override)';
-- The GUC alone is not proof (any session can set it), so the writer must also be the owner (inside publish_cycle).
create or replace function app.guard_publication_version() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if not app.trusted_writer() or coalesce(current_setting('app.publishing', true), '') <> new.cycle_id::text then
      raise exception 'GB045 publication versions are created only by publish_cycle' using errcode = '42501';
    end if;
  elsif new.snapshot is distinct from old.snapshot or new.snapshot_hash is distinct from old.snapshot_hash
        or new.cycle_id is distinct from old.cycle_id or new.approved_by is distinct from old.approved_by
        or new.risk_score is distinct from old.risk_score or new.offdomain_host is distinct from old.offdomain_host then
    raise exception 'GB045 an approved snapshot cannot be rewritten' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger publication_version_guard before insert or update on public.publication_version
  for each row execute function app.guard_publication_version();

-- Editors write content columns only; publishing bookkeeping is written by publish_cycle (definer).
revoke insert, update on public.cycle from authenticated;
grant insert (id, programme_id, label, opens_at, opens_confirmed, deadline_at, deadline_tz, rolling, benefit, funding_level,
              fee_required, fee_note, eligible_nationalities, eligible_residence, eligible_states, levels, participation_mode,
              participation_location, distribution_markets, official_url, apply_url, allowed_domains, status, completeness,
              risk_score, source_id) on public.cycle to authenticated;
grant update (programme_id, label, opens_at, opens_confirmed, deadline_at, deadline_tz, rolling, benefit, funding_level,
              fee_required, fee_note, eligible_nationalities, eligible_residence, eligible_states, levels, participation_mode,
              participation_location, distribution_markets, official_url, apply_url, allowed_domains, status, completeness,
              risk_score, source_id) on public.cycle to authenticated;

-- ================================================================ 4. links are canonical on write (GB-F-011, SEC-20)
create or replace function app.guard_links() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare bad text;
begin
  if app.trusted_writer() then return new; end if;
  if tg_table_name = 'cycle' then
    if not app.valid_https_url(new.official_url) then bad := new.official_url;
    elsif new.apply_url is not null and not app.valid_https_url(new.apply_url) then bad := new.apply_url;
    else select x into bad from unnest(new.allowed_domains) x where not app.valid_host(x) limit 1;
    end if;
  elsif tg_table_name = 'cycle_evidence' then
    if not app.valid_https_url(new.url) then bad := new.url; end if;
  elsif tg_table_name = 'programme' then
    if not app.valid_https_url(new.official_home_url) then bad := new.official_home_url; end if;
  end if;
  if bad is not null then
    raise exception 'GB042 % is not a plain https link (lowercase host, no port, user name, backslash, spaces or trailing dot)', left(bad, 200)
      using errcode = '23514';
  end if;
  return new;
end $$;
create trigger cycle_links before insert or update of official_url, apply_url, allowed_domains on public.cycle
  for each row execute function app.guard_links();
create trigger cycle_evidence_links before insert or update of url on public.cycle_evidence
  for each row execute function app.guard_links();
create trigger programme_links before insert or update of official_home_url on public.programme
  for each row execute function app.guard_links();

alter table public.organisation add constraint "GB042 official_domain must be a plain lowercase host"
  check (official_domain is null or app.valid_host(official_domain)) not valid;

-- ================================================================ 5. organisation domain is admin-only and audited (SEC-07a, LOG-03a/d)
create or replace function app.guard_organisation() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if app.trusted_writer() then return new; end if;
  if (tg_op = 'INSERT' and (new.official_domain is not null or new.verified_at is not null or new.verified_by is not null))
     or (tg_op = 'UPDATE' and (new.official_domain is distinct from old.official_domain or new.verified_at is distinct from old.verified_at
                               or new.verified_by is distinct from old.verified_by)) then
    if not app.is_admin() then
      raise exception 'GB040 only an admin can set an organisation''s official domain' using errcode = '42501';
    end if;
    -- the admin who sets the trust anchor is recorded as having verified it
    if new.official_domain is null then new.verified_at := null; new.verified_by := null;
    else new.verified_at := now(); new.verified_by := auth.uid(); end if;
  end if;
  return new;
end $$;
create trigger organisation_guard before insert or update on public.organisation for each row execute function app.guard_organisation();

-- Generic audit for the tables whose content is in the published snapshot. No-op updates write nothing (LOG-14).
create or replace function app.audit_content() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare changed text[]; r jsonb := to_jsonb(coalesce(new, old)); eid text;
begin
  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into changed from jsonb_each(to_jsonb(new)) n(k, v)
     where to_jsonb(old) -> k is distinct from v and k not in ('updated_at', 'retrieved_at');
    if changed is null then return new; end if;
  end if;
  eid := case when tg_table_name in ('cycle_evidence', 'eligibility_spec') then r ->> 'cycle_id' else r ->> 'id' end;
  insert into public.admin_event(actor, action, entity, entity_id, detail)
  values (auth.uid(), tg_op, tg_table_name, eid,
          jsonb_build_object('changed', changed) || case when tg_table_name = 'cycle_evidence' then jsonb_build_object('evidence_id', r -> 'id') else '{}' end
          || case when tg_table_name = 'organisation' and (tg_op <> 'UPDATE' or 'official_domain' = any (changed))
                  then jsonb_build_object('official_domain', r -> 'official_domain', 'old_official_domain', case when tg_op = 'UPDATE' then to_jsonb(old) -> 'official_domain' end)
                  else '{}' end);
  return coalesce(new, old);
end $$;
create trigger organisation_audit after insert or update on public.organisation for each row execute function app.audit_content();
create trigger programme_audit after insert or update on public.programme for each row execute function app.audit_content();
create trigger cycle_evidence_audit after insert or update or delete on public.cycle_evidence for each row execute function app.audit_content();
create trigger eligibility_spec_audit after insert or update or delete on public.eligibility_spec for each row execute function app.audit_content();

-- The cycle audit no longer logs no-op updates (a reviewer's console "save" with no change, LOG-14).
create or replace function app.audit_cycle() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare changed text[];
begin
  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into changed from jsonb_each(to_jsonb(new)) n(k, v)
     where to_jsonb(old) -> k is distinct from v and k not in ('updated_at');
    if changed is null then return new; end if;
  end if;
  insert into public.admin_event(actor, action, entity, entity_id, detail)
  values (auth.uid(), tg_op, 'cycle', new.id::text, jsonb_build_object('changed', changed));
  return new;
end $$;

-- ================================================================ 6. "verified" eligibility rules need a second person (LOG-03c)
-- For API writers: whoever writes the rule is its encoder (encoded_by is stamped from the session, never taken from the
-- request), and "verified" is a separate act by a different signed-in person who leaves the rule exactly as encoded. A
-- rule change on a verified spec must drop verified (it is re-verified afterwards). The owner (fixtures, definer
-- functions) is trusted to set both encoders, but even then they must be two different people.
create or replace function app.guard_eligibility_spec() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare trusted boolean := app.trusted_writer(); me uuid := auth.uid();
        rule_changed boolean := tg_op = 'INSERT' or new.rule is distinct from old.rule;
begin
  if not trusted and me is not null then
    new.encoded_by := case when rule_changed then me else old.encoded_by end;
  end if;
  if new.verified and (tg_op = 'INSERT' or not old.verified or new.rule is distinct from old.rule
                       or new.encoded_by is distinct from old.encoded_by or new.second_encoded_by is distinct from old.second_encoded_by) then
    if new.encoded_by is null or new.second_encoded_by is null or new.second_encoded_by = new.encoded_by
       or (not trusted and (rule_changed or new.second_encoded_by is distinct from me)) then
      raise exception 'GB041 a rule is verified only when a second person, signed in as themselves, encodes it' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger eligibility_spec_guard before insert or update on public.eligibility_spec for each row execute function app.guard_eligibility_spec();

-- ================================================================ 7. four-eyes on content authorship (GB-F-012, SEC-07b, LOG-14)
-- The snapshot as a flat set of "items": each scalar field ('f:<key>') and each evidence quote ('ev:<md5 of field|url|quote>').
-- last_checked_at and evidence retrieved_at are bookkeeping, not content.
create or replace function app.content_items(s jsonb) returns jsonb language sql immutable as $$
  select case when s is null then null else
    coalesce((select jsonb_object_agg('f:' || k, v) from jsonb_each(s) x(k, v) where k not in ('evidence', 'last_checked_at', 'cycle_id')), '{}'::jsonb)
    || coalesce((select jsonb_object_agg('ev:' || md5(concat_ws('|', e ->> 'field', e ->> 'url', e ->> 'quote')), e - 'retrieved_at')
                 from jsonb_array_elements(coalesce(s -> 'evidence', '[]'::jsonb)) e), '{}'::jsonb) end $$;

-- Who authored each item of each cycle. Scalars: the last person who changed the value. Evidence: the person who first
-- added that exact quote (so the console's delete-and-reinsert on save does not make a reviewer its author), plus who
-- removed it. legacy = baseline taken when this migration ran (authorship before 0007 is unknown).
create table app.content_author (
  cycle_id uuid not null references public.cycle(id) on delete cascade,
  item text not null, value_hash text not null, author uuid, removed_by uuid, legacy boolean not null default false,
  at timestamptz not null default now(),
  primary key (cycle_id, item));
revoke all on app.content_author from public, anon, authenticated;

create or replace function app.record_authorship(p_cycle uuid, p_actor uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare items jsonb;
begin
  items := app.content_items(app.cycle_snapshot(p_cycle));
  if items is null then return; end if;                    -- cycle is being deleted
  insert into app.content_author(cycle_id, item, value_hash, author)
  select p_cycle, k, md5(v::text), p_actor from jsonb_each(items) x(k, v) where k like 'f:%'
  on conflict (cycle_id, item) do update set value_hash = excluded.value_hash, author = excluded.author, legacy = false, at = now()
   where content_author.value_hash is distinct from excluded.value_hash;
  insert into app.content_author(cycle_id, item, value_hash, author)
  select p_cycle, k, md5(v::text), p_actor from jsonb_each(items) x(k, v) where k like 'ev:%'
  on conflict (cycle_id, item) do update set removed_by = null, at = now() where content_author.removed_by is not null;
  update app.content_author set removed_by = p_actor, at = now()
   where cycle_id = p_cycle and item like 'ev:%' and removed_by is null and not items ? item;
end $$;

create or replace function app.track_content() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb := to_jsonb(coalesce(new, old)); cid uuid;
begin
  if tg_table_name = 'cycle' then
    perform app.record_authorship(new.id, auth.uid());
  elsif tg_table_name in ('cycle_evidence', 'eligibility_spec') then
    perform app.record_authorship((r ->> 'cycle_id')::uuid, auth.uid());
    if tg_op = 'UPDATE' and new.cycle_id is distinct from old.cycle_id then perform app.record_authorship(old.cycle_id, auth.uid()); end if;
  elsif tg_table_name = 'programme' then
    for cid in select id from public.cycle where programme_id = new.id loop perform app.record_authorship(cid, auth.uid()); end loop;
  elsif tg_table_name = 'organisation' then
    for cid in select c.id from public.cycle c join public.programme p on p.id = c.programme_id where p.org_id = new.id loop
      perform app.record_authorship(cid, auth.uid());
    end loop;
  end if;
  return coalesce(new, old);
end $$;
create trigger cycle_track_content after insert or update on public.cycle for each row execute function app.track_content();
create trigger cycle_evidence_track_content after insert or update or delete on public.cycle_evidence for each row execute function app.track_content();
create trigger eligibility_spec_track_content after insert or update or delete on public.eligibility_spec for each row execute function app.track_content();
create trigger programme_track_content after update on public.programme for each row execute function app.track_content();
create trigger organisation_track_content after update on public.organisation for each row execute function app.track_content();

-- baseline for cycles that exist now: authorship unknown (legacy)
insert into app.content_author(cycle_id, item, value_hash, author, legacy)
select c.id, x.k, md5(x.v::text), null, true
from public.cycle c cross join lateral jsonb_each(app.content_items(app.cycle_snapshot(c.id))) x(k, v)
on conflict do nothing;

-- Did p_actor author any part of the content that publishing p_cycle now would approve? "Content being approved" = every
-- item that differs from the last approved snapshot (everything, for a first publication), plus evidence it removes.
create or replace function app.authored_unapproved(p_cycle uuid, p_actor uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with cur as (select app.content_items(app.cycle_snapshot(p_cycle)) as i),
       prv as (select coalesce((select app.content_items(pv.snapshot) from public.publication_version pv
                                where pv.cycle_id = p_cycle order by pv.id desc limit 1), '{}'::jsonb) as i,
                      coalesce((select max(approved_at) from public.publication_version where cycle_id = p_cycle), '-infinity') as since)
  select p_actor is not null and (
    exists (select 1 from cur, prv, jsonb_each(cur.i) x(k, v)
            where prv.i -> x.k is distinct from x.v
              and exists (select 1 from app.content_author a where a.cycle_id = p_cycle and a.item = x.k
                          and ((not a.legacy and a.author = p_actor)
                               -- unknown authorship (before 0007): fall back to the old rule, any cycle edit since approval
                               or (a.legacy and exists (select 1 from public.admin_event e, prv p2 where e.entity = 'cycle' and e.entity_id = p_cycle::text
                                                        and e.actor = p_actor and e.at > p2.since)))))
    or exists (select 1 from cur, prv, jsonb_each(prv.i) x(k, v)
               where not cur.i ? x.k and exists (select 1 from app.content_author a where a.cycle_id = p_cycle and a.item = x.k and a.removed_by = p_actor)))
$$;

-- ================================================================ 8. publish_cycle
create or replace function public.publish_cycle(p_cycle uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.cycle; snap jsonb; prev jsonb; v_id bigint; ev int; notified int := 0;
        v_admin boolean := app.is_admin(); v_risk int; v_target text; v_host text; v_org_domain text; v_offdomain text;
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  select * into c from public.cycle where id = p_cycle for update;
  if not found then raise exception 'GB021 cycle not found'; end if;
  if c.status in ('withdrawn','archived') then raise exception 'GB022 cannot publish a % cycle', c.status; end if;
  -- quarantined, or blocked at /go for any reason: only an admin can put it back (LOG-02)
  if not v_admin and (c.status = 'quarantined' or exists (select 1 from public.edge_blocklist b where b.cycle_id = p_cycle)) then
    raise exception 'GB032 a quarantined or blocked cycle needs an admin to republish' using errcode = '42501';
  end if;
  select count(*) into ev from public.cycle_evidence where cycle_id = p_cycle;
  if ev = 0 then raise exception 'GB023 at least one evidence quote is required before publishing'; end if;
  if not c.rolling and c.deadline_at is null then raise exception 'GB024 a deadline (or rolling) is required'; end if;
  -- risk = max(editor score, server floor); the floor is computed here, never copied from a column the editor controls
  v_risk := greatest(c.risk_score, app.risk_floor(p_cycle));
  if v_risk >= 40 and not v_admin then
    raise exception 'GB025 risk score % needs an admin', v_risk using errcode = '42501';
  end if;
  if c.fee_required and coalesce(c.fee_note, '') = '' then raise exception 'GB026 fee_required needs a fee_note'; end if;
  -- links must be unambiguous for everyone, admins included (SEC-02)
  v_target := coalesce(c.apply_url, c.official_url);
  v_host := app.url_host(v_target);
  if not app.valid_https_url(v_target) or not app.valid_https_url(c.official_url) then
    raise exception 'GB042 % is not a plain https link', left(v_target, 200) using errcode = '23514';
  end if;
  -- off the organisation's own domain: an admin must approve the host once; the approval is stored with the version
  select o.official_domain into v_org_domain from public.programme p join public.organisation o on o.id = p.org_id where p.id = c.programme_id;
  if not app.host_allowed(v_target, v_org_domain, '{}')
     and not exists (select 1 from public.publication_version x where x.cycle_id = p_cycle and x.offdomain_host = v_host) then
    if not v_admin then
      raise exception 'GB031 the apply link is not on the organisation''s own domain; an admin must approve it' using errcode = '42501';
    end if;
    v_offdomain := v_host;
  end if;
  -- medium risk (20-39): the publisher must not have authored any of the content being approved (four-eyes)
  if v_risk >= 20 and not v_admin and app.authored_unapproved(p_cycle, auth.uid()) then
    raise exception 'GB034 medium-risk listing: a different editor must review and publish it' using errcode = '42501';
  end if;

  update public.cycle set last_checked_at = now(), last_checked_by = auth.uid(),
         published_at = coalesce(published_at, now()) where id = p_cycle;
  snap := app.cycle_snapshot(p_cycle);
  select snapshot into prev from public.publication_version where cycle_id = p_cycle order by id desc limit 1;
  perform set_config('app.publishing', p_cycle::text, true);
  insert into public.publication_version(cycle_id, snapshot, snapshot_hash, approved_by, risk_score, offdomain_host)
  values (p_cycle, snap, app.sha256_hex(snap::text), auth.uid(), v_risk, v_offdomain) returning id into v_id;
  perform set_config('app.publishing', '', true);
  if c.status <> 'published' then perform app.set_status(p_cycle, 'published'); end if;
  delete from public.edge_blocklist where cycle_id = p_cycle and reason like 'reports:%';   -- reachable only by an admin
  if prev is not null and (prev -> 'deadline_at' is distinct from snap -> 'deadline_at'
                           or prev -> 'apply_url' is distinct from snap -> 'apply_url'
                           or prev -> 'official_url' is distinct from snap -> 'official_url') then
    notified := app.notify_savers(p_cycle, 'corrected', v_id::text);
  end if;
  perform app.enqueue_build('publish ' || p_cycle);
  return jsonb_build_object('version_id', v_id, 'notified', notified);
end $$;

-- ================================================================ 9. /go and the click ledger (GB-F-021, GB-F-022)
alter table public.click add column outcome text check (outcome in ('redirect','interstitial','blocked','closed')),
                         add column wat_day date;
update public.click set wat_day = (at at time zone 'Africa/Lagos')::date where wat_day is null;
alter table public.click alter column wat_day set default ((now() at time zone 'Africa/Lagos')::date);
comment on column public.click.wat_day is 'Lagos (WAT) calendar day of the click; daily reports group by this, not by UTC';
comment on column public.click.outcome is 'what /go did; only redirect clicks are unfiltered (delivered)';

-- /go. p_placement is the optional sponsor placement id from ?p= (placement.id is a bigint; the Worker sends it only when
-- present). It is stored only for an ACTIVE placement of THIS cycle, otherwise NULL. Calls without it use the original
-- six-argument signature below, which is this function with p_placement NULL (a DEFAULT here would make six-argument calls
-- ambiguous, and existing callers and privilege checks name the six-argument signature).
-- Returns, from the latest approved snapshot: url, official_domain and allowed_domains (canonical hosts; admin-approved
-- off-domain hosts included) for the Worker's independent re-check, plus status, risk_score (max of the editor score, the
-- risk at approval and the snapshot's structural risk), published_hours_ago (since the current target was first approved),
-- outcome, and logged (false when the per-day logging cap was reached).
--
-- Click ledger rules (GB-F-021, LOG-16, SEC-16). The redirect decision never depends on them.
--   * token kept only if it matches ^[A-Za-z0-9_-]{1,64}$, channel only if ^[a-z0-9_-]{1,20}$ (else 'other').
--   * filtered (not a human, delivered click), first reason wins: head · bot/scanner/preview/prefetch user agent ·
--     'burst' (same ip_hash on this cycle within 10 s) · the outcome was not a redirect (blocked/closed/interstitial) ·
--     'cycle_burst' (30 or more unfiltered clicks on this cycle in the trailing 60 s, whatever their ip_hash: rotating
--     hashes from one burst look like many people).
--   * at most 10,000 click rows per cycle per Lagos (WAT) day; later requests that day are redirected as usual but not
--     stored (bounded storage; quota key go_click:<cycle>).
-- False-positive risk: a genuine spike (a big WhatsApp broadcast, a newsletter send) of more than 30 people a minute on
-- one listing is counted as cycle_burst, and real clicks beyond 10,000 a day go unrecorded. Both make reports
-- UNDER-count, never over-claim, which is the safe direction for sponsor reports. Undetectable scanners remain.
create or replace function public.go_resolve(p_cycle uuid, p_token text, p_ip_hash text, p_ua_class text,
                                             p_is_head boolean, p_channel text, p_placement bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c record; v record; snap jsonb; blocked boolean; target text; h text; org text; allowed_hosts text[]; allowed boolean;
        risk int; since timestamptz; hours numeric; outcome text; filtered boolean := false; why text; pl bigint; logged boolean;
        burst_window constant interval := interval '60 seconds'; burst_max constant int := 30; day_cap constant int := 10000;
begin
  select cy.id, cy.status, cy.risk_score into c from public.cycle cy where cy.id = p_cycle;
  select pv.id, pv.snapshot, pv.risk_score into v from public.publication_version pv where pv.cycle_id = p_cycle order by pv.id desc limit 1;
  if c.id is null or v.id is null then return jsonb_build_object('found', false); end if;
  snap := v.snapshot;
  blocked := exists (select 1 from public.edge_blocklist where cycle_id = p_cycle);
  target := coalesce(snap ->> 'apply_url', snap ->> 'official_url');
  h := app.url_host(target);
  org := case when app.valid_host(lower(snap ->> 'official_domain')) then lower(snap ->> 'official_domain') end;
  allowed_hosts := array(select distinct x from (
      select lower(d) as x from jsonb_array_elements_text(coalesce(snap -> 'allowed_domains', '[]'::jsonb)) d
      union all select pv.offdomain_host from public.publication_version pv where pv.cycle_id = p_cycle and pv.offdomain_host is not null) y
    where app.valid_host(x) order by 1);
  allowed := app.valid_https_url(target) and app.host_allowed(target, org, allowed_hosts);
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
  logged := public.consume_quota('go_click:' || p_cycle, day_cap, (now() at time zone 'Africa/Lagos')::date);
  if logged then
    if p_is_head then filtered := true; why := 'head';
    elsif p_ua_class in ('bot','scanner','preview','prefetch') then filtered := true; why := p_ua_class;
    elsif exists (select 1 from public.click where cycle_id = p_cycle and ip_hash = p_ip_hash and at > now() - interval '10 seconds') then
      filtered := true; why := 'burst';
    elsif outcome <> 'redirect' then filtered := true; why := outcome;     -- refused or interstitial: never a delivered click
    elsif (select count(*) from (select 1 from public.click where cycle_id = p_cycle and at > now() - burst_window and not is_filtered
                                 limit burst_max) b) >= burst_max then
      filtered := true; why := 'cycle_burst';
    end if;
    if p_placement is not null and exists (select 1 from public.v_active_placement ap where ap.placement_id = p_placement and ap.cycle_id = p_cycle) then
      pl := p_placement;
    end if;
    insert into public.click(cycle_id, token, channel, placement_id, ip_hash, user_agent_class, is_filtered, filter_reason, outcome)
    values (p_cycle, case when p_token ~ '^[A-Za-z0-9_-]{1,64}$' then p_token end,
            case when p_channel ~ '^[a-z0-9_-]{1,20}$' then p_channel when p_channel is not null then 'other' end,
            pl, left(p_ip_hash, 128), left(p_ua_class, 20), filtered, why, outcome);
  end if;
  return jsonb_build_object('found', true, 'status', c.status, 'url', target, 'risk_score', risk, 'slug', snap ->> 'programme_slug',
    'published_hours_ago', hours, 'blocklisted', blocked, 'allowed', allowed,
    'official_domain', org, 'allowed_domains', to_jsonb(allowed_hosts), 'outcome', outcome, 'logged', logged);
end $$;

create or replace function public.go_resolve(p_cycle uuid, p_token text, p_ip_hash text, p_ua_class text,
                                             p_is_head boolean, p_channel text) returns jsonb
language sql security definer set search_path = public, pg_temp as $$
  select public.go_resolve(p_cycle, p_token, p_ip_hash, p_ua_class, p_is_head, p_channel, null::bigint) $$;

-- SEC-10b: a member's save may point only at a public cycle on UPDATE as on INSERT (the site's upsert re-save takes this
-- path). Without it a member could repoint a save at a draft, and the foreign key answered "does this uuid exist?".
-- Consequence: a member cannot change reminder days on a save whose cycle has since been withdrawn (nothing to remind).
alter policy self_update on public.save using (member_id = auth.uid()) with check (member_id = auth.uid() and app.cycle_is_public(cycle_id));

-- Daily quota keys follow the Lagos (WAT) day, not the server's UTC date.
create or replace function public.consume_quota(p_key text, p_cap int, p_day date default ((now() at time zone 'Africa/Lagos')::date)) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.quota_counter(key, period_start, cap) values (p_key, p_day, p_cap) on conflict do nothing;
  update public.quota_counter set used = used + 1 where key = p_key and period_start = p_day and used < cap;
  return found;
end $$;

-- Post-deploy verification waits only for versions of cycles that are still public.
create or replace function public.pending_versions() returns table(version_id bigint, programme_slug text, snapshot_hash text)
language sql stable security definer set search_path = public, pg_temp as $$
  select pv.id, pv.snapshot ->> 'programme_slug', pv.snapshot_hash from public.publication_version pv
  join public.cycle c on c.id = pv.cycle_id and c.status in ('published','closed')
  where pv.build_status in ('pending','building')
    and pv.id = (select max(id) from public.publication_version x where x.cycle_id = pv.cycle_id) $$;

-- ================================================================ 10. source registry (GB-F-033..036)
-- SEC-20: secondary-source matching on the site host (www./m. ignored, port/userinfo/backslash/trailing dot read the way a
-- browser reads them) and, for non-aggregators, the path under the registered URL.
create or replace function app.is_secondary_url(p_url text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  with e as (select app.site_host(app.browser_host(p_url)) as h, app.url_path(p_url) as p)
  select exists (
    select 1 from public.source s, e
    where e.h is not null and not s.is_primary
      and app.site_host(app.browser_host(s.url)) = any (app.host_suffixes(e.h))
      and (s.kind = 'aggregator'
           or (app.site_host(app.browser_host(s.url)) = e.h
               and (app.url_path(s.url) = '' or e.p = app.url_path(s.url) or left(e.p, length(app.url_path(s.url)) + 1) = app.url_path(s.url) || '/')))) $$;
create index source_site_host_idx on public.source (app.site_host(app.browser_host(url)));

-- Source URLs: host lowercased on write; canonical; never on a public suffix (SEC-22).
alter table public.source add constraint "GB042 source.url must be a plain https link" check (app.valid_https_url(url)) not valid,
                          add constraint "GB044 source host is a public suffix" check (not app.is_public_suffix(app.site_host(app.url_host(url)))) not valid;

-- 0006's trigger, plus: host lowercased; created_by may become NULL only when that account was erased (SEC-23).
create or replace function app.source_before_write() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare bad text[]; auth_part text;
begin
  auth_part := substring(new.url from '^[Hh][Tt][Tt][Pp][Ss]://([^/?#]*)');
  if auth_part is not null then new.url := 'https://' || lower(auth_part) || substr(new.url, length('https://' || auth_part) + 1); end if;
  if tg_op = 'INSERT' or new.url is distinct from old.url then
    if app.is_public_suffix(app.site_host(app.url_host(new.url))) then
      raise exception 'GB044 % is a public suffix shared by many unrelated sites; register the organisation''s own host', app.url_host(new.url)
        using errcode = '23514';
    end if;
  end if;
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
    new.created_at := old.created_at;
    new.created_by := case when new.created_by is null and old.created_by is not null
                                and not exists (select 1 from auth.users u where u.id = old.created_by) then null
                           else old.created_by end;
    new.updated_at := now();
    if new.permission_status is distinct from old.permission_status or new.permission_basis is distinct from old.permission_basis
       or new.permission_note is distinct from old.permission_note then
      new.permission_checked_at := now(); new.permission_checked_by := auth.uid();
    end if;
  end if;
  new.next_check_due := case when new.last_checked_at is null then new.created_at
                             else new.last_checked_at + make_interval(days => new.check_every_days) end;
  return new;
end $$;

-- SEC-21: what a source IS (its URL, kind, primary flag) is admin-only after creation; the change is audited (audit_source).
create or replace function app.guard_source_reclassify() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if (new.url is distinct from old.url or new.kind is distinct from old.kind or new.is_primary is distinct from old.is_primary)
     and not app.trusted_writer() and not app.is_admin() then
    raise exception 'GB043 only an admin can change a source''s address, kind or primary status' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger source_reclassify_guard before update on public.source for each row execute function app.guard_source_reclassify();

-- SEC-23: references to staff accounts in the registry become NULL when the account is erased (NDPA). The check log stays
-- append-only except for exactly that change.
alter table public.source_check drop constraint source_check_checked_by_fkey,
  add constraint source_check_checked_by_fkey foreign key (checked_by) references auth.users(id) on delete set null;
alter table public.source drop constraint source_created_by_fkey,
  add constraint source_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.source drop constraint source_permission_checked_by_fkey,
  add constraint source_permission_checked_by_fkey foreign key (permission_checked_by) references auth.users(id) on delete set null;
create or replace function app.source_check_append_only() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and old.checked_by is not null and new.checked_by is null
     and (to_jsonb(new) - 'checked_by') = (to_jsonb(old) - 'checked_by')
     and not exists (select 1 from auth.users u where u.id = old.checked_by) then
    return new;                                            -- erasure of a former staff account (ON DELETE SET NULL)
  end if;
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end $$;
drop trigger source_check_append_only on public.source_check;
create trigger source_check_append_only before update or delete on public.source_check for each row execute function app.source_check_append_only();

-- ================================================================ 11. function privileges (GB-F-026, SEC-03)
-- Postgres grants EXECUTE to PUBLIC on every new function; 0002's revoke covered only the app functions that existed then.
revoke execute on all functions in schema app from public, anon, authenticated;
alter default privileges revoke execute on functions from public;   -- for functions this role creates from now on
-- needed by RLS policies, CHECK constraints, index expressions and SECURITY INVOKER triggers fired by API roles
grant execute on function app.is_staff(), app.is_admin(), app.cycle_is_public(uuid) to anon, authenticated;
grant execute on function app.all_iso2(text[]), app.url_host(text), app.canonical_host(text), app.host_allowed(text, text, text[]),
  app.valid_https_url(text), app.valid_host(text), app.is_public_suffix(text), app.site_host(text), app.browser_host(text),
  app.title_tokens(text), app.trusted_writer() to authenticated;
grant execute on all functions in schema app to service_role;

revoke execute on function public.go_resolve(uuid, text, text, text, boolean, text, bigint),
  public.go_resolve(uuid, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.go_resolve(uuid, text, text, text, boolean, text, bigint),
  public.go_resolve(uuid, text, text, text, boolean, text) to service_role;
revoke execute on function public.consume_quota(text, int, date) from public, anon, authenticated;   -- already so since 0003; explicit
grant select on app.content_author to service_role;   -- authorship is written only by the definer triggers
