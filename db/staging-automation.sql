-- Opt-in staging installer. Requires staging-dispatch, staging-operations and 0044.
-- The scheduler never receives the bot token or a reusable database credential.
do $$ begin
  if to_regclass('app.dispatch_ticket') is null or to_regclass('app.operation_incident') is null
     or to_regclass('app.cycle_review') is null then raise exception 'Install staging prerequisites first'; end if;
end $$;

create table if not exists app.scholarship_job (
  id bigint generated always as identity primary key,
  job_key text not null unique,
  kind text not null,
  target uuid,
  summary text check(length(summary)<=220),
  attempts int not null default 0,
  next_at timestamptz not null default now(),
  lease uuid,
  finished_at timestamptz,
  failed boolean not null default false,
  created_at timestamptz not null default now()
);
alter table app.scholarship_job drop constraint if exists scholarship_job_kind_check,
  add constraint scholarship_job_kind_check check (kind in ('scan','card','alert','review','live_notice','feedback_menu'));
select app.install_feedback_notices();
create index if not exists scholarship_ready on app.scholarship_job(next_at,id) where finished_at is null;
create table if not exists app.ai_allowance (day date primary key, calls int not null check(calls between 0 and 6));
alter table app.scholarship_job enable row level security;
alter table app.ai_allowance enable row level security;
revoke all on app.scholarship_job,app.ai_allowance from public,anon,authenticated,service_role;

create or replace function public.reserve_scholarship_ai() returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  insert into app.ai_allowance values ((now() at time zone 'UTC')::date,1)
    on conflict(day) do update set calls=app.ai_allowance.calls+1 where app.ai_allowance.calls<6;
  return found;
end $$;

create or replace function app.plan_scholarship_jobs() returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  -- Never store page bodies, Telegram payloads or provider response text.
  delete from app.ai_allowance where day<current_date-7;
  delete from app.scholarship_job where finished_at<now()-interval '14 days';
  delete from app.direct_email_charge where charged_at<now()-interval '2 days';
  update app.scholarship_candidate set status='stale',nonce_hash=null,decided_at=now()
    where status in ('pending','review') and created_at<now()-interval '24 hours';
  delete from app.scholarship_candidate where status='stale' and decided_at<now()-interval '14 days';
  update app.scholarship_job set finished_at=now(),failed=true,lease=null
    where attempts>=4 and finished_at is null and next_at<=now();
  insert into app.scholarship_job(job_key,kind,target)
    select 'scan:'||s.id||':'||(now() at time zone 'UTC')::date,'scan',s.id
    from public.scholarship_sources() s
    where pg_database_size(current_database())<400*1024*1024 and not exists(select from app.scholarship_job j where j.kind='scan' and j.target=s.id and j.finished_at is null)
    on conflict(job_key) do nothing;
  insert into app.scholarship_job(job_key,kind,target)
    select 'card:'||c.id,'card',c.id from app.scholarship_candidate c
    where c.status in ('pending','review') and not exists (select from app.telegram_intake i where i.candidate_id=c.id)
    on conflict(job_key) do nothing;
  insert into app.scholarship_job(job_key,kind,summary)
    select 'failure:'||j.id,'alert',case when j.kind='scan' then 'Source check failed after four attempts.'
      when j.kind in ('review','live_notice') then coalesce(j.summary,'Telegram review delivery failed after four attempts.')
      else 'Candidate notification failed after four attempts.' end
    from app.scholarship_job j where j.failed and j.kind<>'alert' on conflict(job_key) do nothing;
  insert into app.scholarship_job(job_key,kind,summary)
    select 'ops:'||i.id,'alert',left(i.title,220) from app.operation_incident i
      where i.resolved_at is null on conflict(job_key) do nothing;
  update app.scholarship_job j set finished_at=now(),lease=null
    where j.finished_at is null and (
      (j.kind='scan' and not exists(select from public.scholarship_sources() s where s.id=j.target)) or
      (j.kind='card' and not exists(select from app.scholarship_candidate c where c.id=j.target
        and c.status in ('pending','review'))) or
      (j.job_key like 'ops:%' and not exists(select from app.operation_incident i
        where 'ops:'||i.id=j.job_key and i.resolved_at is null)));
end $$;

-- Only an operator can request a batch. A rerun cannot turn an informational
-- card into a publication request or invalidate buttons already delivered.
create or replace function app.queue_cycle_review(p_cycle uuid,p_prompt text,p_batch text) returns boolean
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare k text:='review:'||p_batch||':'||p_cycle; review_id uuid;
begin
  if p_batch is null or p_batch !~ '^[a-z0-9-]{1,48}$' or length(btrim(coalesce(p_prompt,''))) not between 1 and 220
    then raise exception 'Invalid review batch or prompt'; end if;
  perform 1 from public.cycle where id=p_cycle for update;
  if not found or exists(select from app.scholarship_job where job_key=k) then return false; end if;
  if exists(select from public.v_public_cycle where cycle_id=p_cycle) then
    insert into app.scholarship_job(job_key,kind,target) values(k,'live_notice',p_cycle);
  else
    review_id:=(app.prepare_cycle_review(p_cycle)->>'id')::uuid;
    if review_id is null or exists(select from app.scholarship_job where kind='review' and target=review_id and not failed)
      then return false; end if;
    update app.cycle_review set prompt=btrim(p_prompt),nonce_hash=null where id=review_id and status='pending';
    if not found then return false; end if;
    insert into app.scholarship_job(job_key,kind,target) values(k,'review',review_id);
  end if;
  return true;
end $$;
revoke all on function app.queue_cycle_review(uuid,text,text) from public,anon,authenticated,service_role;

create or replace function public.take_scholarship_job(p_chat_hash text,p_nonce_hash text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare j app.scholarship_job; payload jsonb;
begin
  if not coalesce(app.scholarship_admin_active(p_chat_hash),false) or coalesce(p_nonce_hash,'')!~'^[a-f0-9]{64}$' then
    raise exception 'Unpaired administrator' using errcode='42501';
  end if;
  select * into j from app.scholarship_job where finished_at is null and attempts<4 and next_at<=now()
    order by (kind='alert') desc,next_at,id limit 1 for update skip locked;
  if not found then return null; end if;
  if j.kind='feedback_menu' then
    payload:='{}'::jsonb;
  elsif j.kind='review' then
    update app.cycle_review r set nonce_hash=p_nonce_hash
      where r.id=j.target and r.status='pending' and r.expires_at>now()
        and exists(select from app.scholarship_admin where chat_hash=p_chat_hash and admin_id=r.admin_id)
      returning app.cycle_review_card(r.id) into payload;
  elsif j.kind='live_notice' then
    select jsonb_build_object('title',doc->>'programme_name','official_url',doc->>'official_url',
      'slug',programme_slug,'cycle_id',cycle_id) into payload
      from public.v_public_cycle where cycle_id=j.target;
  elsif j.kind='card' then
    update app.scholarship_candidate c set nonce_hash=p_nonce_hash where c.id=j.target
      and c.status in ('pending','review') and c.created_at>=now()-interval '24 hours'
      and exists(select from public.scholarship_sources() s where s.id=c.source_id)
      returning jsonb_build_object('id',c.id,'candidate',c.candidate,'status',c.status) into payload;
  elsif j.kind='scan' then
    select to_jsonb(s)||jsonb_build_object('kind',src.kind) into payload
      from public.scholarship_sources() s join public.source src on src.id=s.id where s.id=j.target;
  else payload:=to_jsonb(j.summary); end if;
  if payload is null then
    update app.scholarship_job set finished_at=now(),lease=null,failed=j.kind in ('review','live_notice'),
      summary=case when j.kind in ('review','live_notice') then 'Review changed before delivery. Queue the current listing again.' end
      where id=j.id;
    return null;
  end if;
  update app.scholarship_job set attempts=attempts+1,lease=gen_random_uuid(),next_at=now()+interval '3 minutes'
    where id=j.id returning * into j;
  return jsonb_build_object('id',j.id,'lease',j.lease,'kind',j.kind,'payload',payload);
end $$;

create or replace function public.finish_scholarship_job(p_id bigint,p_lease uuid,p_ok boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  update app.scholarship_job set lease=null,
    finished_at=case when p_ok or attempts>=4 then now() end,
    failed=not coalesce(p_ok,false) and attempts>=4,
    next_at=now()+make_interval(mins=>5*(1<<(attempts-1)))
    where id=p_id and lease=p_lease and next_at>now() and finished_at is null;
  return found;
end $$;

create or replace function app.scholarship_healthy() returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select pg_database_size(current_database())<400*1024*1024
    and exists(select from cron.job j join cron.job_run_details d using(jobid)
      where j.jobname='scholarship-automation' and j.active and d.status='succeeded' and d.end_time>now()-interval '16 minutes')
    and not exists(select from app.scholarship_job j where
      (j.finished_at is null and j.next_at < now()-interval '25 minutes')
      or (j.kind='alert' and j.failed and j.finished_at>now()-interval '24 hours'))
$$;
revoke all on function app.scholarship_healthy() from public,anon,authenticated,service_role;

create or replace function app.enqueue_scholarship_tick() returns bigint
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare token text; rid bigint;
begin
  if not pg_try_advisory_xact_lock(7626,2) then return null; end if;
  perform app.plan_scholarship_jobs();
  if not exists(select from app.scholarship_job where finished_at is null and next_at<=now()) then return null; end if;
  token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  select net.http_post(url:='https://gucafmihsysrqftdeico.supabase.co/functions/v1/automation/tick',
    headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),
    body:='{}'::jsonb,timeout_milliseconds:=55000) into strict rid;
  insert into app.dispatch_ticket values
    ('scholarship:'||encode(sha256(convert_to(token,'UTF8')),'hex'),clock_timestamp()+interval '60 seconds',rid);
  return rid;
end $$;
revoke all on function app.plan_scholarship_jobs(),app.enqueue_scholarship_tick() from public,anon,authenticated,service_role;
revoke all on function public.take_scholarship_job(text,text),public.finish_scholarship_job(bigint,uuid,boolean),
  public.reserve_scholarship_ai() from public,anon,authenticated;
grant execute on function public.take_scholarship_job(text,text),public.finish_scholarship_job(bigint,uuid,boolean),
  public.reserve_scholarship_ai() to service_role;
select cron.schedule('scholarship-automation','3-58/5 * * * *','select app.enqueue_scholarship_tick()');

-- Only approved public snapshots drive the expiry warning. A draft edit cannot
-- postpone it. No source text, applicant data or approval buttons leave the DB.
create or replace function app.queue_review_reminder() returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare d date:=(now() at time zone 'Africa/Lagos')::date; leads int:=0; due int;
begin
  if not exists(select from cron.job where jobname='scholarship-automation' and active) then return; end if;
  if to_regclass('app.research_lead') is not null then
    select count(*) into leads from app.research_lead
      where not dismissed and created_at>now()-interval '24 hours' and created_at<=now();
  end if;
  select count(*) into due from public.v_public_cycle
    where status='published' and doc->>'open_when_checked'='true'
      and (doc->>'last_checked_at')::timestamptz>now()-interval '168 hours'
      and (doc->>'last_checked_at')::timestamptz<=now()-interval '120 hours';
  if leads=0 and due=0 then return; end if;
  insert into app.scholarship_job(job_key,kind,summary)
    values('review-reminder:'||d,'alert',concat_ws(E'\n',
      case when leads>0 then leads||' new research '||case when leads=1 then 'lead' else 'leads' end||
        ' to review. https://grantbase-staging.pages.dev/admin?queue=research' end,
      case when due>0 then due||' '||case when due=1 then 'registration needs' else 'registrations need' end||
        ' a fresh check within 48 hours to stay visible.' end))
    on conflict(job_key) do nothing;
end $$;
revoke all on function app.queue_review_reminder() from public,anon,authenticated,service_role;
select cron.schedule('staging-review-reminder','10 6 * * *','select app.queue_review_reminder()');
notify pgrst,'reload schema';
