-- Grantbase staging owner only. Run after staging-dispatch and staging-daily-review.
-- The fixed approvals below are deployment decisions, never attributed to a staff UUID.
do $$ begin
  if to_regclass('app.current_source_leads') is null or to_regclass('app.dispatch_ticket') is null then
    raise exception 'Requires staging dispatch and current daily review';
  end if;
end $$;

alter table public.source drop constraint source_collection_supported,
  add constraint source_collection_supported check (
    collection_method = 'manual_check' or ((kind='official_page' and is_primary or kind='aggregator' and not is_primary) and collection_method='scholarship_page')
    or (kind = 'rss' and collection_method = 'rss_poll')
    or (kind='portal' and not is_primary and collection_method='api' and id in (
      '6286300e-8512-4ba2-991c-f4e655127001','6286300e-8512-4ba2-991c-f4e655127002','6286300e-8512-4ba2-991c-f4e655127003')));
alter table public.source_feed alter column approved_by drop not null,
  drop constraint if exists staging_api_approval,
  add constraint staging_api_approval check (approved_by is not null or source_id in (
    '6286300e-8512-4ba2-991c-f4e655127001','6286300e-8512-4ba2-991c-f4e655127002','6286300e-8512-4ba2-991c-f4e655127003'));

create or replace view app.opportunity_sources as
  select * from (values
    ('cncf','6286300e-8512-4ba2-991c-f4e655127001'::uuid,'CNCF LFX Mentorship',
     'https://api.github.com/repos/cncf/mentoring/contents/programs/lfx-mentorship/automation/terms?ref=main',
     'Apache-2.0. https://github.com/cncf/mentoring/blob/main/LICENSE. Only the term directory and year-t1 to t3 schedule files on main.'),
    ('microsoft','6286300e-8512-4ba2-991c-f4e655127002'::uuid,'Microsoft for Beginners',
     'https://api.github.com/search/repositories?q=org%3Amicrosoft%20topic%3Amicrosoft-for-beginners%20archived%3Afalse&per_page=30',
     'Public Microsoft for Beginners repositories with MIT license only. https://github.com/microsoft'),
    ('skills','6286300e-8512-4ba2-991c-f4e655127003'::uuid,'GitHub Skills',
     'https://api.github.com/repos/skills/introduction-to-github',
     'MIT. Only Introduction to GitHub. https://github.com/skills/introduction-to-github/blob/main/LICENSE')
  ) v(key,id,name,url,permission)
;
revoke all on app.opportunity_sources from public,anon,authenticated,service_role;

-- Only insert approvals with brand new registrations. Rerunning this script
-- never re-enables a pause, permission change, denial or expired lease.
with added as (
  insert into public.source(id,name,url,kind,collection_method,permission_status,permission_basis,permission_note,check_every_days)
  select id,name,url,'portal','api','allowed','terms_of_service',
    permission || ' GitHub REST API, once daily, factual links for staff review only. https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#h-api-terms',1
    from app.opportunity_sources
  on conflict (id) do nothing returning id,url
)
insert into public.source_feed(source_id,url,enabled,approved_by)
select id,url,true,null from added;

create or replace function app.enqueue_opportunity_sources() returns bigint
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare token text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''); rid bigint;
begin
  select net.http_post(
    url:='https://gucafmihsysrqftdeico.supabase.co/functions/v1/dispatcher?source=opportunities',
    headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),
    body:='{}'::jsonb,timeout_milliseconds:=50000) into strict rid;
  insert into app.dispatch_ticket values
    ('opportunities:'||encode(sha256(convert_to(token,'UTF8')),'hex'),clock_timestamp()+interval '60 seconds',rid);
  return rid;
end $$;
revoke all on function app.enqueue_opportunity_sources() from public,anon,authenticated,service_role;

create or replace function public.claim_opportunity_sources()
returns table(key text,url text,lease uuid)
language sql security definer set search_path=pg_catalog,pg_temp as $$
  with due as (
    select a.key,a.id from app.opportunity_sources a
    join public.source s on s.id=a.id and s.url=a.url
    join public.source_feed f on f.source_id=a.id and f.url=a.url
    where s.active and s.collection_method='api' and s.permission_status='allowed' and f.enabled
      and f.next_run_at<=now() and (f.lease_until is null or f.lease_until<=now())
    for update of s,f skip locked
  )
  update public.source_feed f set lease_id=gen_random_uuid(),lease_until=now()+interval '2 minutes'
  from due d where f.source_id=d.id returning d.key,f.url,f.lease_id
$$;
revoke all on function public.claim_opportunity_sources() from public,anon,authenticated,service_role;
grant execute on function public.claim_opportunity_sources() to service_role;

create or replace function public.finish_opportunity_source(p_key text,p_lease uuid,p_result text,p_leads jsonb)
returns integer language plpgsql security definer set search_path=pg_catalog,pg_temp set timezone='UTC' as $$
declare sid uuid; row_data record; lid bigint; added int:=0; starts timestamptz; ends timestamptz;
begin
  select a.id into sid from app.opportunity_sources a
    join public.source s on s.id=a.id and s.url=a.url
    join public.source_feed f on f.source_id=a.id and f.url=a.url
    where a.key=p_key and s.active and s.collection_method='api' and s.permission_status='allowed'
      and f.enabled and f.lease_id=p_lease and f.lease_until>clock_timestamp() for update of s,f;
  if not found then return null; end if;
  if p_result is null or p_result not in ('ok','invalid_feed','denied','unreachable')
     or jsonb_typeof(p_leads) is distinct from 'array' or octet_length(p_leads::text)>32768
     or jsonb_array_length(p_leads) > (case when p_key='microsoft' then 30 else 1 end)
     or (p_result<>'ok' and p_leads<>'[]'::jsonb) then
    raise exception 'Invalid source result' using errcode='22023';
  end if;
  if p_result='ok' then
    delete from app.source_api_presence a using public.source_lead l where a.lead_id=l.id and l.source_id=sid;
    for row_data in select * from jsonb_to_recordset(p_leads) as r(external_id text,url text,title text,opens_at text,closes_at text) loop
      if not coalesce(app.valid_https_url(row_data.url) and length(row_data.title) between 3 and 160
        and row_data.title !~ '[<>@[:cntrl:]]' and case p_key
        when 'cncf' then row_data.external_id ~ '^lfx-20[0-9]{2}-t[123]$'
          and row_data.url='https://github.com/cncf/mentoring/tree/main/programs/lfx-mentorship/'||
            substring(row_data.external_id,5,4)||'/'||(array['01-Mar-May','02-Jun-Aug','03-Sep-Nov'])[right(row_data.external_id,1)::int]
          and row_data.title='CNCF LFX Mentorship '||substring(row_data.external_id,5,4)||' – Term '||right(row_data.external_id,1)
        when 'skills' then row_data.external_id='repo-445316705' and row_data.url='https://github.com/skills/introduction-to-github'
          and row_data.title='GitHub Skills – Introduction to GitHub'
        when 'microsoft' then row_data.external_id ~ '^repo-[1-9][0-9]{0,15}$'
          and row_data.url ~ '^https://github\.com/microsoft/[a-zA-Z0-9-]+-[Ff]or-[Bb]eginners$'
          and row_data.title ~ '^Microsoft [a-zA-Z0-9 ]+ for Beginners$'
        else false end,false) then raise exception 'Invalid source item' using errcode='22023'; end if;
      starts:=app.daily_event_at(row_data.opens_at); ends:=app.daily_event_at(row_data.closes_at);
      if (p_key='cncf' and (starts is null or ends is null or starts>=ends or ends<=now() or
        extract(year from starts)::text<>substring(row_data.external_id,5,4) or
        starts>now()+interval '120 days' or ends>starts+interval '90 days'))
        or (p_key<>'cncf' and (row_data.opens_at is not null or row_data.closes_at is not null)) then
        raise exception 'Invalid source dates' using errcode='22023';
      end if;
      -- Match exact paths (never all of github.com), titles, working and approved versions.
      if exists(select from public.programme p left join public.cycle c on c.programme_id=p.id
        left join lateral (select snapshot from public.publication_version where cycle_id=c.id order by id desc limit 1) v on true
        where app.link_key(row_data.url) in (app.link_key(p.official_home_url),app.link_key(c.official_url),app.link_key(c.apply_url),
          app.link_key(v.snapshot->>'official_url'),app.link_key(v.snapshot->>'apply_url'))
          or lower(row_data.title) in (lower(p.name),lower(v.snapshot->>'programme_name'))) then continue; end if;
      insert into public.source_lead(source_id,external_id,url,title)
        values(sid,row_data.external_id,row_data.url,row_data.title) on conflict do nothing returning id into lid;
      if found then added:=added+1;
      else
        select id into lid from public.source_lead where source_id=sid and external_id=row_data.external_id and url=row_data.url;
      end if;
      if lid is not null then
        insert into app.source_api_presence(lead_id,opens_at,closes_at) values(lid,starts,ends) on conflict do nothing;
      end if;
    end loop;
    update public.source set last_checked_at=now() where id=sid;
  end if;
  insert into public.source_check(source_id,outcome,note)
    values(sid,case when p_result<>'ok' then 'unreachable' when added>0 then 'changed' else 'no_change' end,
      'Scheduled API: '||p_result);
  update public.source_feed set lease_id=null,lease_until=null,last_result=p_result,enabled=p_result<>'denied',
    next_run_at=case when p_result='ok' then date_trunc('day',now())+interval '1 day 5 hours'
      else now()+interval '1 hour' end where source_id=sid;
  return added;
end $$;
revoke all on function public.finish_opportunity_source(text,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.finish_opportunity_source(text,uuid,text,jsonb) to service_role;

create or replace function app.guard_current_api_lead() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if exists(select from app.opportunity_sources where id=new.source_id) and
     not exists(select from app.current_source_leads where id=new.id) then
    raise exception 'GB035 refresh the source before accepting this lead';
  end if;
  return new;
end $$;
revoke all on function app.guard_current_api_lead() from public,anon,authenticated,service_role;
create or replace trigger current_api_lead before update of decision on public.source_lead
  for each row when (new.decision='accepted') execute function app.guard_current_api_lead();

select cron.schedule('opportunity-sources','18 5 * * *','select app.enqueue_opportunity_sources()');
notify pgrst,'reload schema';
