-- A WAT calendar date is not an instant. Keep deadline_at null for both new
-- modes so reminders and timed calendar events cannot infer a cutoff.
alter table public.cycle
  add column deadline_on date,
  add column open_when_checked boolean not null default false,
  drop constraint cycle_check,
  add constraint cycle_check check (rolling or deadline_at is not null or deadline_on is not null
    or open_when_checked or status in ('draft','in_review','quarantined')),
  add constraint cycle_precision check (
    (deadline_on is null or (isfinite(deadline_on) and deadline_tz='Africa/Lagos' and deadline_at is null and not rolling))
    and (not open_when_checked or (deadline_at is null and deadline_on is null and not rolling)));
grant insert (deadline_on, open_when_checked), update (deadline_on, open_when_checked) on public.cycle to authenticated;

create or replace function app.cycle_snapshot(p_cycle uuid) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'cycle_id', c.id, 'programme_slug', p.slug, 'programme_name', p.name, 'type', p.type, 'disciplines', p.disciplines,
    'summary', p.summary, 'recurring', p.recurring, 'origin_country', p.origin_country, 'org_name', o.name,
    'label', c.label, 'opens_at', c.opens_at, 'opens_confirmed', c.opens_confirmed,
    'deadline_on', c.deadline_on, 'open_when_checked', c.open_when_checked,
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
  if not c.rolling and c.deadline_at is null and c.deadline_on is null and not c.open_when_checked then
    raise exception 'GB024 a deadline, rolling admission or verified open registration is required';
  end if;
  if c.deadline_on is not null and not exists (
      select from public.cycle_evidence e where e.cycle_id=p_cycle and e.field='deadline' and btrim(e.quote)<>'') then
    raise exception 'GB024 include a source quote for the closing date';
  end if;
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
  -- An undated registration needs a new official quote for every admin review.
  if c.open_when_checked then
    if not v_admin then raise exception 'GB020 admin review required for undated registration' using errcode='42501'; end if;
    if not exists (
      select from public.cycle_evidence e join public.programme p on p.id=c.programme_id
        join public.organisation o on o.id=p.org_id
      where e.cycle_id=p_cycle and e.field='open_status' and length(btrim(e.quote))>=5
        and o.verified_at is not null and app.host_allowed(e.url, v_org_domain, v_subs)
        and app.host_allowed(c.official_url, v_org_domain, v_subs)
        and e.retrieved_at between now()-interval '24 hours' and now()
        and (c.last_checked_at is null or e.retrieved_at > c.last_checked_at)
    ) then raise exception 'GB024 recheck registration and record fresh open_status evidence from the verified organiser'; end if;
  end if;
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
                           or prev ->> 'deadline_on' is distinct from snap ->> 'deadline_on'
                           or prev -> 'apply_url' is distinct from snap -> 'apply_url'
                           or prev -> 'official_url' is distinct from snap -> 'official_url') then
    notified := app.notify_savers(p_cycle, 'corrected', v_id::text);
  end if;
  perform app.enqueue_build('publish ' || p_cycle);
  return jsonb_build_object('version_id', v_id, 'notified', notified);
end $$;

create or replace function public.expire_cycles(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare stale int := 0; closed int := 0; archived int := 0; r record;
begin
  -- Lock before re-reading the approved version, so a concurrent recheck wins.
  for r in select c.id from public.cycle c join public.v_public_cycle v on c.id=v.cycle_id
           where c.status='published' and (v.doc->>'open_when_checked')::boolean
             and (v.doc->>'last_checked_at')::timestamptz <= p_now - interval '168 hours'
           for update of c loop
    if exists (select from public.v_public_cycle v where v.cycle_id=r.id and v.status='published'
        and (v.doc->>'open_when_checked')::boolean and (v.doc->>'last_checked_at')::timestamptz <= p_now - interval '168 hours') then
      -- Registration might still be open. Hide pending admin review instead of claiming closure.
      perform app.set_status(r.id, 'quarantined'); stale := stale + 1;
    end if;
  end loop;
  for r in select v.cycle_id from public.v_public_cycle v where v.status = 'published'
       and (v.deadline_at < p_now or (v.doc->>'deadline_on')::date < (p_now at time zone 'Africa/Lagos')::date) loop
    perform app.set_status(r.cycle_id, 'closed'); closed := closed + 1;
  end loop;
  for r in select c.id from public.cycle c
            where c.status in ('closed','withdrawn')
              and coalesce((select coalesce((pv.snapshot ->> 'deadline_at')::timestamptz,
                              ((pv.snapshot ->> 'deadline_on')::date + 1)::timestamp at time zone 'Africa/Lagos')
                            from public.publication_version pv
                             where pv.cycle_id = c.id order by pv.id desc limit 1), c.deadline_at, c.updated_at) < p_now - interval '30 days' loop
    perform app.set_status(r.id, 'archived'); archived := archived + 1;
  end loop;
  if closed + stale > 0 then perform app.enqueue_build('expiry'); end if;
  return jsonb_build_object('stale_registrations', stale, 'closed', closed, 'archived', archived);
end $$;
notify pgrst, 'reload schema';
