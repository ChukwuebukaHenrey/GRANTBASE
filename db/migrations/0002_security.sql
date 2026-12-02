-- Security model: RLS on every table, column-limited public views, guarded status transitions.
-- Reference: docs/02-database.md §Security, docs/04-auth.md

-- ---------------------------------------------------------------- helpers
create or replace function app.is_staff() returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.staff where user_id = auth.uid()) $$;
create or replace function app.is_admin() returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.staff where user_id = auth.uid() and role = 'admin') $$;
create or replace function app.cycle_is_public(p uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.cycle where id = p and status in ('published','closed')) $$;

-- host check used by /go: the redirect target must be the organisation's domain, a subdomain of it,
-- or a host explicitly allowed on the cycle.
create or replace function app.url_host(u text) returns text language sql immutable as $$
  select lower(substring(u from '^https://([^/:?#]+)')) $$;
create or replace function app.host_allowed(p_url text, p_org_domain text, p_allowed text[]) returns boolean language sql immutable as $$
  select app.url_host(p_url) is not null and (
       (p_org_domain is not null and (app.url_host(p_url) = p_org_domain or app.url_host(p_url) like '%.' || p_org_domain))
    or app.url_host(p_url) = any (coalesce(p_allowed, '{}'))) $$;

-- ---------------------------------------------------------------- updated_at + audit + guarded transitions
create or replace function app.touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger programme_touch before update on public.programme for each row execute function app.touch();
create trigger cycle_touch before update on public.cycle for each row execute function app.touch();

-- Status may only become 'published' or 'withdrawn' through publish_cycle()/withdraw_cycle(), which set
-- the transaction-local flag app.via_rpc. This guarantees evidence checks, blocklisting and notifications.
create or replace function app.guard_cycle_status() returns trigger language plpgsql as $$
begin
  if new.status is distinct from old.status
     and new.status in ('published','withdrawn','quarantined')
     and coalesce(current_setting('app.via_rpc', true), '') <> 'on' then
    raise exception 'GB010 status % can only be set through the publishing functions', new.status using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger cycle_guard before update on public.cycle for each row execute function app.guard_cycle_status();

-- Editors may raise a risk score but never lower it; only an admin can clear risk (closes the GB025 bypass).
create or replace function app.guard_risk() returns trigger language plpgsql as $$
begin
  if new.risk_score < old.risk_score and not app.is_admin() and coalesce(current_setting('app.via_rpc', true), '') <> 'on' then
    raise exception 'GB033 only an admin can lower a risk score' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger cycle_guard_risk before update of risk_score on public.cycle for each row execute function app.guard_risk();

-- Structural risk the database can see without the source text (fee, off-domain or shortened links).
-- publish_cycle() uses greatest(editor score, structural floor), so a cycle can't be published "low risk" by omission.
create or replace function app.structural_risk(p_cycle uuid) returns int language sql stable security definer set search_path = public, pg_temp as $$
  select (case when c.fee_required then 50 else 0 end)
       + (case when not app.host_allowed(coalesce(c.apply_url, c.official_url), o.official_domain, '{}') then 25 else 0 end)
       + (case when app.url_host(coalesce(c.apply_url, c.official_url)) ~ '^(bit\.ly|tinyurl\.com|t\.co|goo\.gl|is\.gd|cutt\.ly|rb\.gy|shorturl\.at)$' then 20 else 0 end)
  from public.cycle c join public.programme p on p.id = c.programme_id left join public.organisation o on o.id = p.org_id
  where c.id = p_cycle $$;

create or replace function app.audit_cycle() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare changed text[];
begin
  if tg_op = 'UPDATE' then
    select array_agg(k) into changed from jsonb_each(to_jsonb(new)) n(k, v)
     where to_jsonb(old) -> k is distinct from v and k not in ('updated_at');
  end if;
  insert into public.admin_event(actor, action, entity, entity_id, detail)
  values (auth.uid(), tg_op, 'cycle', new.id::text, jsonb_build_object('changed', changed));
  return new;
end $$;
create trigger cycle_audit after insert or update on public.cycle for each row execute function app.audit_cycle();
create index admin_event_entity_idx on public.admin_event (entity, entity_id, at);

-- ---------------------------------------------------------------- member creation (18+ only)
create or replace function app.on_auth_user_created() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(new.raw_user_meta_data ->> 'is_adult', 'false') <> 'true' then
    raise exception 'GB001 accounts are for people aged 18 or over' using errcode = 'P0001';
  end if;
  insert into public.member(id, is_adult) values (new.id, true);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function app.on_auth_user_created();

-- ---------------------------------------------------------------- public views (what anon may read)
create or replace function app.cycle_snapshot(p_cycle uuid) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'cycle_id', c.id, 'programme_slug', p.slug, 'programme_name', p.name, 'type', p.type, 'disciplines', p.disciplines,
    'summary', p.summary, 'recurring', p.recurring, 'origin_country', p.origin_country, 'org_name', o.name,
    'label', c.label, 'opens_at', c.opens_at, 'opens_confirmed', c.opens_confirmed,
    'deadline_at', c.deadline_at, 'deadline_tz', c.deadline_tz, 'rolling', c.rolling,
    'benefit', c.benefit, 'funding_level', c.funding_level, 'fee_required', c.fee_required, 'fee_note', c.fee_note,
    'eligible_nationalities', c.eligible_nationalities, 'eligible_residence', c.eligible_residence,
    'eligible_states', c.eligible_states, 'levels', c.levels,
    'participation_mode', c.participation_mode, 'participation_location', c.participation_location,
    'distribution_markets', c.distribution_markets, 'official_url', c.official_url, 'apply_url', c.apply_url,
    'allowed_domains', c.allowed_domains, 'official_domain', o.official_domain,
    'completeness', c.completeness, 'last_checked_at', c.last_checked_at,
    'eligibility', (select jsonb_build_object('rule', e.rule, 'verified', e.verified, 'source_conflict', e.source_conflict, 'version', e.version)
                    from public.eligibility_spec e where e.cycle_id = c.id),
    'evidence', coalesce((select jsonb_agg(jsonb_build_object('field', e.field, 'url', e.url, 'quote', e.quote, 'retrieved_at', e.retrieved_at) order by e.id)
                          from public.cycle_evidence e where e.cycle_id = c.id), '[]'::jsonb))
  from public.cycle c join public.programme p on p.id = c.programme_id left join public.organisation o on o.id = p.org_id
  where c.id = p_cycle $$;

-- The public catalogue = the latest APPROVED snapshot of each published/closed cycle + its live status.
-- Unpublished edits to the cycle row are never visible until publish_cycle() creates a new version.
create or replace view public.v_public_cycle as
  select v.snapshot || jsonb_build_object('status', c.status, 'version_id', v.id) as doc,
         c.id as cycle_id, (v.snapshot ->> 'programme_slug') as programme_slug, c.status,
         (v.snapshot ->> 'deadline_at')::timestamptz as deadline_at, v.id as version_id, v.snapshot_hash
  from public.cycle c
  join lateral (select * from public.publication_version pv where pv.cycle_id = c.id
                order by pv.id desc limit 1) v on true
  where c.status in ('published','closed');

-- Paid placements are a separate read model (ADR-15). Organic queries never join this view.
create or replace view public.v_active_placement as
  select pl.id as placement_id, pl.cycle_id, pl.slot, pl.label, pl.starts_at, pl.ends_at
  from public.placement pl join public.campaign ca on ca.id = pl.campaign_id
  where ca.status = 'active' and now() >= pl.starts_at and now() < pl.ends_at
    and app.cycle_is_public(pl.cycle_id);

-- ---------------------------------------------------------------- privileges
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on schema app from public, anon, authenticated;
grant usage on schema app to anon, authenticated, service_role;   -- needed for policies calling app.* (functions below are granted individually)
revoke execute on all functions in schema app from public, anon, authenticated;
grant execute on function app.is_staff(), app.is_admin(), app.cycle_is_public(uuid), app.all_iso2(text[]),
                          app.url_host(text), app.host_allowed(text, text, text[]) to anon, authenticated;

grant select on public.v_public_cycle, public.v_active_placement to anon, authenticated;
grant select on public.discipline, public.opp_type, public.study_level, public.ng_state to anon, authenticated;

-- members
grant select, insert, update, delete on public.save to authenticated;
grant select, insert, update on public.profile to authenticated;
grant select on public.member to authenticated;
grant select on public.calendar_token to authenticated;
-- staff (RLS narrows to staff)
grant select, insert, update on public.organisation, public.programme, public.cycle, public.cycle_evidence, public.eligibility_spec to authenticated;
grant delete on public.cycle_evidence to authenticated;
grant select on public.publication_version, public.edge_blocklist, public.report, public.submission, public.enquiry,
                public.campaign, public.placement, public.payment, public.admin_event, public.click, public.outbox, public.staff to authenticated;
grant insert, update on public.campaign, public.placement to authenticated;
grant update (status) on public.report, public.submission, public.enquiry to authenticated;
grant usage on all sequences in schema public to authenticated;
-- service role (server-side only) has everything
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- ---------------------------------------------------------------- RLS
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

create policy taxonomy_read on public.discipline for select using (true);
create policy taxonomy_read on public.opp_type for select using (true);
create policy taxonomy_read on public.study_level for select using (true);
create policy taxonomy_read on public.ng_state for select using (true);

create policy staff_rw on public.organisation for all using (app.is_staff()) with check (app.is_staff());
create policy staff_rw on public.programme for all using (app.is_staff()) with check (app.is_staff());
create policy staff_rw on public.cycle for all using (app.is_staff()) with check (app.is_staff());
create policy staff_rw on public.cycle_evidence for all using (app.is_staff()) with check (app.is_staff());
create policy staff_rw on public.eligibility_spec for all using (app.is_staff()) with check (app.is_staff());
create policy staff_read on public.publication_version for select using (app.is_staff());
create policy staff_read on public.edge_blocklist for select using (app.is_staff());
create policy staff_rw on public.report for all using (app.is_staff()) with check (app.is_staff());
create policy staff_rw on public.submission for all using (app.is_staff()) with check (app.is_staff());
create policy staff_rw on public.enquiry for all using (app.is_staff()) with check (app.is_staff());
create policy admin_rw on public.campaign for all using (app.is_admin()) with check (app.is_admin());
create policy admin_rw on public.placement for all using (app.is_admin()) with check (app.is_admin());
create policy admin_read on public.payment for select using (app.is_admin());
create policy staff_read on public.admin_event for select using (app.is_staff());
create policy staff_read on public.click for select using (app.is_staff());
create policy staff_read on public.outbox for select using (app.is_staff());
create policy staff_self_or_admin on public.staff for select using (user_id = auth.uid() or app.is_admin());

create policy self_read on public.member for select using (id = auth.uid());
create policy self_rw on public.profile for all using (member_id = auth.uid()) with check (member_id = auth.uid());
create policy self_read on public.save for select using (member_id = auth.uid());
create policy self_insert on public.save for insert with check (member_id = auth.uid() and app.cycle_is_public(cycle_id));
create policy self_update on public.save for update using (member_id = auth.uid()) with check (member_id = auth.uid());
create policy self_delete on public.save for delete using (member_id = auth.uid());
create policy self_read on public.calendar_token for select using (member_id = auth.uid());
-- consent, subscriber, suppression, quota_counter, event: no policies => only service_role (bypassrls) can touch them.
