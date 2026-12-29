-- An aggregator may identify a destination, never substantiate a claim.
-- Opt-in is exact, owner-only and invalidated by the 0029 source trigger.
do $$
declare existing text;
begin
  select pg_get_expr(conbin,conrelid) into strict existing from pg_constraint
    where conrelid='public.source'::regclass and conname='source_collection_supported';
  execute format('alter table public.source drop constraint source_collection_supported,
    add constraint source_collection_supported check ((%s) or
    (kind=''aggregator'' and not is_primary and collection_method=''scholarship_page''))',existing);
end $$;

create or replace function public.telegram_intake_sources()
returns table(id uuid,url text,organisation text,domain text,lead boolean,revision text)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select s.id,s.url,s.organisation,s.domain,false,s.revision from app.scholarship_sources s
  join app.scholarship_page p on p.source_id=s.id and p.requires_guide
  union all
  select s.id,s.url,s.name,app.url_host(s.url),true,app.sha256_hex(jsonb_build_array(s.id,s.url,p.approved_at)::text)
  from public.source s join app.scholarship_page p on p.source_id=s.id
  where s.kind='aggregator' and not s.is_primary and s.active and s.collection_method='scholarship_page'
    and s.permission_status='allowed' and s.permission_checked_at is not null
    and s.permission_basis in ('terms_of_service','written_permission','partner_agreement')
    and length(trim(s.permission_note))>0 and p.approved_at<=now()
    and app.valid_https_url(s.url) and s.url !~ '[#?]' and not app.is_shared_host(app.url_host(s.url))
$$;

create function app.enable_intake_lead(p_source uuid) returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  update public.source set collection_method='scholarship_page' where id=p_source and kind='aggregator' and not is_primary;
  if not found then raise exception 'An aggregator page is required'; end if;
  insert into app.scholarship_page(source_id) values(p_source)
    on conflict(source_id) do update set approved_at=now();
  if not exists(select from public.telegram_intake_sources() where id=p_source and lead) then
    raise exception 'Document the exact permission for this lead first' using errcode='42501';
  end if;
end $$;
revoke all on function app.enable_intake_lead(uuid) from public,anon,authenticated,service_role;

create or replace function app.intake_issue(p jsonb) returns text language plpgsql stable
set search_path=pg_catalog,pg_temp as $$
declare printed text[]; zone_minutes int; zone_name text; g jsonb:=p->'guide'; k text; step jsonb; refs jsonb:=p->'lines'; instant timestamptz;
begin
  if (p->>'kind' in ('scholarship','grant','internship','fellowship')
      and jsonb_typeof(g)='object' and jsonb_typeof(refs)='object'
      and app.valid_https_url(p->>'original_url') and app.valid_https_url(p->>'url')
      and g->>'route' in ('University nomination','Direct application','Referee submission')
      and length(trim(g->>'summary')) between 20 and 500 and length(trim(g->>'watchOut')) between 8 and 500
      and jsonb_typeof(g->'steps')='array') is not true then
    return 'The official route, guide, source or cost warning is missing.';
  end if;
  if g->>'route'='Direct application' then
    if (app.valid_https_url(p->>'apply_url') and p->>'apply_url'<>p->>'url'
        and app.host_allowed(p->>'apply_url',app.url_host(p->>'url'),'{}')
        and not app.is_secondary_url(p->>'apply_url')) is not true then
      return 'Need a verified direct application destination.';
    end if;
  elsif p->>'apply_url' is not null then return 'An indirect route cannot use a direct application button.';
  end if;
  if not (p ? 'deadline_at') and p#>>'{quotes,deadline}' ~ '[0-9]:[0-9]' then
    return 'The official deadline includes a time that would be lost.';
  end if;
  if p ? 'deadline_at' then
    if coalesce(p->>'deadline_at','') !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$' then return 'Unsupported deadline time.'; end if;
    begin instant:=(p->>'deadline_at')::timestamptz;
    exception when invalid_datetime_format or datetime_field_overflow then return 'Invalid deadline time.';
    end;
    printed:=regexp_match(p#>>'{quotes,deadline}',
      '(?:[0-9]{4}|[0-9]{2})(?:T|,? (?:at )?)([01][0-9]|2[0-3]):([0-5][0-9]) ?(WAT|UTC|GMT|CEST|CET|Z|[+-](?:0[0-9]|1[0-4]):[0-5][0-9])[.]?$','i');
    if printed is null then return 'No official time and zone for this deadline.'; end if;
    zone_name:=upper(printed[3]);
    zone_minutes:=case when zone_name in ('UTC','GMT','Z') then 0 when zone_name in ('WAT','CET') then 60
       when zone_name='CEST' then 120 else (case when left(zone_name,1)='-' then -1 else 1 end)*
       (substr(zone_name,2,2)::int*60+right(zone_name,2)::int) end;
    if abs(zone_minutes)>840 or zone_name='-00:00' or
       to_char((instant at time zone 'UTC')+make_interval(mins=>zone_minutes),'YYYY-MM-DD HH24:MI')
          is distinct from (p->>'deadline_on')||' '||printed[1]||':'||printed[2] then
      return 'The official date or time disagrees with the stored cutoff.';
    end if;
    if instant<=now() or to_char(instant at time zone 'Africa/Lagos','YYYY-MM-DD HH24:MI')||' WAT'
        is distinct from p#>>'{profile,deadlineWAT}' then return 'The deadline is past or the WAT conversion failed.'; end if;
  end if;
  foreach k in array array['title','organiser','eligibility','funding','deadline','fee','route','documents'] loop
    if jsonb_typeof(refs->k) is distinct from 'number' or refs->>k !~ '^[1-9][0-9]{0,5}$' then
      return 'Missing official line for '||k||'.';
    end if;
  end loop;
  if jsonb_array_length(g->'steps') not between 2 and 8 or
    (select count(distinct lower(trim(s->>'text'))) from jsonb_array_elements(g->'steps') s)<>jsonb_array_length(g->'steps')
    then return 'Need distinct, specific application steps.'; end if;
  for step in select value from jsonb_array_elements(g->'steps') loop
    if (step->>'url'=p->>'url' and length(trim(step->>'text')) between 10 and 400
      and exists(select from jsonb_each_text(refs) r where r.key in ('documents','route','contact','deadline')
        and r.value ~ '^[1-9][0-9]{0,5}$' and step->>'source'='Official page · line '||r.value)) is not true then
      return 'An application step has no matching official line.';
    end if;
  end loop;
  return null;
end $$;

-- Only the initial approved snapshot embeds this guide. Subsequent editorial
-- versions require re-verification instead of inheriting stale instructions.
alter function app.cycle_snapshot(uuid) rename to cycle_facts;
create function app.cycle_snapshot(p_cycle uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select app.cycle_facts(p_cycle) || coalesce((
    select jsonb_build_object('application_guide',c.candidate->'guide','source_lines',c.candidate->'lines',
        'application_profile',c.candidate->'profile','evidence','[]'::jsonb)
    from app.scholarship_candidate c where c.cycle_id=p_cycle and c.status='pending' and c.candidate ? 'guide'
  ),'{}'::jsonb)
$$;
revoke all on function app.cycle_snapshot(uuid),app.cycle_facts(uuid) from public,anon,authenticated,service_role;

-- ISO T is a word character. Only after validating the quoted instant, put a
-- boundary before T for the original date matcher. Preserve the evidence.
alter function app.scholarship_ready(jsonb,text) rename to scholarship_facts_ready;
create function app.scholarship_ready(c jsonb,org text) returns boolean
language plpgsql stable set search_path=pg_catalog,pg_temp as $$
begin
  if c ? 'guide' then
    if app.intake_issue(c) is not null then return false; end if;
    if c ? 'deadline_at' then
      c:=jsonb_set(c,'{quotes,deadline}',to_jsonb(regexp_replace(c#>>'{quotes,deadline}',
        '([0-9]{4}-[0-9]{2}-[0-9]{2})T([0-9]{2}:)',E'\\1 \\2','i')));
    end if;
  end if;
  return app.scholarship_facts_ready(c,org);
end $$;
revoke all on function app.scholarship_ready(jsonb,text) from public,anon,authenticated,service_role;

-- Protect a pending owner card from a concurrent, less detailed scheduled scan.
alter function public.ingest_scholarship(uuid,jsonb) set schema app;
revoke all on function app.ingest_scholarship(uuid,jsonb) from public,anon,authenticated,service_role;
create function public.ingest_scholarship(p_source uuid,p_candidate jsonb) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare key text:=app.sha256_hex(app.link_key(p_candidate->>'url')||'|'||coalesce(p_candidate->>'deadline_on',''));
begin
  perform pg_advisory_xact_lock(hashtextextended(key,29));
  if exists(select from app.scholarship_candidate c where c.intake=key and c.status in ('pending','review')
      and c.candidate ? 'guide' and c.created_at>now()-interval '24 hours') then return 'duplicate'; end if;
  if not (p_candidate ? 'guide') and exists(
    select from app.scholarship_page where source_id=p_source and requires_guide
  ) then return 'denied'; end if;
  if p_candidate ? 'guide' and app.intake_issue(p_candidate) is not null then return 'denied'; end if;
  return app.ingest_scholarship(p_source,p_candidate);
end $$;
revoke all on function public.ingest_scholarship(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ingest_scholarship(uuid,jsonb) to service_role;

create or replace function public.decide_scholarship(p_id uuid,p_nonce_hash text,p_chat_hash text,p_action text,p_reason text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid; c app.scholarship_candidate; src app.scholarship_sources; doc jsonb;
  slug text; pid uuid; cid uuid; decision text; released jsonb;
begin
  select a.admin_id into actor from app.scholarship_admin a join public.staff s on s.user_id=a.admin_id
    where s.role='admin' and a.chat_hash=p_chat_hash for share of a,s;
  if not found or not coalesce((p_action='approve' and p_reason is null) or
     (p_action='reject' and p_reason in ('not_eligible','duplicate','incorrect','other')),false) then
    return jsonb_build_object('status','denied');
  end if;
  select * into c from app.scholarship_candidate where id=p_id for update;
  if not found then return jsonb_build_object('status','denied'); end if;
  if c.status not in ('review','pending') then return jsonb_build_object('status','already_decided'); end if;
  if c.nonce_hash is null or c.nonce_hash is distinct from p_nonce_hash then return jsonb_build_object('status','denied'); end if;
  doc:=c.candidate;
  perform 1 from public.source s join public.organisation o on o.id=s.organisation_id
    where s.id=c.source_id for share of s,o;
  perform 1 from public.source_feed where source_id=c.source_id for share;
  perform 1 from app.scholarship_page where source_id=c.source_id for share;
  select * into src from app.scholarship_sources where id=c.source_id;
  if not found or src.revision<>c.source_revision or c.created_at<=now()-interval '24 hours' then
    decision:='stale';
  elsif p_action='reject' then
    decision:='rejected';
  elsif not (doc ? 'guide') and exists(
      select from app.scholarship_page where source_id=c.source_id and requires_guide) then
    decision:='stale';
  elsif c.status<>'pending' or not app.scholarship_ready(doc,src.organisation)
    or (doc ? 'guide' and (app.intake_issue(doc) is not null or not exists (
      select from app.telegram_intake i where i.candidate_id=c.id and i.link=doc->>'original_url' and i.chat_hash=p_chat_hash
        and exists(select from public.telegram_intake_sources() s where s.url=i.link and (s.lead or s.id=c.source_id))
    ))) or
    not app.host_allowed(doc->>'url',src.domain,'{}') or app.is_secondary_url(doc->>'url') then
    return jsonb_build_object('status','review');
  else
    -- Serialize two different date claims for the same application page.
    perform pg_advisory_xact_lock(hashtextextended(app.link_key(doc->>'url'),30));
    perform pg_advisory_xact_lock(hashtextextended(src.org_id::text||lower(trim(doc->>'title')),33));
    if exists(select from public.cycle x join public.programme z on z.id=x.programme_id
        where (app.link_key(x.official_url)=app.link_key(doc->>'url') or
          (doc ? 'guide' and z.org_id=src.org_id and lower(trim(z.name))=lower(trim(doc->>'title'))))
        and (x.status in ('draft','in_review','published','quarantined') or x.deadline_on::text=doc->>'deadline_on')) then
      decision:='stale';
    else
      begin
        slug:=coalesce(nullif(trim(both '-' from left(regexp_replace(lower(doc->>'title'),'[^a-z0-9]+','-','g'),63)),''),'scholarship')
          ||'-'||left(c.intake,16);
        insert into public.programme(slug,org_id,name,type,disciplines,summary,official_home_url)
          values(slug,src.org_id,doc->>'title',case when doc ? 'guide' then doc->>'kind' else 'scholarship' end,'{general}',
            case when doc ? 'guide' then (doc#>>'{guide,summary}')||' '||(doc#>>'{guide,route}')||'.' else
            'Scholarship from '||left(src.organisation,100)||'. '||left(doc->>'eligibility',400)
            ||' Check the official page for full requirements.' end,doc->>'url') returning id into pid;
        insert into public.cycle(programme_id,source_id,label,deadline_on,deadline_at,official_url,apply_url,benefit,
                                 fee_required,distribution_markets,levels,eligible_nationalities)
          values(pid,c.source_id,'Closing '||coalesce(doc#>>'{profile,deadlineWAT}',doc->>'deadline_on'),
            case when not (doc ? 'guide' and doc ? 'deadline_at') then (doc->>'deadline_on')::date end,
            case when doc ? 'guide' then (doc->>'deadline_at')::timestamptz end,doc->>'url',
            case when doc ? 'guide' then doc->>'apply_url' end,
            case when doc ? 'guide' then doc#>>'{guide,summary}' else doc->>'funding' end,false,'{NG}',
            case when doc#>>'{profile,level}' in ('masters','phd') then array[doc#>>'{profile,level}'] else '{}'::text[] end,
            case when doc#>>'{profile,nationality}'='Nigeria' then array['NG'] else '{}'::text[] end) returning id into cid;
        if doc ? 'guide' then update app.scholarship_candidate set cycle_id=cid where id=c.id; end if;
        insert into public.cycle_evidence(cycle_id,field,url,quote,retrieved_at,added_by)
          select cid,k,doc->>'url',doc->'quotes'->>k,c.created_at,actor
          from unnest(array['deadline','eligibility','funding','fee']) k;
        if app.risk_floor(cid)>=20 then raise exception 'GB025 manual risk review required' using errcode='42501'; end if;
        released:=app.publish_approved_cycle(cid,actor);
        decision:='published';
      exception when insufficient_privilege then
        if split_part(sqlerrm,' ',1)<>'GB025' then raise; end if;
        update app.scholarship_candidate set status='review' where id=c.id;
        return jsonb_build_object('status','review');
      end;
    end if;
  end if;
  update app.scholarship_candidate set status=decision,nonce_hash=null,decided_at=now(),decided_by=actor,
    reason=case when decision='rejected' then p_reason end,cycle_id=cid where id=p_id;
  insert into public.admin_event(actor,action,entity,entity_id,detail)
    values(actor,decision,'scholarship_candidate',p_id::text,jsonb_build_object('cycle_id',cid,'reason',p_reason));
  return jsonb_strip_nulls(jsonb_build_object('status',decision,'cycle_id',cid,'path','/p/'||slug||'/'||cid,
    'version_id',released->'version_id'));
end $$;
