-- Extend the same immutable review gate to optional cited preparation groups.
create or replace function app.valid_review_steps(g jsonb,u text) returns boolean
language plpgsql immutable set search_path=pg_catalog,pg_temp as $$
declare part jsonb; k text; visible text; seen text[]:='{}'; total int:=0;
begin
  if jsonb_typeof(g) is distinct from 'object' or not app.valid_https_url(u) then return false; end if;
  if g-array['summary','watchOut','route','steps','preparation','documents','beforeFunding']<>'{}'::jsonb
    or jsonb_typeof(g->'steps') is distinct from 'array' then return false; end if;
  if jsonb_array_length(g->'steps') not between 2 and 8 then return false; end if;
  foreach k in array array['preparation','documents','beforeFunding'] loop
    if g ? k and (jsonb_typeof(g->k) is distinct from 'array' or
      case when jsonb_typeof(g->k)='array' then jsonb_array_length(g->k) not between 1 and 4 else true end)
      then return false; end if;
  end loop;
  for part in select g union all select value from jsonb_array_elements(g->'steps')
    union all select value from jsonb_array_elements(coalesce(g->'preparation','[]'::jsonb))
    union all select value from jsonb_array_elements(coalesce(g->'documents','[]'::jsonb))
    union all select value from jsonb_array_elements(coalesce(g->'beforeFunding','[]'::jsonb)) loop
    if jsonb_typeof(part) is distinct from 'object' then return false; end if;
    if part<>g then
      if part-array['text','url','source']<>'{}'::jsonb or part->>'url' is distinct from u
        then return false; end if;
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
  foreach k in array array['steps','preparation','documents','beforeFunding'] loop
    seen:='{}';
    for part in select value from jsonb_array_elements(coalesce(g->k,'[]'::jsonb)) loop
      if lower(btrim(part->>'text'))=any(seen) then return false; end if;
      seen:=array_append(seen,lower(btrim(part->>'text')));
    end loop;
  end loop;
  return total<=1600;
end $$;

create or replace function app.prepare_review_steps(p_id uuid,p_guide jsonb) returns boolean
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
    select from (
      select value from jsonb_array_elements(p_guide->'steps')
      union all select value from jsonb_array_elements(coalesce(p_guide->'preparation','[]'::jsonb))
      union all select value from jsonb_array_elements(coalesce(p_guide->'documents','[]'::jsonb))
      union all select value from jsonb_array_elements(coalesce(p_guide->'beforeFunding','[]'::jsonb))
    ) as items(part)
    where part->>'source' like 'Reference #%' and not exists(
      select from refs where label=part->>'source' and app.valid_https_url(url) and digest ~ '^[a-f0-9]{64}$'
    )
  ) then return false; end if;
  -- Do not let the public summary or a citation label reproduce a private
  -- evidence sentence. Short incidental labels are checked editorially.
  if exists(select from public.cycle_evidence e
      cross join jsonb_path_query(p_guide,'strict $.** ? (@.type() == "string")') as v(item)
      where e.cycle_id=r.cycle_id and length(btrim(e.quote))>=24
        and strpos(lower(v.item #>> '{}'),lower(btrim(e.quote)))>0)
    then return false; end if;
  insert into app.review_steps(review_id,revision,application_guide) values(r.id,r.revision,p_guide)
    on conflict do nothing;
  return exists(select from app.review_steps where review_id=p_id and revision=r.revision and application_guide=p_guide);
end $$;

-- Supply only the referenced public destinations to the private review.
-- Keep the signed-off guide itself unchanged for publication.
create or replace function app.cycle_review_card(p_id uuid) returns jsonb
language sql stable set search_path=pg_catalog,pg_temp as $$
  select app.cycle_review_facts(p_id)||coalesce((
    select jsonb_build_object('application_guide',s.application_guide,'guide_sources',(
      select coalesce(jsonb_object_agg(label,e->>'url'),'{}'::jsonb)
      from jsonb_array_elements(app.public_references(app.cycle_snapshot(r.cycle_id))->'evidence')
        with ordinality src(e,n)
      cross join lateral (select 'Reference #'||n||' · '||replace(e->>'field','_',' ') as label) ref
      where exists (select from jsonb_path_query(s.application_guide,'lax $.*[*].source') as v(item)
        where v.item #>> '{}' = label)
    ))
    from app.review_steps s join app.cycle_review r on s.review_id=r.id and s.revision=r.revision
    where r.id=p_id
  ),'{}'::jsonb)
$$;

notify pgrst,'reload schema';
