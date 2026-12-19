-- A working rule links to the exact saved quotation used by both staff members.
-- Retain its historical evidence ID on removal so the inactive proposal cannot
-- turn into an unlinked legacy rule. No approved snapshot is changed here.
alter table public.eligibility_spec add column evidence_id bigint;

create function app.editor_rule(p_cycle_id uuid, p_revision text, p_evidence_id bigint, p_field text, p_values text[])
returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,pg_temp set timezone='UTC' as $$
declare ev public.cycle_evidence; codes text[]; spec public.eligibility_spec;
begin
  perform app.lock_editor_draft(p_cycle_id,p_revision);
  select * into spec from public.eligibility_spec where cycle_id=p_cycle_id for update;
  -- Leave legacy, multi-condition and conflicting criteria for manual review.
  -- A previously approved managed rule can be corrected on its working copy.
  if (spec.cycle_id is not null and (spec.evidence_id is null or spec.source_conflict))
     or not exists (select from public.cycle where id=p_cycle_id and
       (status in ('draft','in_review') or (status='published' and spec.evidence_id is not null))) then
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

-- Existing guards attribute authorship and enforce a distinct reviewer. Route
-- writes for linked rules through the checked RPCs, including attempts to
-- detach a link using the legacy table API.
create function app.guard_editor_rule() returns trigger language plpgsql security invoker
set search_path=pg_catalog,public,pg_temp as $$
begin
  if (new.evidence_id is not null or (tg_op='UPDATE' and old.evidence_id is not null))
     and current_setting('app.editor_rule_cycle',true) is distinct from new.cycle_id::text then
    raise exception 'GB085 Review the linked rule in the editor.';
  end if;
  return new;
end $$;
create trigger guard_editor_rule before insert or update on public.eligibility_spec
  for each row execute function app.guard_editor_rule();

create function public.propose_editor_eligibility(p_cycle_id uuid, p_revision text, p_evidence_id bigint, p_field text, p_values text[])
returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare proposed jsonb; spec public.eligibility_spec;
begin
  proposed := app.editor_rule(p_cycle_id,p_revision,p_evidence_id,p_field,p_values);
  if exists(select from public.eligibility_spec where cycle_id=p_cycle_id and rule=proposed) then
    raise exception 'GB085 This proposal already exists.';
  end if;
  perform set_config('app.editor_rule_cycle',p_cycle_id::text,true);
  insert into public.eligibility_spec as s(cycle_id,rule,evidence_id,encoded_by)
    values(p_cycle_id,proposed,p_evidence_id,auth.uid())
  on conflict(cycle_id) do update set rule=excluded.rule,evidence_id=excluded.evidence_id,
    encoded_by=auth.uid(),second_encoded_by=null,verified=false,version=s.version+1,updated_at=now()
  returning * into spec;
  perform set_config('app.editor_rule_cycle','',true);
  return jsonb_build_object('revision',public.load_editor_draft(p_cycle_id)->>'revision',
    'rule',spec.rule,'version',spec.version,'verified',spec.verified,'evidence_id',spec.evidence_id);
end $$;

create function public.verify_editor_eligibility(p_cycle_id uuid, p_revision text, p_evidence_id bigint, p_field text, p_values text[])
returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare reviewed jsonb; spec public.eligibility_spec;
begin
  reviewed := app.editor_rule(p_cycle_id,p_revision,p_evidence_id,p_field,p_values);
  select * into spec from public.eligibility_spec where cycle_id=p_cycle_id;
  if not found or spec.verified or spec.evidence_id<>p_evidence_id or spec.rule<>reviewed then
    raise exception 'GB085 The independently entered rule or quote differs.';
  end if;
  if spec.encoded_by is null or spec.encoded_by=auth.uid() then
    raise exception 'GB041 An independent reviewer is required.' using errcode='42501';
  end if;
  perform set_config('app.editor_rule_cycle',p_cycle_id::text,true);
  update public.eligibility_spec set verified=true,second_encoded_by=auth.uid(),updated_at=now()
    where cycle_id=p_cycle_id returning * into spec;
  perform set_config('app.editor_rule_cycle','',true);
  return jsonb_build_object('revision',public.load_editor_draft(p_cycle_id)->>'revision',
    'rule',spec.rule,'version',spec.version,'verified',spec.verified,'evidence_id',spec.evidence_id);
end $$;

create function app.invalidate_editor_rule() returns trigger language plpgsql security invoker
set search_path=pg_catalog,public,pg_temp as $$
begin
  if tg_op='UPDATE' and old is not distinct from new then return null; end if;
  perform set_config('app.editor_rule_cycle',old.cycle_id::text,true);
  update public.eligibility_spec set verified=false, second_encoded_by=null, updated_at=now(), version=version+1
    where cycle_id=old.cycle_id and evidence_id=old.id;
  perform set_config('app.editor_rule_cycle','',true);
  return null;
end $$;
create trigger invalidate_editor_rule after update or delete on public.cycle_evidence
  for each row execute function app.invalidate_editor_rule();

-- Apply the same gate to publish_cycle and publish_editor_draft. The previous
-- approved snapshot stays visible if an edit has yet to be checked.
create function app.check_published_editor_rule() returns trigger language plpgsql security invoker
set search_path=pg_catalog,public,pg_temp as $$
begin
  if exists(select from public.eligibility_spec where cycle_id=new.cycle_id and evidence_id is not null) then
    if new.snapshot->>'completeness' is distinct from 'partial' then
      raise exception 'GB087 A single criterion must stay partial.';
    end if;
    if exists(select from public.eligibility_spec where cycle_id=new.cycle_id and (not verified or source_conflict)) then
      raise exception 'GB086 A pending or changed rule requires independent verification.';
    end if;
  end if;
  return new;
end $$;
create trigger check_published_editor_rule before insert on public.publication_version
  for each row execute function app.check_published_editor_rule();

create function public.editor_eligibility_coverage() returns jsonb language plpgsql stable security invoker
set search_path=pg_catalog,public,pg_temp as $$
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode='42501'; end if;
  return (select jsonb_build_object('published',count(*),'verified',count(*) filter(
    where doc#>>'{eligibility,verified}'='true' and doc#>>'{eligibility,source_conflict}'='false'),
    'pending',(select count(*) from public.eligibility_spec s join public.cycle c on c.id=s.cycle_id
      where s.evidence_id is not null and not s.verified and c.status in ('draft','in_review','published')))
    from public.v_public_cycle where status='published');
end $$;

revoke execute on function app.guard_editor_rule(),app.invalidate_editor_rule(),app.check_published_editor_rule(),
  app.editor_rule(uuid,text,bigint,text,text[]),public.propose_editor_eligibility(uuid,text,bigint,text,text[]),
  public.verify_editor_eligibility(uuid,text,bigint,text,text[]),public.editor_eligibility_coverage()
  from public,anon,authenticated,service_role;
grant execute on function app.editor_rule(uuid,text,bigint,text,text[]),
  public.propose_editor_eligibility(uuid,text,bigint,text,text[]),public.verify_editor_eligibility(uuid,text,bigint,text,text[]),
  public.editor_eligibility_coverage() to authenticated;
notify pgrst,'reload schema';
