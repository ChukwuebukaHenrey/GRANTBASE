-- A first tap must never change the catalogue. A second tap may publish
-- exactly the draft and official evidence the paired admin just reviewed.
create table app.cycle_review (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references public.cycle(id) on delete cascade,
  admin_id uuid not null references public.staff(user_id) on delete cascade,
  revision text not null,
  verify_org boolean not null,
  prompt text,
  nonce_hash text check(nonce_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending' check(status in ('pending','approved','published','rejected','stale')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '7 days',
  approved_at timestamptz,
  decided_at timestamptz,
  version_id bigint references public.publication_version(id),
  receipt jsonb,
  check((status in ('published','rejected'))=(receipt is not null)),
  check((status='published')=(version_id is not null)),
  check((status in ('pending','approved'))=(decided_at is null))
);
create unique index cycle_one_open_review on app.cycle_review(cycle_id) where status in ('pending','approved');
create index cycle_review_history on app.cycle_review(cycle_id,created_at desc);
alter table app.cycle_review enable row level security;
revoke all on app.cycle_review from public,anon,authenticated,service_role;

-- As in load_editor_draft, include edits that leave cycle.updated_at alone.
-- Only the same owner verifying the same organisation on a sibling card is
-- interchangeable with an outstanding request to verify that organisation.
create function app.cycle_review_revision(p_cycle uuid, p_verify_org boolean) returns text
language sql stable set search_path=pg_catalog,pg_temp set timezone='UTC' as $$
  select app.sha256_hex(jsonb_build_array(c,p,
    case when p_verify_org and (o.verified_at is null or o.verified_by=a.admin_id)
      then to_jsonb(o)-'verified_at'-'verified_by' else to_jsonb(o) end,
    a.chat_hash,a.admin_id,es,b,s.permission_status,s.permission_checked_at,s.active,
    (select max(id) from public.publication_version where cycle_id=c.id),
    (select jsonb_agg(e order by e.id) from public.cycle_evidence e where e.cycle_id=c.id)
  )::text)
  from public.cycle c join public.programme p on p.id=c.programme_id
  join public.organisation o on o.id=p.org_id cross join app.scholarship_admin a
  left join public.eligibility_spec es on es.cycle_id=c.id
  left join public.edge_blocklist b on b.cycle_id=c.id
  left join public.source s on s.id=c.source_id
  where c.id=p_cycle
$$;

create function app.cycle_review_card(p_id uuid) returns jsonb
language sql stable set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('id',r.id,'cycle_id',c.id,'slug',p.slug,'title',p.name,
    'official_url',c.official_url,'apply_url',c.apply_url,'summary',p.summary,
    'organisation',o.name,'org_domain',o.official_domain,'verify_org',r.verify_org,
    'fee_required',c.fee_required,'fee_note',c.fee_note,'prompt',r.prompt,
    'open_when_checked',c.open_when_checked,'proof',ev.quote,'proof_url',ev.url,
    'guide_url',links.guide_url,'extra_url',links.extra_url,'unsafe_evidence',links.unsafe,
    'held',exists(select from public.edge_blocklist where cycle_id=c.id),
    'deadline',case
      when c.deadline_at is not null then to_char(c.deadline_at at time zone 'Africa/Lagos','DD Mon YYYY, HH24:MI "WAT"')
      when c.deadline_on is not null then to_char(c.deadline_on,'DD Mon YYYY')||' WAT (time unknown)'
      when c.rolling then 'Rolling'
      else 'Deadline unknown' end)
  from app.cycle_review r join public.cycle c on c.id=r.cycle_id
  join public.programme p on p.id=c.programme_id join public.organisation o on o.id=p.org_id
  left join lateral (
    select e.url,e.quote from public.cycle_evidence e
    where e.cycle_id=c.id and e.field=case when c.open_when_checked then 'open_status' else 'deadline' end
      and length(btrim(e.quote))>=5 and app.valid_https_url(e.url)
      and app.host_allowed(e.url,o.official_domain,o.allowed_subdomains)
    order by e.retrieved_at desc,e.id desc limit 1
  ) ev on true
  -- The owner may attest one new first-party child link, shown in full.
  -- Preserve prior approvals for exact evidence URLs only (no host grants).
  cross join lateral (
    with links as (
      select distinct e.url,app.url_host(e.url) as host,
        exists(select from public.publication_version v where v.cycle_id=c.id
          and app.url_exact(e.url)=any(v.evidence_approved)) as approved
      from public.cycle_evidence e where e.cycle_id=c.id
        and not app.host_allowed(e.url,o.official_domain,o.allowed_subdomains)
        and e.url is distinct from c.apply_url
    ), filtered as (
      select url,approved, app.valid_https_url(url) and not app.is_shared_host(host)
        and not app.is_public_suffix(base) and right(host,length(base)+1)='.'||base as child
      from links cross join lateral (select regexp_replace(o.official_domain,'^www[.]','') as base) d
    )
    select min(url) filter(where approved and url ~ '^https://github[.]com/(skills|microsoft)/[-a-zA-Z0-9_.]+/blob/main/README[.]md$') as guide_url,
      case when count(*) filter(where not approved)=1 then min(url) filter(where not approved and child) end as extra_url,
      count(*) filter(where not approved)>1 or count(*) filter(where not approved and child is not true)>0 as unsafe
    from filtered
  ) links
  where r.id=p_id and r.status in ('pending','approved') and r.expires_at>now()
    and r.revision=app.cycle_review_revision(c.id,r.verify_org)
$$;

create function app.prepare_cycle_review(p_cycle uuid) returns jsonb
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare actor uuid; needs_org boolean; rev text; review app.cycle_review;
begin
  select a.admin_id into actor from app.scholarship_admin a join public.staff s on s.user_id=a.admin_id
    where s.role='admin' for share of a,s;
  if not found then return null; end if;
  select o.verified_at is null into needs_org from public.cycle c
    join public.programme p on p.id=c.programme_id join public.organisation o on o.id=p.org_id
    where c.id=p_cycle and (c.status in ('draft','quarantined')
      or (c.status='published' and exists(select from public.edge_blocklist where cycle_id=c.id)))
      and app.valid_https_url(c.official_url) and app.host_allowed(c.official_url,o.official_domain,o.allowed_subdomains)
      and not app.is_secondary_url(c.official_url)
      and (c.apply_url is null or (app.valid_https_url(c.apply_url) and (
        app.host_allowed(c.apply_url,o.official_domain,o.allowed_subdomains)
        or exists(select from public.publication_version v where v.cycle_id=c.id and v.offdomain_url=app.url_exact(c.apply_url)))))
    for update of c;
  if not found then return null; end if;
  rev:=app.cycle_review_revision(p_cycle,needs_org);
  select * into review from app.cycle_review where cycle_id=p_cycle and status in ('pending','approved') for update;
  if found then
    if review.expires_at>now() and review.revision=app.cycle_review_revision(p_cycle,review.verify_org)
      then return app.cycle_review_card(review.id); end if;
    update app.cycle_review set status='stale',decided_at=now(),nonce_hash=null where id=review.id;
  end if;
  if exists(select from app.cycle_review where cycle_id=p_cycle and status='rejected'
       and revision=app.cycle_review_revision(p_cycle,verify_org))
    then return null; end if;
  insert into app.cycle_review(cycle_id,admin_id,revision,verify_org) values(p_cycle,actor,rev,needs_org)
    returning * into review;
  return app.cycle_review_card(review.id);
end $$;

create function public.decide_cycle_review(p_chat_hash text,p_id uuid,p_action text,p_nonce_hash text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  actor uuid; r app.cycle_review; c public.cycle; org uuid; card jsonb; reason text;
  released jsonb; result jsonb; stale constant jsonb:='{"status":"stale"}'; denied constant jsonb:='{"status":"forbidden"}';
begin
  select a.admin_id into actor from app.scholarship_admin a join public.staff s on s.user_id=a.admin_id
    where a.chat_hash=p_chat_hash and s.role='admin' for share of a,s;
  if not found or p_action is null or p_action not in ('approve','reject','verify') or p_nonce_hash is null
    then return denied; end if;
  -- Lock in the editor's order. The FK parent lock closes the gap for new
  -- evidence or blocks. Re-read the binding and revision after any wait.
  select x.* into c from public.cycle x join app.cycle_review z on z.cycle_id=x.id
    where z.id=p_id and z.admin_id=actor and z.nonce_hash=p_nonce_hash for update of x;
  if not found then return denied; end if;
  select * into r from app.cycle_review where id=p_id for update;
  if not found or r.admin_id<>actor or r.nonce_hash is distinct from p_nonce_hash then return denied; end if;
  -- Telegram can retry after we committed but before it received the edit.
  -- Never repeat the mutation or advertise a retracted version as current.
  if r.status in ('published','rejected') then
    if r.expires_at>clock_timestamp() and (
      (r.status='rejected' and p_action='reject') or
      (r.status='published' and p_action='verify' and exists(
        select from public.v_public_cycle where cycle_id=c.id and version_id=r.version_id))
    ) then return r.receipt; end if;
    return stale;
  end if;
  if r.status='stale' then return stale; end if;
  select org_id into org from public.programme where id=c.programme_id for share;
  perform 1 from public.organisation where id=org for update;
  perform 1 from public.eligibility_spec where cycle_id=c.id for share;
  perform 1 from public.cycle_evidence where cycle_id=c.id order by id for update;
  perform 1 from public.edge_blocklist where cycle_id=c.id for share;
  perform 1 from public.source where id=c.source_id for share;
  card:=app.cycle_review_card(r.id);
  if card is null or r.expires_at<=clock_timestamp() then
    update app.cycle_review set status='stale',decided_at=now(),nonce_hash=null where id=r.id;
    return stale;
  end if;
  result:=jsonb_build_object('title',card->>'title','official_url',c.official_url,'slug',card->>'slug','cycle_id',c.id);
  if p_action='reject' then
    result:=result||jsonb_build_object('status','rejected');
    update app.cycle_review set status='rejected',decided_at=now(),receipt=result where id=r.id;
    return result;
  end if;
  if p_action='verify' and r.status<>'approved' then
    return jsonb_build_object('status','blocked','reason','Tap Approve first.'); end if;

  reason:=case
    when (card->>'held')::boolean then 'A safety hold is active. Resolve it with fresh official evidence in the editor.'
    when c.deadline_at<=clock_timestamp() or c.deadline_on<(clock_timestamp() at time zone 'Africa/Lagos')::date
      then 'The deadline has passed. Check the new cycle.'
    when c.opens_confirmed and c.opens_at>statement_timestamp() then 'Applications have not opened yet.'
    when not c.rolling and not c.open_when_checked and c.deadline_at is null and c.deadline_on is null
      then 'Add a verified deadline or registration status in the editor.'
    when c.fee_required and nullif(btrim(c.fee_note),'') is null then 'Add the official fee details in the editor.'
    when cardinality(c.eligible_nationalities)>0 and not ('NG'=any(c.eligible_nationalities))
      then 'Nigerian citizenship is outside the saved eligibility rules.'
    when cardinality(c.eligible_residence)>0 and not ('NG'=any(c.eligible_residence))
      then 'Nigerian residents are outside the saved eligibility rules.'
    when exists(select from public.eligibility_spec where cycle_id=c.id and (source_conflict or not verified))
      then 'Resolve the eligibility rule with an independent reviewer.'
    when exists(select from public.source where id=c.source_id and permission_status='forbidden')
      then 'The registered source does not permit this use.'
    when app.is_secondary_url(c.official_url) or app.is_secondary_url(c.apply_url)
      or (card->>'unsafe_evidence')::boolean or exists(
        select from public.cycle_evidence where cycle_id=c.id and
          (not app.valid_https_url(url) or app.is_secondary_url(url)))
      then 'Check the official links and evidence in the editor.'
    when (c.open_when_checked or c.deadline_at is not null or c.deadline_on is not null) and card->>'proof' is null
      then 'Add current official evidence for the opening or deadline in the editor.'
    when not exists(select from public.cycle_evidence where cycle_id=c.id and btrim(quote)<>'')
      then 'Add official evidence in the editor.'
  end;
  if reason is not null then return jsonb_build_object('status','blocked','reason',reason); end if;
  if p_action='approve' then
    if r.status='pending' then
      update app.cycle_review set status='approved',approved_at=now(),expires_at=least(expires_at,now()+interval '24 hours')
        where id=r.id;
    end if;
    return jsonb_build_object('status','approved','card',card);
  end if;

  perform pg_advisory_xact_lock(hashtextextended(app.link_key(c.official_url),30));
  if exists(select from public.v_public_cycle v where v.cycle_id<>c.id
     and app.link_key(v.doc->>'official_url')=app.link_key(c.official_url)) then
    return jsonb_build_object('status','blocked','reason','This official page already has a live listing.'); end if;

  begin
    if r.verify_org then
      update public.organisation set verified_at=now(),verified_by=actor where id=org and verified_at is null;
    end if;
    -- Match publish_editor_draft's explicit recheck, but refresh only the
    -- single line and source URL actually presented for human confirmation.
    if c.open_when_checked then
      update public.cycle_evidence set retrieved_at=now() where id=(
        select id from public.cycle_evidence where cycle_id=c.id and field='open_status'
          and url=card->>'proof_url' and quote=card->>'proof' order by retrieved_at desc,id desc limit 1);
    end if;
    released:=app.publish_approved_cycle(c.id,actor);
    if not exists(select from public.v_public_cycle where cycle_id=c.id and version_id=(released->>'version_id')::bigint)
      then raise exception 'GB090 This cycle remains hidden.'; end if;
    result:=result||jsonb_build_object('status','published','version_id',released->'version_id');
    update app.cycle_review set status='published',decided_at=now(),version_id=(released->>'version_id')::bigint,
      receipt=result where id=r.id;
  exception when raise_exception or check_violation then
    if sqlerrm !~ '^GB[0-9]{3} ' then raise; end if;
    return jsonb_build_object('status','blocked','reason',left(sqlerrm,200));
  end;
  return result;
end $$;

revoke all on function app.cycle_review_revision(uuid,boolean),app.cycle_review_card(uuid),app.prepare_cycle_review(uuid),
  public.decide_cycle_review(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.decide_cycle_review(text,uuid,text,text) to service_role;
notify pgrst,'reload schema';
