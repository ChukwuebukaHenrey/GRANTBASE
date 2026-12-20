-- A deadline can pass or a listing can be quarantined while a correction
-- awaits a second reviewer. Finish only existing, unverified linked rules.
-- Review never changes listing status, reports, link blocks or approved versions.
-- Keep 0017's invoker rights, staff check, revision lock and independent entry.
create or replace function app.editor_rule(p_cycle_id uuid, p_revision text, p_evidence_id bigint, p_field text, p_values text[])
returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,pg_temp set timezone='UTC' as $$
declare ev public.cycle_evidence; codes text[]; spec public.eligibility_spec;
begin
  perform app.lock_editor_draft(p_cycle_id,p_revision);
  select * into spec from public.eligibility_spec where cycle_id=p_cycle_id for update;
  -- Leave legacy, multi-condition and conflicting criteria for manual review.
  -- A previously approved managed rule can be corrected on its working copy.
  if (spec.cycle_id is not null and (spec.evidence_id is null or spec.source_conflict))
     or not exists (select from public.cycle where id=p_cycle_id and
       (status in ('draft','in_review') or (spec.evidence_id is not null and
        (status='published' or (status in ('closed','quarantined') and not spec.verified))))) then
    raise exception 'GB082 Manual review required for this cycle or existing rule.';
  end if;
  -- One criterion never certifies that all of the organiser's conditions are met.
  if exists(select from public.cycle where id=p_cycle_id and completeness<>'partial') then
    raise exception 'GB087 A single criterion must stay partial.';
  end if;
  select array_agg(distinct code order by code) into codes from unnest(p_values) as x(code);
  if p_field is null or p_field not in ('level','state_of_origin','citizenship')
     or array_ndims(p_values) is distinct from 1 or cardinality(p_values)<>cardinality(codes)
     or exists (select from unnest(codes) as x(code) where code is null or case p_field
        when 'level' then code='any' or not exists(select from public.study_level l where l.code=x.code)
        when 'state_of_origin' then not exists(select from public.ng_state s where s.code=x.code)
        else code<>'NG' end) then
    raise exception 'GB083 Unsupported or missing eligibility values.';
  end if;
  select e.* into ev from public.cycle_evidence e
    join public.cycle c on c.id=e.cycle_id
    join public.programme p on p.id=c.programme_id
    left join public.organisation o on o.id=p.org_id
    where e.id=p_evidence_id and e.cycle_id=p_cycle_id
      and e.field in ('eligibility','eligibility.'||p_field) and length(btrim(e.quote))>=5
      and app.valid_https_url(e.url) and e.retrieved_at<=now()
      and (e.url=c.official_url or (o.verified_at is not null and app.host_allowed(e.url,o.official_domain,o.allowed_subdomains)));
  if not found then raise exception 'GB084 Choose a current official quote for this criterion.'; end if;
  return jsonb_build_object('kind','pred','id','eligibility-'||ev.id,
    'pred',jsonb_build_object('field',p_field,'value',codes),
    'evidence',jsonb_build_object('url',ev.url,'quote',ev.quote,'retrieved_at',ev.retrieved_at));
end $$;

create or replace function public.editor_eligibility_coverage() returns jsonb language plpgsql stable security invoker
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode='42501'; end if;
  return (select jsonb_build_object('published',count(*),'verified',count(*) filter(
    where doc#>>'{eligibility,verified}'='true' and doc#>>'{eligibility,source_conflict}'='false'),
    'pending',(select count(*) from public.eligibility_spec s join public.cycle c on c.id=s.cycle_id
      where s.evidence_id is not null and not s.verified and c.status in ('draft','in_review','published','closed','quarantined')))
    from public.v_public_cycle where status='published');
end $$;
