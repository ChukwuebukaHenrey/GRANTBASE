-- Programme and organisation links on a working draft are editable. Bind
-- new approvals to their actual subjects without changing the public snapshot.
-- Historical snapshots contain no subject IDs. Never infer them from current
-- links. An earlier approval still stands on its own intake, but cannot
-- provide independent approval for another intake without this association.
create table app.publication_subject (
  version_id bigint primary key references public.publication_version(id) on delete cascade,
  programme_id uuid not null,
  organisation_id uuid
);
create index publication_subject_programme on app.publication_subject(programme_id);
create index publication_subject_org on app.publication_subject(organisation_id);
alter table app.publication_subject enable row level security;
revoke all on app.publication_subject from public, anon, authenticated, service_role;

-- publish_cycle already locks the cycle and inserts as the migration owner.
-- Lock the programme before recording its parent, including direct publishes.
create or replace function app.capture_publication_subject() returns trigger
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
declare
  programme uuid;
  organisation uuid;
begin
  select p.id, p.org_id into strict programme, organisation
    from public.cycle c join public.programme p on p.id = c.programme_id
    where c.id = new.cycle_id for share of p;
  if new.snapshot is distinct from app.cycle_snapshot(new.cycle_id) then
    raise exception 'GB080 This draft changed. Reload it before continuing.';
  end if;
  insert into app.publication_subject(version_id, programme_id, organisation_id)
  values (new.id, programme, organisation);
  return new;
end $$;
revoke all on function app.capture_publication_subject() from public, anon, authenticated, service_role;
create trigger publication_subject_capture after insert on public.publication_version
  for each row execute function app.capture_publication_subject();

-- GB-F-056. A publisher's own approval on another intake cannot supply the
-- independent review of a shared programme or organisation field. As in 0009,
-- compare only changed items, preserving cycle authorship and evidence removals.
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
          not exists (select 1 from public.publication_version pv join app.publication_subject sc on sc.version_id = pv.id
                      where sc.programme_id = cyc.programme_id and pv.approved_by <> p_actor
                        and pv.snapshot -> substr(chg.k, 3) = chg.v)
          and exists (select 1 from app.content_author_entity a where a.entity = 'programme' and a.entity_id = cyc.programme_id and a.item = chg.k
                      and ((not a.legacy and a.author = p_actor)
                           or (a.legacy and exists (select 1 from public.admin_event e where e.entity = 'cycle' and e.entity_id = p_cycle::text
                                                    and e.actor = p_actor and e.at > prv.since))))
        else
          not exists (select 1 from public.publication_version pv join app.publication_subject sc on sc.version_id = pv.id
                      where sc.organisation_id = cyc.org_id and pv.approved_by <> p_actor
                        and pv.snapshot -> substr(chg.k, 3) = chg.v)
          and exists (select 1 from app.content_author_entity a where a.entity = 'organisation' and a.entity_id = cyc.org_id and a.item = chg.k
                      and ((not a.legacy and a.author = p_actor)
                           or (a.legacy and exists (select 1 from public.admin_event e where e.entity = 'cycle' and e.entity_id = p_cycle::text
                                                    and e.actor = p_actor and e.at > prv.since))))
      end)
    or exists (select 1 from cur, prv, jsonb_each(prv.i) x(k, v)
               where not cur.i ? x.k and exists (select 1 from app.content_author a where a.cycle_id = p_cycle and a.item = x.k and a.removed_by = p_actor)))
$$;

-- GB-F-057. Normalize paths only for risk comparison. Keep exact authorizations,
-- evidence links, redirect destinations and stored snapshots unchanged.
create or replace function app.link_key(u text) returns text
language plpgsql immutable strict set search_path = pg_catalog, pg_temp as $$
declare
  host text := app.site_host(app.browser_host(u));
  -- Keep the authority delimiter explicit so a bare host has an empty path.
  path text := lower(coalesce(substring(replace(u, '\', '/') from '^[A-Za-z][A-Za-z0-9+.-]*://[^/?#]*([^?#]*)'), ''));
  esc text;
  code int;
  part text;
  segments text[] := '{}';
begin
  if host is null then return null; end if;
  -- Decode RFC 3986 unreserved octets only. Encoded slashes stay within
  -- their segment, and percent-encoded dots participate in path resolution.
  if position('%' in path) > 0 then
    for esc in select distinct m[1] from regexp_matches(path, '%[0-9a-f]{2}', 'g') m loop
      code := get_byte(decode(substr(esc, 2), 'hex'), 0);
      continue when code = 0 or code > 127;
      if chr(code) ~ '^[A-Za-z0-9._~-]$' then
        path := replace(path, esc, lower(chr(code)));
      end if;
    end loop;
  end if;
  -- Resolve dot segments before collapsing repeated separators, as in a
  -- browser. Ignore the directory index and servlet session identifier.
  foreach part in array string_to_array(substr(path, 2), '/') loop
    if part = '..' then
      segments := segments[1:cardinality(segments)-1];
    elsif part <> '.' then
      segments := array_append(segments, regexp_replace(part, ';jsessionid=[^;]*', '', 'g'));
    end if;
  end loop;
  segments := array_remove(segments, '');
  if segments[cardinality(segments)] in ('index.html', 'index.htm') then
    segments := segments[1:cardinality(segments)-1];
  end if;
  return host || rtrim('/' || array_to_string(segments, '/'), '/');
end $$;

-- Compare the official domain with its explicitly approved subdomains at
-- the same path. Do not conflate separate paths, unrelated sibling hosts
-- or arbitrary subdomains. Same-programme and exact-host matches still apply.
create or replace function app.risk_floor(p_cycle uuid) returns int
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  programme uuid;
  target text;
  domain_name text;
  subdomains text[];
  host text;
  path text;
  keys text[];
begin
  select c.programme_id, app.link_key(coalesce(c.apply_url, c.official_url)),
         app.site_host(o.official_domain), coalesce(o.allowed_subdomains, '{}')
    into programme, target, domain_name, subdomains
    from public.cycle c join public.programme p on p.id = c.programme_id
    left join public.organisation o on o.id = p.org_id
   where c.id = p_cycle;
  if not found then return 0; end if;
  keys := array[target];
  host := split_part(target, '/', 1);
  path := substr(target, length(host) + 1);
  if host = domain_name then
    keys := keys || array(select app.site_host(h) || path from unnest(subdomains) h);
  elsif host = any(subdomains) then
    keys := array_append(keys, domain_name || path);
  end if;
  return greatest(app.structural_risk(p_cycle),
    (select max(s.risk_score) from public.cycle s
      where s.id <> p_cycle and s.risk_score > 0
        and (s.programme_id = programme or app.link_key(coalesce(s.apply_url, s.official_url)) = any(keys))));
end $$;
