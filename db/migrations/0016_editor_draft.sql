-- The console reads one coherent draft, then supplies its revision to save or
-- publish or withdraw. All operations run with the signed-in editor's grants, RLS and
-- validation triggers. Public snapshots still change only via publish_cycle.
create or replace function public.load_editor_draft(p_cycle_id uuid) returns jsonb
language plpgsql stable security invoker set search_path = pg_catalog, public, pg_temp set timezone = 'UTC' as $$
declare result jsonb;
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  select jsonb_build_object(
    'cycle', to_jsonb(c) || jsonb_build_object('programme', p),
    'evidence', ev.items,
    -- Include related edits, even when they do not touch cycle.updated_at.
    -- JSONB and a fixed timezone make the revision consistent across sessions.
    'revision', encode(sha256(convert_to(jsonb_build_array(c, p, o, e, ev.items, (
        select max(v.id) from public.publication_version v where v.cycle_id=c.id
      ))::text, 'UTF8')), 'hex')
  ) into result
  from public.cycle c
    join public.programme p on p.id=c.programme_id
    left join public.organisation o on o.id=p.org_id
    left join public.eligibility_spec e on e.cycle_id=c.id
    cross join lateral (
      select coalesce(jsonb_agg(x order by x.id), '[]'::jsonb) as items
        from public.cycle_evidence x where x.cycle_id=c.id
    ) ev
  where c.id=p_cycle_id;
  if not found then raise exception 'GB021 cycle not found'; end if;
  return result;
end $$;

-- Serialize writers *before* checking the revision. The fresh statement after
-- a wait sees the winning commit at READ COMMITTED. Parent FOR UPDATE locks
-- also block new FK references while existing evidence and rules are checked.
create or replace function app.lock_editor_draft(p_cycle_id uuid, p_revision text) returns uuid
language plpgsql security invoker set search_path = pg_catalog, public, pg_temp as $$
declare pid uuid; oid_org uuid;
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  select programme_id into pid from public.cycle where id=p_cycle_id for update;
  if not found then raise exception 'GB021 cycle not found'; end if;
  select org_id into oid_org from public.programme where id=pid for update;
  perform 1 from public.organisation where id=oid_org for share;
  perform 1 from public.eligibility_spec where cycle_id=p_cycle_id for share;
  perform 1 from public.cycle_evidence where cycle_id=p_cycle_id order by id for update;
  if (public.load_editor_draft(p_cycle_id)->>'revision') is distinct from p_revision then
    raise exception 'GB080 This draft changed. Reload it before continuing.';
  end if;
  return pid;
end $$;

create or replace function public.save_editor_draft(
  p_cycle_id uuid, p_revision text, p_programme jsonb, p_cycle jsonb, p_evidence jsonb
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, public, pg_temp as $$
declare p record; c record; pid uuid; cid uuid := p_cycle_id;
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  if jsonb_typeof(p_programme) is distinct from 'object'
     or jsonb_typeof(p_cycle) is distinct from 'object'
     or jsonb_typeof(p_evidence) is distinct from 'array' then
    raise exception 'GB081 Supply programme, cycle and evidence together.';
  end if;
  if exists (select from jsonb_to_recordset(p_evidence) x(field text, url text, quote text)
             where nullif(btrim(x.field),'') is null or nullif(btrim(x.url),'') is null
                or nullif(btrim(x.quote),'') is null) then
    raise exception 'GB081 Each evidence item needs a field, URL and quotation.';
  end if;

  -- Explicitly allow only the console fields. Edits derive the programme from
  -- the locked cycle. No client-controlled owner, status or approval columns.
  select * into p from jsonb_to_record(p_programme) x(
    slug text, name text, type text, disciplines text[], org_id uuid, summary text, official_home_url text);
  select * into c from jsonb_to_record(p_cycle) x(
    label text, deadline_at timestamptz, deadline_on date, open_when_checked boolean, rolling boolean,
    benefit text, funding_level text, fee_required boolean, fee_note text, levels text[], eligible_states text[],
    official_url text, apply_url text, risk_score integer, source_id uuid);
  if cid is null then
    if p_revision is not null then raise exception 'GB080 A new draft cannot have an existing revision.'; end if;
    insert into public.programme(slug, name, type, disciplines, org_id, summary, official_home_url)
      values(p.slug, p.name, p.type, p.disciplines, p.org_id, p.summary, p.official_home_url)
      returning id into pid;
    insert into public.cycle(programme_id, label, deadline_at, deadline_on, open_when_checked, rolling, benefit,
      funding_level, fee_required, fee_note, levels, eligible_states, official_url, apply_url, risk_score, source_id)
      values(pid, c.label, c.deadline_at, c.deadline_on, c.open_when_checked, c.rolling, c.benefit, c.funding_level,
        c.fee_required, c.fee_note, c.levels, c.eligible_states, c.official_url, c.apply_url, c.risk_score, c.source_id)
      returning id into cid;
  else
    pid := app.lock_editor_draft(cid, p_revision);
    update public.programme set slug=p.slug, name=p.name, type=p.type, disciplines=p.disciplines,
      org_id=p.org_id, summary=p.summary, official_home_url=p.official_home_url
    where id=pid and (slug, name, type, disciplines, org_id, summary, official_home_url)
        is distinct from (p.slug, p.name, p.type, p.disciplines, p.org_id, p.summary, p.official_home_url);
    update public.cycle set label=c.label, deadline_at=c.deadline_at, deadline_on=c.deadline_on,
      open_when_checked=c.open_when_checked, rolling=c.rolling, benefit=c.benefit, funding_level=c.funding_level,
      fee_required=c.fee_required, fee_note=c.fee_note, levels=c.levels, eligible_states=c.eligible_states,
      official_url=c.official_url, apply_url=c.apply_url, risk_score=c.risk_score
    where id=cid;
  end if;

  -- Keep the original author and retrieval time on unchanged quotes. Any
  -- failure while validating a new quote rolls back these deletes and both
  -- preceding writes as one PostgREST request.
  delete from public.cycle_evidence old_ev where old_ev.cycle_id=cid
    and not exists (select from jsonb_to_recordset(p_evidence) x(field text, url text, quote text)
                    where (x.field,x.url,x.quote)=(old_ev.field,old_ev.url,old_ev.quote));
  insert into public.cycle_evidence(cycle_id,field,url,quote,added_by)
    select cid,x.field,x.url,x.quote,auth.uid()
    from jsonb_to_recordset(p_evidence) x(field text, url text, quote text)
    where not exists (select from public.cycle_evidence e where e.cycle_id=cid
                      and (e.field,e.url,e.quote)=(x.field,x.url,x.quote));
  return jsonb_build_object('cycle_id',cid,'programme_id',pid,
                            'revision',public.load_editor_draft(cid)->>'revision');
end $$;

create or replace function public.publish_editor_draft(
  p_cycle_id uuid, p_revision text, p_confirm_open boolean default false
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, public, pg_temp as $$
declare result jsonb;
begin
  perform app.lock_editor_draft(p_cycle_id,p_revision);
  if (select open_when_checked from public.cycle where id=p_cycle_id) then
    if not app.is_admin() then raise exception 'GB020 admin review required' using errcode='42501'; end if;
    if p_confirm_open is not true then raise exception 'GB024 Recheck the official registration page.'; end if;
    update public.cycle_evidence set retrieved_at=now()
      where cycle_id=p_cycle_id and field='open_status';
  end if;
  result := public.publish_cycle(p_cycle_id);
  return result || jsonb_build_object('revision',public.load_editor_draft(p_cycle_id)->>'revision');
end $$;

-- A stale withdrawal must not block a newer publication or notify its savers.
create or replace function public.withdraw_editor_draft(
  p_cycle_id uuid, p_revision text, p_reason text
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, public, pg_temp as $$
declare result jsonb;
begin
  perform app.lock_editor_draft(p_cycle_id,p_revision);
  if not exists (select from public.cycle where id=p_cycle_id and status in ('published','closed','quarantined')) then
    raise exception 'GB080 This listing is no longer available to withdraw.';
  end if;
  result := public.withdraw_cycle(p_cycle_id, p_reason);
  return result || jsonb_build_object('revision',public.load_editor_draft(p_cycle_id)->>'revision');
end $$;

revoke execute on function public.load_editor_draft(uuid), app.lock_editor_draft(uuid,text),
  public.save_editor_draft(uuid,text,jsonb,jsonb,jsonb), public.publish_editor_draft(uuid,text,boolean),
  public.withdraw_editor_draft(uuid,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.load_editor_draft(uuid), app.lock_editor_draft(uuid,text),
  public.save_editor_draft(uuid,text,jsonb,jsonb,jsonb), public.publish_editor_draft(uuid,text,boolean),
  public.withdraw_editor_draft(uuid,text,text)
  to authenticated;
notify pgrst, 'reload schema';
