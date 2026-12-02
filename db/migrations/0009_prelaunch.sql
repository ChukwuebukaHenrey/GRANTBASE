-- 0009 · Pre-launch security follow-ups (remediation F1).
-- Fixes: GB-F-045 / SEC-44 (organisation domain trust), GB-F-047 / SEC-43 (risk inheritance by canonical link),
-- GB-F-046 / SEC-42 (authorship of programme and organisation text), GB-F-048 / SEC-49 (evidence links),
-- GB-F-049 / SEC-47 (click ledger), GB-F-051 / SEC-45 (verified rule moved to another cycle).
-- Reference: docs/audit/AUDIT-SECURITY.md "Cycle 2 — R1b / migration 0007", docs/02-database.md.
-- Applies on top of 0007 alone, and after an 0008 that redefines only expire_cycles, plan_reminders, calendar_feed,
-- notify_savers, outbox_*, subscribe_*, unsubscribe, delete_me, retention_purge, submit_report, build_weekly_digest,
-- record_payment, record_bounce, set_reminder_consent, v_active_placement and email_context (none is redefined here).
--
-- New error codes: GB060 organisation domain is not the organisation's own site (public suffix or shared hosting site) ·
-- GB061 an allowed subdomain is not a proper, non-shared subdomain of the official domain · GB062 evidence link is on a site
-- that is not the organisation's own and no admin has approved it. GB063-GB069 are reserved.
--
-- Every function added here is revoked from public, anon and authenticated (test I40a is an exact allowlist).

-- ================================================================ 1. which hosts are trusted (SEC-44)
-- Hosts and platforms that serve content ANYONE can publish (forms, sites, blogs, file shares, link shorteners, static hosts).
-- A link on one of them says nothing about who wrote it, so it is never trusted by host: only an admin, for that exact link.
create or replace function app.is_shared_host(h text) returns boolean language sql immutable as $$
  select regexp_replace(lower(coalesce(h, '')), '^www\.', '') in (
      'docs.google.com', 'forms.gle', 'sites.google.com', 'drive.google.com', 'forms.office.com', 'forms.microsoft.com',
      'typeform.com', 'jotform.com', 'form.jotform.com', 'airtable.com', 'eventbrite.com', 'bit.ly', 'tinyurl.com',
      'linktr.ee', 'medium.com', 'facebook.com', 'm.facebook.com', 'instagram.com', 'linkedin.com', 'x.com',
      'twitter.com', 't.me', 'wa.me', 'chat.whatsapp.com', 'youtube.com', 'github.com', 'notion.site',
      -- 0009: shorteners, file shares and the static-hosting roots
      't.co', 'goo.gl', 'is.gd', 'cutt.ly', 'rb.gy', 'shorturl.at', 'tiny.cc', 'ow.ly', 'bit.do', 'lnkd.in', 'fb.me', 'msha.ke',
      'beacons.ai', 'carrd.co', 'canva.site', 'dropbox.com', '1drv.ms', 'onedrive.live.com', 'forms.zohopublic.com',
      'github.io', 'netlify.app', 'vercel.app', 'pages.dev', 'web.app', 'firebaseapp.com', 'herokuapp.com', 'glitch.me',
      'wixsite.com', 'weebly.com', 'webflow.io', 'wordpress.com', 'blogspot.com', 'substack.com', 'sharepoint.com')
    or lower(coalesce(h, '')) ~ '\.(typeform\.com|notion\.site|wordpress\.com|blogspot\.com|substack\.com|github\.io|netlify\.app|vercel\.app|pages\.dev|web\.app|firebaseapp\.com|herokuapp\.com|glitch\.me|wixsite\.com|weebly\.com|webflow\.io|carrd\.co|canva\.site|sharepoint\.com|zohopublic\.com)$' $$;

-- Explicitly trusted subdomains an admin chose for an organisation (an empty list by default). Admin-only (GB040).
alter table public.organisation add column allowed_subdomains text[] not null default '{}';
comment on column public.organisation.allowed_subdomains is
  'Subdomains of official_domain that /go and publish_cycle trust (0009). Without an entry only the exact domain and www. are trusted. Set by an admin.';

-- Is the link's host trusted for this organisation? The exact official domain (and its www. twin), or a host the admin listed.
-- Never a shared / user-content host, whatever the list says: those need an admin to approve the exact link (publication_version.offdomain_url).
-- Subdomains of the domain are NOT trusted unless listed in p_allowed (organisation.allowed_subdomains).
-- SECURITY DEFINER only so that it can read the shared-host list (is_shared_host is not exposed to API roles); it reads no table.
create or replace function app.host_allowed(p_url text, p_org_domain text, p_allowed text[]) returns boolean
language sql immutable security definer set search_path = public, pg_temp as $$
  select coalesce(h is not null and not app.is_shared_host(h) and (
       (d is not null and (h = d or h = 'www.' || d or ('www.' || h) = d))
    or h = any (array(select lower(x) from unnest(coalesce(p_allowed, '{}')) x where app.valid_host(lower(x))))), false)
  from (select app.url_host(p_url) as h,
               case when app.valid_host(lower(p_org_domain)) then lower(p_org_domain) end as d) x $$;

-- Subdomains an admin trusted for the organisation whose official domain this is.
create or replace function app.org_subdomains(p_domain text) returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select array_agg(distinct s order by s) from public.organisation o, unnest(o.allowed_subdomains) s
                   where p_domain is not null and o.official_domain = p_domain), '{}') $$;

-- Exact link, for admin approvals: https host (lowercase as validated), path without trailing slash, the query as written,
-- no fragment. NULL when the link is not a plain https link (so it never matches an approval).
create or replace function app.url_exact(u text) returns text language sql immutable as $$
  select case when app.valid_https_url(u) then
    'https://' || app.canonical_host(u) || rtrim(coalesce(substring(u from '^https://[^/?#]*(/[^?#]*)'), ''), '/')
    || coalesce('?' || nullif(substring(u from '\?([^#]*)'), ''), '') end $$;

-- Link identity for risk inheritance (SEC-43): host (case, www./m., default port, trailing dot ignored) plus path (case and
-- trailing slashes ignored); query and fragment removed. https://X.org/a/?ref=1#y and https://www.x.org/a are the same link.
create or replace function app.link_key(u text) returns text language sql immutable as $$
  select case when app.browser_host(u) is null then null
              else app.site_host(app.browser_host(u))
                   || rtrim(lower(coalesce(substring(replace(u, '\', '/') from '^[A-Za-z][A-Za-z0-9+.-]*://[^/?#]*([^?#]*)'), '')), '/') end $$;

-- Organisation domain and subdomain allowlist (SEC-44). The domain may not be a public suffix or a shared hosting site, even for
-- an admin (GB060); the allowlist is admin-only and may hold only proper, non-shared subdomains of the domain (GB061).
-- Rewrites 0007's guard (admin-only trust anchor, audited, verified_by stamped).
create or replace function app.guard_organisation() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare anchor_changed boolean; subs_set_changed boolean; x text;
begin
  anchor_changed := case when tg_op = 'INSERT' then new.official_domain is not null or new.verified_at is not null or new.verified_by is not null
                         else new.official_domain is distinct from old.official_domain or new.verified_at is distinct from old.verified_at
                              or new.verified_by is distinct from old.verified_by end;
  subs_set_changed := case when tg_op = 'INSERT' then cardinality(new.allowed_subdomains) > 0
                           else new.allowed_subdomains is distinct from old.allowed_subdomains end;
  if (anchor_changed or subs_set_changed) and not app.trusted_writer() and not app.is_admin() then
    raise exception 'GB040 only an admin can set an organisation''s official domain' using errcode = '42501';
  end if;
  -- applies to everybody, including admins and the owner: a domain that anyone can publish on is not an organisation's own
  if new.official_domain is not null and (tg_op = 'INSERT' or new.official_domain is distinct from old.official_domain)
     and (app.is_public_suffix(new.official_domain) or not app.host_allowed('https://' || new.official_domain, new.official_domain, '{}')) then
    raise exception 'GB060 % is a public suffix or a shared hosting site, not the organisation''s own website', left(new.official_domain, 100) using errcode = '23514';
  end if;
  if cardinality(new.allowed_subdomains) > 0 then
    for x in select unnest(new.allowed_subdomains) loop
      if new.official_domain is null or x is null or right(x, length(new.official_domain) + 1) <> '.' || new.official_domain
         or not app.host_allowed('https://' || x, new.official_domain, array[x]) then
        raise exception 'GB061 % is not a subdomain of the official domain that an admin can trust', left(coalesce(x, 'null'), 100) using errcode = '23514';
      end if;
    end loop;
  end if;
  -- the admin who sets the trust anchor is recorded as having verified it
  if anchor_changed and not app.trusted_writer() then
    if new.official_domain is null then new.verified_at := null; new.verified_by := null;
    else new.verified_at := now(); new.verified_by := auth.uid(); end if;
  end if;
  return new;
end $$;

-- Grandfather the subdomains that live listings already use (they were trusted under the old rule), shared hosts excluded.
update public.organisation o set allowed_subdomains = coalesce((
  select array_agg(distinct h order by h) from (
    select app.url_host(coalesce(v.snapshot ->> 'apply_url', v.snapshot ->> 'official_url')) as h
    from public.cycle c join public.programme p on p.id = c.programme_id
    join lateral (select pv.snapshot from public.publication_version pv where pv.cycle_id = c.id order by pv.id desc limit 1) v on true
    where p.org_id = o.id and c.status in ('published', 'closed')) u
  where h is not null and h <> o.official_domain and h <> 'www.' || o.official_domain
    and right(h, length(o.official_domain) + 1) = '.' || o.official_domain and not app.is_shared_host(h)), '{}')
where o.official_domain is not null;

-- Structural risk of an approved snapshot. As 0007, but "off the organisation's domain" now honours the organisation's allowed subdomains.
create or replace function app.snapshot_risk(s jsonb) returns int language sql stable security definer set search_path = public, pg_temp as $$
  select case when s is null then 0 else
      (case when coalesce((s ->> 'fee_required')::boolean, false)
                 or app.fee_text(concat_ws(' ', s ->> 'fee_note', s ->> 'benefit', s ->> 'summary',
                                           (select string_agg(e ->> 'quote', ' ') from jsonb_array_elements(coalesce(s -> 'evidence', '[]')) e)))
            then 50 else 0 end)
    + (case when not app.host_allowed(coalesce(s ->> 'apply_url', s ->> 'official_url'), s ->> 'official_domain', app.org_subdomains(s ->> 'official_domain')) then 25 else 0 end)
    + (case when app.browser_host(coalesce(s ->> 'apply_url', s ->> 'official_url'))
                 ~ '^(bit\.ly|tinyurl\.com|t\.co|goo\.gl|is\.gd|cutt\.ly|rb\.gy|shorturl\.at)$' then 20 else 0 end) end $$;

-- ================================================================ 2. risk inheritance by canonical link (SEC-43)
-- As 0007, but "the same link" means the same destination: host plus path, ignoring case, www., trailing slash, query and fragment.
create or replace function app.risk_floor(p_cycle uuid) returns int language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(app.structural_risk(p_cycle),
                  coalesce((select max(s.risk_score) from public.cycle c join public.cycle s on s.id <> c.id
                              and (s.programme_id = c.programme_id
                                   or app.link_key(coalesce(s.apply_url, s.official_url)) = app.link_key(coalesce(c.apply_url, c.official_url)))
                            where c.id = p_cycle), 0)) $$;

-- ================================================================ 3. approvals bind to the exact link (SEC-44, SEC-49)
alter table public.publication_version add column offdomain_url text, add column evidence_approved text[] not null default '{}';
comment on column public.publication_version.offdomain_url is
  'exact link (app.url_exact) an admin approved with this version although its host is not trusted for the organisation (GB031 override); replaces host-wide offdomain_host';
comment on column public.publication_version.evidence_approved is 'evidence links off the organisation''s sites that an admin approved with this version (GB062 override)';
-- an approval given before 0009 covered a host; it now covers the one link that version sent people to
update public.publication_version pv set offdomain_url = app.url_exact(coalesce(pv.snapshot ->> 'apply_url', pv.snapshot ->> 'official_url'))
 where pv.offdomain_host is not null and pv.offdomain_url is null;

create or replace function app.guard_publication_version() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if not app.trusted_writer() or coalesce(current_setting('app.publishing', true), '') <> new.cycle_id::text then
      raise exception 'GB045 publication versions are created only by publish_cycle' using errcode = '42501';
    end if;
  elsif new.snapshot is distinct from old.snapshot or new.snapshot_hash is distinct from old.snapshot_hash
        or new.cycle_id is distinct from old.cycle_id or new.approved_by is distinct from old.approved_by
        or new.risk_score is distinct from old.risk_score or new.offdomain_host is distinct from old.offdomain_host
        or new.offdomain_url is distinct from old.offdomain_url or new.evidence_approved is distinct from old.evidence_approved then
    raise exception 'GB045 an approved snapshot cannot be rewritten' using errcode = '42501';
  end if;
  return new;
end $$;

-- ================================================================ 4. four-eyes authorship of programme / organisation text (SEC-42)
-- Which part of the snapshot an item comes from: the cycle, its programme, or the programme's organisation.
create or replace function app.item_scope(k text) returns text language sql immutable as $$
  select case when k in ('f:programme_slug', 'f:programme_name', 'f:type', 'f:disciplines', 'f:summary', 'f:recurring', 'f:origin_country') then 'programme'
              when k in ('f:org_name', 'f:official_domain') then 'organisation'
              else 'cycle' end $$;

-- Authorship of programme and organisation fields lives with the row, so every cycle of the programme sees the real author.
create table app.content_author_entity (
  entity text not null check (entity in ('programme', 'organisation')),
  entity_id uuid not null, item text not null, value_hash text not null,
  author uuid, legacy boolean not null default false, at timestamptz not null default now(),
  primary key (entity, entity_id, item));
revoke all on app.content_author_entity from public, anon, authenticated;
grant select on app.content_author_entity to service_role;

create or replace function app.record_entity_authorship(p_entity text, p_id uuid, p_actor uuid, p_legacy boolean default false) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare items jsonb;
begin
  if p_entity = 'programme' then
    select jsonb_build_object('f:programme_slug', p.slug, 'f:programme_name', p.name, 'f:type', p.type, 'f:disciplines', p.disciplines,
                              'f:summary', p.summary, 'f:recurring', p.recurring, 'f:origin_country', p.origin_country)
      into items from public.programme p where p.id = p_id;
  else
    select jsonb_build_object('f:org_name', o.name, 'f:official_domain', o.official_domain) into items from public.organisation o where o.id = p_id;
  end if;
  if items is null then return; end if;
  insert into app.content_author_entity(entity, entity_id, item, value_hash, author, legacy)
  select p_entity, p_id, k, md5(v::text), case when p_legacy then null else p_actor end, p_legacy from jsonb_each(items) x(k, v)
  on conflict (entity, entity_id, item) do update set value_hash = excluded.value_hash, author = excluded.author, legacy = excluded.legacy, at = now()
   where app.content_author_entity.value_hash is distinct from excluded.value_hash;
end $$;

-- baseline: authorship of text that exists now is unknown (legacy), exactly as 0007 treated cycles
do $$ declare r record; begin
  for r in select id from public.programme loop perform app.record_entity_authorship('programme', r.id, null, true); end loop;
  for r in select id from public.organisation loop perform app.record_entity_authorship('organisation', r.id, null, true); end loop;
end $$;
-- per-cycle rows for programme / organisation items were the bug: they credit whoever wrote the cycle
delete from app.content_author where app.item_scope(item) <> 'cycle';

-- A cycle records authorship of its OWN items only.
create or replace function app.record_authorship(p_cycle uuid, p_actor uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare items jsonb;
begin
  items := app.content_items(app.cycle_snapshot(p_cycle));
  if items is null then return; end if;                    -- cycle is being deleted
  insert into app.content_author(cycle_id, item, value_hash, author)
  select p_cycle, k, md5(v::text), p_actor from jsonb_each(items) x(k, v) where k like 'f:%' and app.item_scope(k) = 'cycle'
  on conflict (cycle_id, item) do update set value_hash = excluded.value_hash, author = excluded.author, legacy = false, at = now()
   where content_author.value_hash is distinct from excluded.value_hash;
  insert into app.content_author(cycle_id, item, value_hash, author)
  select p_cycle, k, md5(v::text), p_actor from jsonb_each(items) x(k, v) where k like 'ev:%'
  on conflict (cycle_id, item) do update set removed_by = null, at = now() where content_author.removed_by is not null;
  update app.content_author set removed_by = p_actor, at = now()
   where cycle_id = p_cycle and item like 'ev:%' and removed_by is null and not items ? item;
end $$;

create or replace function app.track_content() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb := to_jsonb(coalesce(new, old));
begin
  if tg_table_name = 'cycle' then
    perform app.record_authorship(new.id, auth.uid());
  elsif tg_table_name in ('cycle_evidence', 'eligibility_spec') then
    perform app.record_authorship((r ->> 'cycle_id')::uuid, auth.uid());
    if tg_op = 'UPDATE' and new.cycle_id is distinct from old.cycle_id then perform app.record_authorship(old.cycle_id, auth.uid()); end if;
  elsif tg_table_name = 'programme' then
    perform app.record_entity_authorship('programme', new.id, auth.uid());
  elsif tg_table_name = 'organisation' then
    perform app.record_entity_authorship('organisation', new.id, auth.uid());
  end if;
  return coalesce(new, old);
end $$;
create trigger programme_track_content_ins after insert on public.programme for each row execute function app.track_content();
create trigger organisation_track_content_ins after insert on public.organisation for each row execute function app.track_content();

-- Did p_actor author any part of the content that publishing p_cycle now would approve? As 0007, except that programme- and
-- organisation-level items are looked up against the programme / organisation row, and text some other publication of that
-- programme (or organisation) has already approved is not "content being approved" again.
create or replace function app.authored_unapproved(p_cycle uuid, p_actor uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with cyc as (select c.programme_id, p.org_id from public.cycle c join public.programme p on p.id = c.programme_id where c.id = p_cycle),
       cur as (select app.content_items(app.cycle_snapshot(p_cycle)) as i),
       prv as (select coalesce((select app.content_items(pv.snapshot) from public.publication_version pv
                                where pv.cycle_id = p_cycle order by pv.id desc limit 1), '{}'::jsonb) as i,
                      coalesce((select max(approved_at) from public.publication_version where cycle_id = p_cycle), '-infinity') as since),
       chg as (select x.k, x.v, app.item_scope(x.k) as sc from cur, prv, jsonb_each(cur.i) x(k, v) where prv.i -> x.k is distinct from x.v)
  select p_actor is not null and (
    exists (select 1 from chg, prv, cyc where
      case chg.sc
        when 'cycle' then exists (select 1 from app.content_author a where a.cycle_id = p_cycle and a.item = chg.k
                                  and ((not a.legacy and a.author = p_actor)
                                       or (a.legacy and exists (select 1 from public.admin_event e where e.entity = 'cycle' and e.entity_id = p_cycle::text
                                                                and e.actor = p_actor and e.at > prv.since))))
        when 'programme' then
          not exists (select 1 from public.publication_version pv join public.cycle sc on sc.id = pv.cycle_id
                      where sc.programme_id = cyc.programme_id and pv.snapshot -> substr(chg.k, 3) = chg.v)
          and exists (select 1 from app.content_author_entity a where a.entity = 'programme' and a.entity_id = cyc.programme_id and a.item = chg.k
                      and ((not a.legacy and a.author = p_actor)
                           or (a.legacy and exists (select 1 from public.admin_event e where e.entity = 'cycle' and e.entity_id = p_cycle::text
                                                    and e.actor = p_actor and e.at > prv.since))))
        else
          not exists (select 1 from public.publication_version pv join public.cycle sc on sc.id = pv.cycle_id join public.programme sp on sp.id = sc.programme_id
                      where sp.org_id = cyc.org_id and pv.snapshot -> substr(chg.k, 3) = chg.v)
          and exists (select 1 from app.content_author_entity a where a.entity = 'organisation' and a.entity_id = cyc.org_id and a.item = chg.k
                      and ((not a.legacy and a.author = p_actor)
                           or (a.legacy and exists (select 1 from public.admin_event e where e.entity = 'cycle' and e.entity_id = p_cycle::text
                                                    and e.actor = p_actor and e.at > prv.since))))
      end)
    or exists (select 1 from cur, prv, jsonb_each(prv.i) x(k, v)
               where not cur.i ? x.k and exists (select 1 from app.content_author a where a.cycle_id = p_cycle and a.item = x.k and a.removed_by = p_actor)))
$$;

-- ================================================================ 5. a verified rule cannot be moved to another cycle (SEC-45)
-- cycle_id is part of the rule: moving it drops "verified" and makes the mover its encoder, so it must be verified again on the new cycle.
create or replace function app.guard_eligibility_spec() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare trusted boolean := app.trusted_writer(); me uuid := auth.uid();
        moved boolean := tg_op = 'UPDATE' and new.cycle_id is distinct from old.cycle_id;
        rule_changed boolean := tg_op = 'INSERT' or new.rule is distinct from old.rule;
begin
  if moved and not trusted then
    new.verified := false; new.second_encoded_by := null;
    if me is not null then new.encoded_by := me; end if;
  elsif not trusted and me is not null then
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

-- ================================================================ 6. publish_cycle (SEC-44, SEC-49)
-- As 0007 plus: the organisation's trusted hosts are the exact domain, www. and its admin-listed subdomains; shared hosts are never
-- trusted; an admin's off-domain approval is stored for the exact link; evidence links must be on trusted hosts, be the approved
-- link, or have been approved by an admin (GB062).
create or replace function public.publish_cycle(p_cycle uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.cycle; snap jsonb; prev jsonb; v_id bigint; ev int; notified int := 0;
        v_admin boolean := app.is_admin(); v_risk int; v_target text; v_host text; v_org_domain text; v_subs text[];
        v_offdomain text; v_offurl text; v_exact text; v_ev_bad text[]; v_ev_first text;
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
  v_exact := app.url_exact(v_target);
  if not app.valid_https_url(v_target) or not app.valid_https_url(c.official_url) then
    raise exception 'GB042 % is not a plain https link', left(v_target, 200) using errcode = '23514';
  end if;
  select o.official_domain, o.allowed_subdomains into v_org_domain, v_subs
    from public.programme p join public.organisation o on o.id = p.org_id where p.id = c.programme_id;
  -- not on the organisation's own site (exact domain, www., admin-listed subdomains; never a shared host): an admin must approve THIS link
  if not app.host_allowed(v_target, v_org_domain, v_subs)
     and not exists (select 1 from public.publication_version x where x.cycle_id = p_cycle and x.offdomain_url = v_exact) then
    if not v_admin then
      raise exception 'GB031 the apply link is not on the organisation''s own domain; an admin must approve it' using errcode = '42501';
    end if;
    v_offdomain := v_host; v_offurl := v_exact;
  end if;
  -- evidence links render as direct links on the page: trusted host, the approved apply link, or an admin's approval of that exact link
  select coalesce(array_agg(distinct coalesce(app.url_exact(e.url), e.url)), '{}') into v_ev_bad
    from public.cycle_evidence e
   where e.cycle_id = p_cycle and not app.host_allowed(e.url, v_org_domain, v_subs)
     and app.url_exact(e.url) is distinct from v_exact
     and not exists (select 1 from public.publication_version x where x.cycle_id = p_cycle and app.url_exact(e.url) = any (x.evidence_approved));
  -- medium risk (20-39): the publisher must not have authored any of the content being approved (four-eyes)
  if v_risk >= 20 and not v_admin and app.authored_unapproved(p_cycle, auth.uid()) then
    raise exception 'GB034 medium-risk listing: a different editor must review and publish it' using errcode = '42501';
  end if;

  update public.cycle set last_checked_at = now(), last_checked_by = auth.uid(),
         published_at = coalesce(published_at, now()) where id = p_cycle;
  snap := app.cycle_snapshot(p_cycle);
  select snapshot into prev from public.publication_version where cycle_id = p_cycle order by id desc limit 1;
  perform set_config('app.publishing', p_cycle::text, true);
  insert into public.publication_version(cycle_id, snapshot, snapshot_hash, approved_by, risk_score, offdomain_host, offdomain_url, evidence_approved)
  values (p_cycle, snap, app.sha256_hex(snap::text), auth.uid(), v_risk, v_offdomain, v_offurl, case when v_admin then v_ev_bad else '{}' end) returning id into v_id;
  perform set_config('app.publishing', '', true);
  -- refused after the version insert so that the aggregator-evidence rule (GB037, raised by the insert trigger, admins included) keeps precedence; the raise rolls the version back
  if cardinality(v_ev_bad) > 0 and not v_admin then
    v_ev_first := app.url_host(v_ev_bad[1]);
    raise exception 'GB062 an evidence link (%) is not on the organisation''s own site; an admin must approve it', left(coalesce(v_ev_first, v_ev_bad[1]), 100) using errcode = '42501';
  end if;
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

-- ================================================================ 7. /go click ledger (SEC-47)
-- Rows of the click ledger that are NOT stored once a cap is reached are counted here (one row per cycle, Lagos day and reason),
-- so totals stay right and a flood cannot hide.
create table public.click_overflow (
  cycle_id uuid not null, wat_day date not null, reason text not null check (reason in ('ip_cap', 'filtered_cap', 'day_cap', 'rate_limited')),
  n bigint not null default 0, primary key (cycle_id, wat_day, reason));
alter table public.click_overflow enable row level security;
revoke all on public.click_overflow from public, anon, authenticated;
grant select on public.click_overflow to service_role;
alter table public.click add column net_hash text;
comment on column public.click.net_hash is 'hash of the visitor''s network prefix (IPv4 /24, IPv6 /48), sent by the Worker; NULL for callers that do not send it';

-- /go, eight-argument form (the Worker's). New in 0009:
--   * p_net: hash of the visitor's network prefix. The "cycle_burst" rule (30 unfiltered clicks in 60 s) now applies WITHIN one
--     network, so one network can no longer decide which clicks another network gets (SEC-47). Callers that send no network
--     (the six- and seven-argument forms) keep the previous cycle-wide behaviour.
--   * p_ua_class = 'limited' means the Worker's per-IP limiter refused to let this request be logged: the redirect decision is
--     computed as usual, nothing is stored, and the request is counted in click_overflow ('rate_limited').
--   * one source (ip_hash) is stored at most 100 times per cycle per Lagos day (ip_cap); beyond that it is counted only.
--   * the 10,000-rows-a-day cap per cycle is consumed ONLY by unfiltered (delivered, human) clicks. Filtered requests (HEAD, bots,
--     previews, bursts, refused or interstitial outcomes) have their own cap of 2,000 stored rows a day; beyond it they are counted
--     in click_overflow. A HEAD flood therefore cannot use up the day for genuine clicks.
-- The redirect decision never depends on any of this. Returns the same keys as the seven-argument form.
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
  snap := v.snapshot;
  blocked := exists (select 1 from public.edge_blocklist where cycle_id = p_cycle);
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

-- the older forms are this function with no network
create or replace function public.go_resolve(p_cycle uuid, p_token text, p_ip_hash text, p_ua_class text,
                                             p_is_head boolean, p_channel text, p_placement bigint) returns jsonb
language sql security definer set search_path = public, pg_temp as $$
  select public.go_resolve(p_cycle, p_token, p_ip_hash, p_ua_class, p_is_head, p_channel, p_placement, null::text) $$;

-- ================================================================ 7b. genuine links with raw spaces (SEC-32)
-- 0007 refuses a raw space anywhere in a link (GB042), which also refused genuine official pages whose path or query contains one.
-- Editors' links are now tidied first (surrounding spaces trimmed, inner spaces percent-encoded, as a browser does); a space in the
-- HOST still fails (the encoded host is not canonical). Everything else is as strict as before. Unicode hosts (IDN) must still be
-- entered as punycode: the admin console should convert them with packages/platform canonicalLink (GB-F-054).
create or replace function app.guard_links() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare bad text;
begin
  if app.trusted_writer() then return new; end if;
  if tg_table_name = 'cycle' then
    new.official_url := replace(btrim(new.official_url), ' ', '%20');
    new.apply_url := replace(btrim(new.apply_url), ' ', '%20');
    if not app.valid_https_url(new.official_url) then bad := new.official_url;
    elsif new.apply_url is not null and not app.valid_https_url(new.apply_url) then bad := new.apply_url;
    else select x into bad from unnest(new.allowed_domains) x where not app.valid_host(x) limit 1;
    end if;
  elsif tg_table_name = 'cycle_evidence' then
    new.url := replace(btrim(new.url), ' ', '%20');
    if not app.valid_https_url(new.url) then bad := new.url; end if;
  elsif tg_table_name = 'programme' then
    new.official_home_url := replace(btrim(new.official_home_url), ' ', '%20');
    if not app.valid_https_url(new.official_home_url) then bad := new.official_home_url; end if;
  end if;
  if bad is not null then
    raise exception 'GB042 % is not a plain https link (lowercase host, no port, user name, backslash, spaces or trailing dot)', left(bad, 200)
      using errcode = '23514';
  end if;
  return new;
end $$;

-- ================================================================ 9. duplicate detection keeps matching an organisation's subdomains
-- host_allowed is now a TRUST test (exact domain only). Duplicate detection is a hint for editors, not a trust decision: a submission
-- from apply.<domain> is still very likely the same organisation. Only this one call changed in duplicate_candidates (0006).
create or replace function app.same_org_site(p_url text, p_domain text) returns boolean language sql immutable as $$
  select coalesce(app.url_host(p_url) is not null and p_domain is not null
                  and (app.url_host(p_url) = p_domain or right(app.url_host(p_url), length(p_domain) + 1) = '.' || p_domain), false) $$;
revoke execute on function app.same_org_site(text, text) from public, anon, authenticated;
grant execute on function app.same_org_site(text, text) to service_role;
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
           (dom is not null and exists (select 1 from unnest(v_hosts) h where app.same_org_site('https://' || h, dom))) as dom_match,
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

-- ================================================================ 8. privileges
revoke execute on function app.org_subdomains(text), app.url_exact(text), app.link_key(text), app.item_scope(text),
  app.record_entity_authorship(text, uuid, uuid, boolean) from public, anon, authenticated;
revoke execute on function public.go_resolve(uuid, text, text, text, boolean, text, bigint, text) from public, anon, authenticated;
grant execute on function public.go_resolve(uuid, text, text, text, boolean, text, bigint, text) to service_role;
grant execute on function app.org_subdomains(text), app.url_exact(text), app.link_key(text), app.item_scope(text) to service_role;
