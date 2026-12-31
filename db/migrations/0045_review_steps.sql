-- Preparation cannot release content. Only the owner's final confirmation
-- can attach this exact guide to one immutable publication and its hash.
create table app.review_steps (
  review_id uuid primary key references app.cycle_review(id) on delete cascade,
  revision text not null,
  application_guide jsonb not null,
  attaching boolean not null default false
);
alter table app.review_steps enable row level security;
revoke all on app.review_steps from public,anon,authenticated,service_role;

create function app.valid_review_steps(g jsonb,u text) returns boolean
language plpgsql immutable set search_path=pg_catalog,pg_temp as $$
declare part jsonb; k text; visible text; seen text[]:='{}'; total int:=0;
begin
  if jsonb_typeof(g) is distinct from 'object' or not app.valid_https_url(u) then return false; end if;
  if g-array['summary','watchOut','route','steps']<>'{}'::jsonb
    or jsonb_typeof(g->'steps') is distinct from 'array' then return false; end if;
  if jsonb_array_length(g->'steps') not between 2 and 8 then return false; end if;
  for part in select g union all select value from jsonb_array_elements(g->'steps') loop
    if jsonb_typeof(part) is distinct from 'object' then return false; end if;
    if part<>g then
      if part-array['text','url','source']<>'{}'::jsonb or part->>'url' is distinct from u
        or lower(part->>'text')=any(seen) then return false; end if;
      seen:=array_append(seen,lower(part->>'text'));
    end if;
    foreach k in array (case when part=g then array['summary','watchOut','route'] else array['text','source'] end) loop
      visible:=part->>k;
      if jsonb_typeof(part->k) is distinct from 'string' or length(visible) not between 1 and 500
        or visible ~ '(^[[:space:]]|[[:space:]]$|[[:cntrl:]]|[[:space:]]{2})'
        or visible ~* '(https?://|www[.]|[<>]|[[:alnum:]_.+-]+@[[:alnum:].-]+[.][a-z]+)'
        or visible ~ U&'[\00A0\1680\2000-\200F\2028-\202F\205F\2066-\2069\3000\FEFF]' then return false; end if;
      total:=total+length(visible);
    end loop;
  end loop;
  return total<=1600;
end $$;

create function app.prepare_review_steps(p_id uuid,p_guide jsonb) returns boolean
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare r app.cycle_review; u text;
begin
  select c.official_url into u from public.cycle c join app.cycle_review x on x.cycle_id=c.id
    where x.id=p_id for update of c;
  if not found or not app.valid_review_steps(p_guide,u) then return false; end if;
  select * into r from app.cycle_review where id=p_id for update;
  if not found or r.status not in ('pending','approved') or r.expires_at<=clock_timestamp()
     or app.cycle_review_card(p_id) is null then return false; end if;
  -- Check the reference against exactly the same ordered public fields that
  -- the renderer will see. No URL supplied as a label becomes a destination.
  if exists(
    with refs as (
      select e->>'url' as url, e->>'quote_hash' as digest,
        'Reference #'||n||' · '||replace(e->>'field','_',' ') as label
      from jsonb_array_elements(app.public_references(app.cycle_snapshot(r.cycle_id))->'evidence')
        with ordinality src(e,n)
    )
    select from jsonb_array_elements(p_guide->'steps') part
    where part->>'source' like 'Reference #%' and not exists(
      select from refs where label=part->>'source' and app.valid_https_url(url) and digest ~ '^[a-f0-9]{64}$'
    )
  ) then return false; end if;
  -- Do not let the public summary or a citation label reproduce a private
  -- evidence sentence. Short incidental labels are checked editorially.
  if exists(select from public.cycle_evidence e where e.cycle_id=r.cycle_id
      and length(btrim(e.quote))>=24 and strpos(lower(p_guide::text),lower(btrim(e.quote)))>0)
    then return false; end if;
  insert into app.review_steps(review_id,revision,application_guide) values(r.id,r.revision,p_guide)
    on conflict do nothing;
  return exists(select from app.review_steps where review_id=p_id and revision=r.revision and application_guide=p_guide);
end $$;

alter function app.cycle_review_card(uuid) rename to cycle_review_facts;
create function app.cycle_review_card(p_id uuid) returns jsonb
language sql stable set search_path=pg_catalog,pg_temp as $$
  select app.cycle_review_facts(p_id)||coalesce((
    select jsonb_build_object('application_guide',s.application_guide)
    from app.review_steps s join app.cycle_review r on s.review_id=r.id and s.revision=r.revision
    where r.id=p_id
  ),'{}'::jsonb)
$$;

create function public.review_application_steps(p_id uuid,p_chat_hash text,p_nonce_hash text)
returns jsonb language sql security definer set search_path=pg_catalog,pg_temp as $$
  select app.cycle_review_card(r.id) from app.cycle_review r
    join app.review_steps s on s.review_id=r.id and s.revision=r.revision
    where r.id=p_id and r.admin_id=app.feedback_actor(p_chat_hash)
      and r.nonce_hash=p_nonce_hash and r.status='approved'
$$;

-- The gate in capture_publication_subject checks this same snapshot a second
-- time. Do not overlay mutable private rows in v_public_cycle or trust a GUC.
alter function app.cycle_snapshot(uuid) rename to cycle_snapshot_without_review;
create function app.cycle_snapshot(p_cycle uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select app.cycle_snapshot_without_review(p_cycle)||coalesce((
    select jsonb_build_object('application_guide',s.application_guide)
      from app.review_steps s join app.cycle_review r on s.review_id=r.id and s.revision=r.revision
      where r.cycle_id=p_cycle and r.status='approved' and s.attaching
  ),'{}'::jsonb)
$$;

alter function public.decide_cycle_review(text,uuid,text,text) set schema app;
revoke all on function app.decide_cycle_review(text,uuid,text,text) from public,anon,authenticated,service_role;
create function public.decide_cycle_review(p_chat_hash text,p_id uuid,p_action text,p_nonce_hash text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare outcome jsonb; attach boolean:=false; state text; actor uuid;
begin
  if p_action in ('verify','verify_steps') then
    actor:=app.feedback_actor(p_chat_hash);
    -- Preparation and verification take the same cycle lock; a guide cannot
    -- appear between checking an older button and committing that decision.
    select r.status into state from public.cycle c join app.cycle_review r on r.cycle_id=c.id
      where r.id=p_id and r.admin_id=actor and r.nonce_hash=p_nonce_hash for update of c,r;
    if not found then return '{"status":"forbidden"}'; end if;
    if state='approved' then
      select exists(select from app.review_steps where review_id=p_id) into attach;
      if not attach or p_action<>'verify_steps' then
        -- Recheck the locked, already-approved card without publishing. This
        -- preserves the original stale, expired and safety-hold outcomes.
        outcome:=app.decide_cycle_review(p_chat_hash,p_id,'approve',p_nonce_hash);
        if outcome->>'status'<>'approved' then return outcome; end if;
        if attach then return '{"status":"blocked","reason":"Review the application steps before confirming."}'; end if;
        return '{"status":"blocked","reason":"Application steps are missing. Prepare them before publishing."}';
      end if;
      update app.review_steps set attaching=true where review_id=p_id;
    end if;
  end if;
  outcome:=app.decide_cycle_review(p_chat_hash,p_id,
    case when p_action='verify_steps' then 'verify' else p_action end,p_nonce_hash);
  if attach then
    update app.review_steps set attaching=false where review_id=p_id;
    if outcome->>'status'='published' and not exists (
      select from public.publication_version v join app.cycle_review r on r.version_id=v.id
        join app.review_steps s on s.review_id=r.id and s.revision=r.revision
        where r.id=p_id and v.snapshot->'application_guide'=s.application_guide
    ) then raise exception 'GB080 Review instructions changed before publication.'; end if;
  end if;
  return outcome;
end $$;

revoke all on function app.valid_review_steps(jsonb,text),app.prepare_review_steps(uuid,jsonb),
  app.cycle_review_facts(uuid),app.cycle_review_card(uuid),app.cycle_snapshot_without_review(uuid),
  app.cycle_snapshot(uuid),public.review_application_steps(uuid,text,text),public.decide_cycle_review(text,uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.review_application_steps(uuid,text,text),public.decide_cycle_review(text,uuid,text,text)
  to service_role;
notify pgrst,'reload schema';
