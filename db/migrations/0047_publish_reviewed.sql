-- Use the same locked review and publication gates for Telegram and the editor.
create or replace function app.prepare_cycle_review(p_cycle uuid) returns jsonb
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare actor uuid; needs_org boolean; rev text; review app.cycle_review;
begin
  select a.admin_id into actor from app.scholarship_admin a join public.staff s on s.user_id=a.admin_id
    where s.role='admin' for share of a,s;
  if not found then return null; end if;
  select o.verified_at is null into needs_org from public.cycle c
    join public.programme p on p.id=c.programme_id join public.organisation o on o.id=p.org_id
    where c.id=p_cycle and (c.status in ('draft','in_review','quarantined')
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
    if review.expires_at>clock_timestamp() and review.revision=app.cycle_review_revision(p_cycle,review.verify_org)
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

create function app.decide_bound_cycle_review(
  p_actor uuid,p_id uuid,p_action text,p_nonce_hash text,p_cycle_id uuid,p_editor_revision text
)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  r app.cycle_review; c public.cycle; org uuid; card jsonb; reason text; guide jsonb;
  released jsonb; result jsonb;
  web boolean:=p_cycle_id is not null;
  stale constant jsonb:='{"status":"stale","reason":"Expired or changed. Request a fresh review."}';
  denied constant jsonb:='{"status":"forbidden","reason":"This review is unavailable."}';
begin
  -- The entry points verify the relevant binding and lock the paired admin
  -- before this helper. Lock the same cycle row as editor saves and feedback.
  if web then
    select * into c from public.cycle where id=p_cycle_id for update;
    if not found then return stale; end if;
    if c.status not in ('draft','in_review','quarantined') then return stale; end if;
    select * into r from app.cycle_review
      where cycle_id=c.id and admin_id=p_actor and status in ('pending','approved') for update;
    if not found or r.nonce_hash is null then
      return '{"status":"blocked","reason":"Request a prepared review and wait for its card before publishing."}';
    end if;
  else
    select x.* into c from public.cycle x join app.cycle_review z on z.cycle_id=x.id
      where z.id=p_id and z.admin_id=p_actor and z.nonce_hash=p_nonce_hash for update of x;
    if not found then return denied; end if;
    select * into r from app.cycle_review where id=p_id for update;
    if not found or r.admin_id<>p_actor or r.nonce_hash is distinct from p_nonce_hash then return denied; end if;
  end if;
  -- Telegram can retry after we committed but before it received the edit.
  -- Never repeat the mutation or advertise a retracted version as current.
  if r.status in ('published','rejected') then
    if r.expires_at>clock_timestamp() and (
      (r.status='rejected' and p_action='reject') or
      (r.status='published' and p_action in ('verify','verify_steps','publish_now') and exists(
        select from public.v_public_cycle where cycle_id=c.id and version_id=r.version_id))
    ) then return r.receipt; end if;
    return stale;
  end if;
  if r.status='stale' then return stale; end if;
  select org_id into org from public.programme where id=c.programme_id for update;
  perform 1 from public.organisation where id=org for update;
  perform 1 from public.eligibility_spec where cycle_id=c.id for share;
  perform 1 from public.cycle_evidence where cycle_id=c.id order by id for update;
  perform 1 from public.edge_blocklist where cycle_id=c.id for share;
  perform 1 from public.source where id=c.source_id for share;
  if web and (public.load_editor_draft(c.id)->>'revision') is distinct from p_editor_revision then
    return '{"status":"stale","reason":"This draft changed. Reload it before continuing."}';
  end if;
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
  if p_action in ('verify','verify_steps') and r.status<>'approved' then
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

  guide:=card->'application_guide';
  if guide is null then
    return '{"status":"blocked","reason":"Application steps are missing. Prepare them before publishing."}';
  end if;
  if p_action='verify' then
    return '{"status":"blocked","reason":"Review the application steps before confirming."}';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(app.link_key(c.official_url),30));
  if exists(select from public.v_public_cycle v where v.cycle_id<>c.id
     and app.link_key(v.doc->>'official_url')=app.link_key(c.official_url)) then
    return jsonb_build_object('status','blocked','reason','This official page already has a live listing.'); end if;

  -- A competing publication can hold the advisory lock across either cutoff.
  if r.expires_at<=clock_timestamp() then
    update app.cycle_review set status='stale',decided_at=now(),nonce_hash=null where id=r.id;
    return stale;
  end if;
  if c.deadline_at<=clock_timestamp() or c.deadline_on<(clock_timestamp() at time zone 'Africa/Lagos')::date then
    return '{"status":"blocked","reason":"The deadline has passed. Check the new cycle."}';
  end if;

  begin
    -- Keep both the snapshot attachment and final feedback trigger on their
    -- approved transition, and roll back the transition with any blocked publish.
    if r.status='pending' then
      update app.cycle_review set status='approved',approved_at=now(),expires_at=least(expires_at,now()+interval '24 hours')
        where id=r.id;
    end if;
    update app.review_steps set attaching=true where review_id=r.id and revision=r.revision;
    if not found then raise exception 'GB080 Review instructions changed before publication.'; end if;
    if r.verify_org then
      update public.organisation set verified_at=now(),verified_by=p_actor where id=org and verified_at is null;
    end if;
    -- Match publish_editor_draft's explicit recheck, but refresh only the
    -- single line and source URL actually presented for human confirmation.
    if c.open_when_checked then
      update public.cycle_evidence set retrieved_at=now() where id=(
        select id from public.cycle_evidence where cycle_id=c.id and field='open_status'
          and url=card->>'proof_url' and quote=card->>'proof' order by retrieved_at desc,id desc limit 1);
    end if;
    released:=app.publish_approved_cycle(c.id,p_actor);
    -- Publication can also wait on the normal build queue lock.
    if r.expires_at<=clock_timestamp() then raise sqlstate 'P4747'; end if;
    if c.deadline_at<=clock_timestamp() or c.deadline_on<(clock_timestamp() at time zone 'Africa/Lagos')::date then
      raise exception 'GB090 The deadline has passed. Check the new cycle.';
    end if;
    if not exists(select from public.v_public_cycle where cycle_id=c.id and version_id=(released->>'version_id')::bigint)
      then raise exception 'GB090 This cycle remains hidden.'; end if;
    if not exists(select from public.publication_version
      where id=(released->>'version_id')::bigint and cycle_id=c.id and snapshot->'application_guide'=guide)
      then raise exception 'GB080 Review instructions changed before publication.'; end if;
    update app.review_steps set attaching=false where review_id=r.id and revision=r.revision;
    result:=result||jsonb_build_object('status','published','version_id',released->'version_id');
    update app.cycle_review set status='published',decided_at=now(),version_id=(released->>'version_id')::bigint,
      receipt=result where id=r.id;
  exception when sqlstate 'P4747' then
    update app.cycle_review set status='stale',decided_at=now(),nonce_hash=null where id=r.id;
    return stale;
  when raise_exception or check_violation then
    if sqlerrm !~ '^GB[0-9]{3} ' then raise; end if;
    return jsonb_build_object('status','blocked','reason',left(sqlerrm,200));
  end;
  return result;
end $$;

create or replace function public.decide_cycle_review(p_chat_hash text,p_id uuid,p_action text,p_nonce_hash text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid;
begin
  if p_action is null or p_action not in ('approve','reject','verify','verify_steps','publish_now') or p_nonce_hash is null
    then return '{"status":"forbidden","reason":"This review is unavailable."}'; end if;
  actor:=app.feedback_actor(p_chat_hash);
  if actor is null then return '{"status":"forbidden","reason":"This review is unavailable."}'; end if;
  return app.decide_bound_cycle_review(actor,p_id,p_action,p_nonce_hash,null,null);
end $$;

-- Keep the revoked legacy signature for the existing RPC-boundary regression.
create or replace function app.decide_cycle_review(p_chat_hash text,p_id uuid,p_action text,p_nonce_hash text)
returns jsonb language sql set search_path=pg_catalog,pg_temp as $$
  select public.decide_cycle_review(p_chat_hash,p_id,p_action,p_nonce_hash)
$$;

create function public.publish_reviewed_listing(p_cycle_id uuid,p_revision text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid;
begin
  select a.admin_id into actor from app.scholarship_admin a
    join public.staff s on s.user_id=a.admin_id
    where a.admin_id=auth.uid() and s.role='admin' for share of a,s;
  if not found then return '{"status":"forbidden","reason":"This review is unavailable."}'; end if;
  if p_cycle_id is null or p_revision is null or p_revision !~ '^[0-9a-f]{64}$'
    then return '{"status":"stale","reason":"Reload the saved draft before continuing."}'; end if;
  return app.decide_bound_cycle_review(actor,null,'publish_now',null,p_cycle_id,p_revision);
end $$;

revoke all on function app.decide_bound_cycle_review(uuid,uuid,text,text,uuid,text),
  public.publish_reviewed_listing(uuid,text), public.decide_cycle_review(text,uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.publish_reviewed_listing(uuid,text) to authenticated;
grant execute on function public.decide_cycle_review(text,uuid,text,text) to service_role;
notify pgrst,'reload schema';
