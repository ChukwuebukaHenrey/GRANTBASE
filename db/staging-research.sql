-- Staging only, after staging-dispatch. The owner can submit without enabling any network job.
-- Optional fallback (UTC cron), after the worker is deployed. Missing provider keys hold the run without spending.
-- select cron.schedule('research-fallback','*/5 5-6 * * *','select app.enqueue_research_tick()');
do $$ begin
  if to_regclass('app.dispatch_ticket') is null then raise exception 'Install staging-dispatch first'; end if;
end $$;

-- One receipt or fallback state per Lagos day. Internal schedule times are in WAT.
create table if not exists app.research_run (
  day date primary key,
  provider text check(provider in ('chatgpt','deepseek','gemini','search')),
  attempts int not null default 0 check(attempts between 0 and 3),
  claim_until timestamp, lease uuid, next_at timestamp,
  held boolean not null default false,
  tavily int not null default 0 check(tavily between 0 and 3),
  firecrawl int not null default 0 check(firecrawl between 0 and 6),
  gemini int not null default 0 check(gemini between 0 and 3),
  paid_micros int not null default 0 check(paid_micros between 0 and 9600)
);
alter table app.research_run add column if not exists recovered_at timestamptz;
alter table app.research_run add column if not exists search_lease uuid;
create table if not exists app.research_lead (
  id bigint generated always as identity primary key,
  day date not null references app.research_run(day),
  url text not null unique,
  title text not null,
  evidence text not null,
  created_at timestamptz not null default now(),
  dismissed boolean not null default false
);
create index if not exists research_lead_day_idx on app.research_lead(day);
alter table app.research_run enable row level security;
alter table app.research_lead enable row level security;
revoke all on app.research_run,app.research_lead from public,anon,authenticated,service_role;

create or replace function app.research_now() returns timestamp
language sql stable set search_path=pg_catalog,pg_temp as $$
  select statement_timestamp() at time zone 'Africa/Lagos'
$$;

-- Validate the entire batch in the receipt transaction. Never register a source or grant permission.
create or replace function app.store_research_leads(p_day date,p_leads jsonb) returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare item jsonb; link text; host text;
begin
  if jsonb_typeof(p_leads) is distinct from 'array' then
    raise exception 'Expected a lead array' using errcode='22023';
  end if;
  if jsonb_array_length(p_leads)>10 then raise exception 'Too many leads' using errcode='22023'; end if;
  for item in select value from jsonb_array_elements(p_leads) loop
    link:=item->>'url';
    host:=app.url_host(link);
    if jsonb_typeof(item)<>'object' or jsonb_typeof(item->'title') is distinct from 'string'
       or jsonb_typeof(item->'url') is distinct from 'string' or jsonb_typeof(item->'evidence') is distinct from 'string'
       or item - array['title','url','evidence'] <> '{}'::jsonb
       or length(item->>'title') not between 1 and 200 or length(item->>'evidence') not between 1 and 600
       or btrim(item->>'title')='' or btrim(item->>'evidence')=''
       or (item->>'title') ~ '[[:cntrl:]]' or (item->>'evidence') ~ '[[:cntrl:]]'
       or not app.valid_https_url(link) or octet_length(link)>2000 or link ~ '#|%[01][0-9a-fA-F]|%7[fF]'
       or host is null or length(host)>253 or host !~ '[.][a-z]{2,63}$' or app.is_public_suffix(host)
       or host ~ '(^|[.])(devpost[.]com|localhost|local|internal|test|invalid|example|onion|home|lan|arpa)$' then
      raise exception 'Invalid research lead' using errcode='22023';
    end if;
    insert into app.research_lead(day,url,title,evidence)
      values(p_day,link,btrim(item->>'title'),btrim(item->>'evidence')) on conflict(url) do nothing;
  end loop;
end $$;

create or replace function app.submit_chatgpt_research(p_day date,p_leads jsonb) returns boolean
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare ts timestamp:=app.research_now();
begin
  if p_day is distinct from ts::date or ts::time<time '05:50' or ts::time>=time '06:30' then return false; end if;
  insert into app.research_run(day,provider) values(p_day,'chatgpt') on conflict(day) do nothing;
  if not found then return false; end if;
  perform app.store_research_leads(p_day,p_leads);
  return true;
end $$;

-- A missed day can be recovered once, without resetting the failed attempts,
-- charges or alert. An empty or wholly duplicate batch cannot clear a hold.
create or replace function app.recover_chatgpt_research(p_day date,p_leads jsonb) returns boolean
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare ts timestamp:=app.research_now();
begin
  if p_day is distinct from ts::date or ts::time<time '07:05' then return false; end if;
  perform 1 from app.research_run
    where day=p_day and held and provider is null and recovered_at is null
      and lease is null and claim_until is null and (next_at is null or next_at<=ts)
    for update;
  if not found or exists(select from app.research_lead where day=p_day) then return false; end if;
  perform app.store_research_leads(p_day,p_leads);
  if not exists(select from app.research_lead where day=p_day) then return false; end if;
  update app.research_run set provider='chatgpt',held=false,recovered_at=statement_timestamp()
    where day=p_day;
  return true;
end $$;
revoke all on function app.recover_chatgpt_research(date,jsonb) from public,anon,authenticated,service_role;

create or replace function public.staging_research_leads()
returns table(id bigint,title text,url text,evidence text,provider text,created_at timestamptz)
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode='42501'; end if;
  return query select l.id,l.title,l.url,l.evidence,r.provider,l.created_at
    from app.research_lead l join app.research_run r using(day)
    where not l.dismissed and l.day>app.research_now()::date-30 order by l.id desc;
end $$;

create or replace function public.dismiss_research_lead(p_id bigint) returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode='42501'; end if;
  update app.research_lead set dismissed=true where id=p_id and not dismissed;
  return found;
end $$;

create or replace function app.hold_research(p_day date) returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  update app.research_run set held=true,lease=null,claim_until=null
    where day=p_day and provider is null and not held
      and (attempts=3 or app.research_now() >= p_day + time '07:00');
  if found and to_regclass('app.scholarship_job') is not null then
    insert into app.scholarship_job(job_key,kind,summary)
      values('research:'||p_day,'alert','Daily research did not finish. Check staging research status.')
      on conflict(job_key) do nothing;
  end if;
end $$;

-- Count dispatches, including network failures before the worker takes its lease.
create or replace function app.enqueue_research_tick() returns bigint
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare ts timestamp:=app.research_now(); token text; rid bigint;
begin
  if ts::time<time '06:30' or ts::time>=time '08:00' then return null; end if;
  insert into app.research_run(day) values(ts::date) on conflict(day) do nothing;
  -- Late ticks only settle missed or expired work. A delayed live lease can still finish.
  if ts::time>=time '07:00' then
    if exists(select from app.research_run where day=ts::date and (next_at is null or next_at<=ts)) then
      perform app.hold_research(ts::date);
    end if;
    return null;
  end if;
  update app.research_run set attempts=attempts+1,lease=null,
    claim_until=ts+interval '1 minute',next_at=ts+interval '4 minutes'
    where day=ts::date and provider is null and not held and attempts<3 and (next_at is null or next_at<=ts);
  if not found then
    if exists(select from app.research_run where day=ts::date and next_at<=ts and attempts=3) then
      perform app.hold_research(ts::date);
    end if;
    return null;
  end if;
  token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  select net.http_post(url:='https://gucafmihsysrqftdeico.supabase.co/functions/v1/automation/research',
    headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),
    body:='{}'::jsonb,timeout_milliseconds:=55000) into strict rid;
  insert into app.dispatch_ticket values
    ('research:'||encode(sha256(convert_to(token,'UTF8')),'hex'),clock_timestamp()+interval '60 seconds',rid);
  return rid;
end $$;

create or replace function public.take_research_run() returns uuid
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare ts timestamp:=app.research_now(); result uuid;
begin
  update app.research_run set lease=gen_random_uuid(),claim_until=null,next_at=ts+interval '3 minutes'
    where day=ts::date and claim_until>ts and provider is null and not held returning lease into result;
  return result;
end $$;

-- Charge before I/O, never refund unknown outcomes. Only today's row can spend and its lock
-- serializes both free quotas and the monthly paid cap. Unknown providers and units fail closed.
create or replace function public.reserve_research(p_lease uuid,p_provider text,p_units int,p_budget_micros int)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare ts timestamp:=app.research_now(); r app.research_run;
begin
  select * into r from app.research_run where day=ts::date and lease=p_lease and next_at>ts for update;
  if not found then return false; end if;
  if p_provider='tavily' and p_units=1 and r.tavily<3 then
    update app.research_run set tavily=tavily+1,search_lease=p_lease where day=r.day;
  elsif p_provider='firecrawl' and p_units=2 and r.firecrawl<=4 then
    update app.research_run set firecrawl=firecrawl+2,search_lease=p_lease where day=r.day;
  elsif p_provider='gemini' and p_units=1 and r.gemini<3 then
    update app.research_run set gemini=gemini+1 where day=r.day;
  elsif p_provider='deepseek' and p_units=3200 and r.paid_micros<9600
    and p_budget_micros between 1 and 2000000
    and (select sum(paid_micros) from app.research_run where day between date_trunc('month',ts)::date and r.day)
      +p_units<=p_budget_micros then
    update app.research_run set paid_micros=paid_micros+p_units where day=r.day;
  else return false;
  end if;
  return true;
end $$;

create or replace function public.finish_research_run(p_lease uuid,p_provider text,p_leads jsonb) returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare ts timestamp:=app.research_now();
begin
  if p_provider not in ('deepseek','gemini','search') then return false; end if;
  -- A deterministic match is a private lead, never permission or evidence.
  -- Charges made by an expired lease cannot authorise its replacement.
  if p_provider='search' and p_leads is distinct from '[]'::jsonb then
    if jsonb_typeof(p_leads) is distinct from 'array' then return false; end if;
    if jsonb_array_length(p_leads)>3 or not exists(select from app.research_run
        where day=ts::date and lease=p_lease and search_lease=p_lease and next_at>ts)
      or exists(select from jsonb_array_elements(p_leads) as leads(item)
        where not app.intake_url(item->>'url') or item->>'url' !~ '^https://[^/]+/[^/]'
          or app.is_secondary_url(item->>'url') or length(btrim(item->>'evidence'))<16)
      then return false; end if;
  end if;
  update app.research_run set lease=null,search_lease=null,provider=p_provider
    where day=ts::date and lease=p_lease and next_at>ts;
  if not found then return false; end if;
  if p_provider is null then perform app.hold_research(ts::date);
  else perform app.store_research_leads(ts::date,p_leads); end if;
  return true;
end $$;

create or replace function app.research_status() returns jsonb
language sql stable set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('day',d,'provider',r.provider,'attempts',coalesce(r.attempts,0),
    'held',coalesce(r.held,false),'pending',(select count(*) from app.research_lead where not dismissed and day>d-30),
    'monthly_micros',(select coalesce(sum(paid_micros),0) from app.research_run
      where day between date_trunc('month',d::timestamp)::date and d))
    || case when r.recovered_at is null then '{}'::jsonb else jsonb_build_object('recovered_at',r.recovered_at) end
  from (select app.research_now()::date as d) today left join app.research_run r on r.day=d
$$;

-- Staff can distinguish a successful empty run from missing credentials or an outage.
create or replace function public.staging_research_status() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not app.is_staff() then raise exception 'GB020 staff only' using errcode='42501'; end if;
  return app.research_status() - 'monthly_micros' - 'pending';
end $$;

create or replace function app.prune_research() returns void
language sql set search_path=pg_catalog,pg_temp as $$
  delete from app.research_lead where day<=app.research_now()::date-30;
  delete from app.research_run where day<=app.research_now()::date-32;
$$;
revoke all on function app.research_now(),app.store_research_leads(date,jsonb),app.submit_chatgpt_research(date,jsonb),
  app.hold_research(date),app.enqueue_research_tick(),app.research_status(),app.prune_research()
  from public,anon,authenticated,service_role;
revoke all on function public.staging_research_leads(),public.staging_research_status(),public.dismiss_research_lead(bigint),
  public.take_research_run(),public.reserve_research(uuid,text,int,int),public.finish_research_run(uuid,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.staging_research_leads(),public.staging_research_status(),public.dismiss_research_lead(bigint) to authenticated;
grant execute on function public.take_research_run(),public.reserve_research(uuid,text,int,int),
  public.finish_research_run(uuid,text,jsonb) to service_role;
select cron.schedule('research-prune','15 23 * * *','select app.prune_research()');
notify pgrst,'reload schema';
