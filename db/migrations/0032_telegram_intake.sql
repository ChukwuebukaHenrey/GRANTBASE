-- Private, opt-in Telegram intake. No chat text, private IDs, page bodies or
-- unregistered URLs are retained. A worker cannot confer collection permission.
create table app.telegram_intake (
  id uuid primary key default gen_random_uuid(),
  chat_hash text not null check(chat_hash ~ '^[0-9a-f]{64}$'),
  update_id bigint not null check(update_id>=0),
  position int not null check(position between 1 and 5),
  sent_at timestamptz not null,
  link text,
  candidate_id uuid unique references app.scholarship_candidate(id) on delete set null,
  version_id bigint references public.publication_version(id),
  status text not null check(status in ('queued','held','duplicate','tracking')),
  reason text check(length(reason)<=200 and reason !~ '[[:cntrl:]]'),
  acknowledged boolean not null default false,
  notified text,
  task text,
  attempts int not null default 0 check(attempts between 0 and 3),
  next_at timestamptz not null default now(),
  lease uuid,
  unique(chat_hash,update_id,position)
);
alter table app.telegram_intake enable row level security;
revoke all on app.telegram_intake from public,anon,authenticated,service_role;
create index telegram_intake_retention on app.telegram_intake(sent_at);
create index telegram_intake_recent on app.telegram_intake(chat_hash,sent_at desc);

-- A direct intake must never get a second approval card from the older
-- scheduled scanner with less stringent document and route checks.
alter table app.scholarship_page add column requires_guide boolean not null default false;
create function app.enable_intake_page(p_source uuid) returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  perform app.enable_scholarship_page(p_source);
  update app.scholarship_page set requires_guide=true where source_id=p_source;
end $$;
revoke all on function app.enable_intake_page(uuid) from public,anon,authenticated,service_role;

create or replace function public.scholarship_sources()
returns table(id uuid,url text,organisation text,domain text)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select s.id,s.url,s.organisation,s.domain from app.scholarship_sources s
  where not exists(select from app.scholarship_page p where p.source_id=s.id and p.requires_guide)
  order by s.id
$$;

-- This RPC is extended by the separate, explicitly approved lead registry.
create function public.telegram_intake_sources()
returns table(id uuid,url text,organisation text,domain text,lead boolean,revision text)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select s.id,s.url,s.organisation,s.domain,false,s.revision from app.scholarship_sources s
  join app.scholarship_page p on p.source_id=s.id and p.requires_guide
$$;

create function public.queue_telegram_intake(p_chat_hash text,p_update_id bigint,p_sent_at bigint,p_links text[])
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare sent timestamptz:=to_timestamp(p_sent_at); u text; idx int:=0; accepted int:=0; state text;
begin
  if not app.scholarship_admin_active(p_chat_hash) then return null; end if;
  if (p_update_id>=0 and sent between now()-interval '24 hours' and now()+interval '1 minute'
      and array_ndims(p_links)=1 and cardinality(p_links) between 1 and 5) is not true then
    return '{"status":"invalid"}';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_chat_hash,32));
  if exists(select from app.telegram_intake where chat_hash=p_chat_hash and update_id=p_update_id) then
    if exists(select from app.telegram_intake where chat_hash=p_chat_hash and update_id=p_update_id and not acknowledged) then
      return '{"status":"retry_ack"}';
    end if;
    return '{"status":"replay"}';
  end if;
  -- Bound intake history and load independently of the daily research budget.
  delete from app.telegram_intake where sent_at<now()-interval '14 days';
  if pg_database_size(current_database())>=400*1024*1024 or
    (select count(*) from app.telegram_intake where sent_at>now()-interval '1 day')+cardinality(p_links)>100 then
    return '{"status":"limit"}';
  end if;
  foreach u in array p_links loop
    idx:=idx+1;
    if not app.valid_https_url(u) or octet_length(u)>2000 or u ~ '#' or
       not exists(select from public.telegram_intake_sources() s where s.url=u) then
      state:='held'; u:=null;
    elsif exists(select from app.telegram_intake i where i.chat_hash=p_chat_hash and i.link=u
        and i.sent_at>now()-interval '24 hours' and i.status in ('queued','tracking'))
      or exists(select from public.cycle c where c.status in ('draft','in_review','published','quarantined')
         and app.link_key(c.official_url)=app.link_key(u)) then
      state:='duplicate';
    else state:='queued'; accepted:=accepted+1; end if;
    insert into app.telegram_intake(chat_hash,update_id,position,sent_at,link,status,reason)
      values (p_chat_hash,p_update_id,idx,sent,u,state,
        case when state='held' then 'No permission to read this exact page. Check the link or review it manually.' end);
  end loop;
  return jsonb_build_object('status','accepted','queued',accepted);
end $$;

-- Telegram can retry a failed acknowledgement without creating more work.
create function public.acknowledge_telegram_intake(p_chat_hash text,p_update_id bigint) returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not app.scholarship_admin_active(p_chat_hash) then return false; end if;
  update app.telegram_intake set acknowledged=true where chat_hash=p_chat_hash and update_id=p_update_id;
  return found;
end $$;

-- The normal decision RPC is the sole approval channel. Bind its immutable
-- release number in the same transaction, before a later version can appear.
create function app.telegram_decision() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  update app.telegram_intake set version_id=case when new.status='published' then
      (select max(id) from public.publication_version where cycle_id=new.cycle_id) end,
    lease=null,next_at=now(),attempts=0,task=null where candidate_id=new.id;
  return new;
end $$;
create trigger telegram_decision after update of status on app.scholarship_candidate
  for each row when (old.status is distinct from new.status) execute function app.telegram_decision();

-- A publication receipt is different from a verified deployment. Only the
-- latest still-visible version checked by the release verifier gets a URL.
create view app.telegram_progress as
  select i.*,c.candidate->>'title' as title,c.candidate,v.verified_live_at,
    case when i.status<>'tracking' then i.status
      when c.status='published' then
        case when p.status is distinct from 'published' or p.version_id is distinct from i.version_id
               or exists(select from public.edge_blocklist b where b.cycle_id=c.cycle_id) then 'unavailable'
             when v.build_status='live' and v.verified_live_at>=v.approved_at then 'live'
             when v.build_status='failed' then 'mismatch'
             when now()>=i.sent_at+interval '3 minutes' then 'delayed' else 'building' end
      when c.status='rejected' then 'rejected'
      when c.status in ('pending','review') and c.created_at>now()-interval '24 hours'
           and exists(select from app.scholarship_sources s where s.id=c.source_id and s.revision=c.source_revision)
         then c.status
      else 'stale' end as state,
    '/p/'||p.programme_slug||'/'||p.cycle_id as path
  from app.telegram_intake i left join app.scholarship_candidate c on c.id=i.candidate_id
  left join public.publication_version v on v.id=i.version_id and v.cycle_id=c.cycle_id
  left join public.v_public_cycle p on p.cycle_id=v.cycle_id;

create function app.telegram_summary(r app.telegram_progress) returns jsonb
language sql stable set search_path=pg_catalog,pg_temp as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'position',r.position,'ref',left(r.id::text,8),'title',left(r.title,100),
    'state',r.state,'reason',r.reason,
    'path',case when r.state='live' then r.path end,
    'seconds',case when r.state='live' then ceil(extract(epoch from r.verified_live_at-r.sent_at)) end))
$$;

create function public.telegram_intake_status(p_chat_hash text) returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select case when app.scholarship_admin_active(p_chat_hash) then coalesce(
    (select jsonb_agg(app.telegram_summary(r)) from
      (select * from app.telegram_progress where chat_hash=p_chat_hash
        order by sent_at desc,update_id desc,position limit 5) r),'[]'::jsonb) end
$$;

create view app.telegram_due as
  select * from app.telegram_progress where notified is distinct from state and next_at<=now()
    and sent_at>now()-interval '14 days' and (task is distinct from state or attempts<3 or state='queued')
    and app.scholarship_admin_active(chat_hash);
create function app.telegram_intake_due() returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select from app.telegram_due)
$$;

-- Lease one inspection, card or private notice. A crashed worker can be
-- replaced. Reissuing a card rotates its nonce, invalidating the old buttons.
create function public.take_telegram_intake(p_chat_hash text,p_nonce_hash text,p_id uuid default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare r app.telegram_progress; key uuid:=gen_random_uuid(); payload jsonb; kind text;
begin
  if not app.scholarship_admin_active(p_chat_hash) or coalesce(p_nonce_hash,'')!~'^[0-9a-f]{64}$' then
    raise exception 'Unpaired administrator' using errcode='42501';
  end if;
  select d.* into r from app.telegram_due d join app.telegram_intake i on i.id=d.id
    where d.chat_hash=p_chat_hash and (p_id is null or d.id=p_id)
    order by (d.state='live') desc,d.next_at,d.sent_at,d.position limit 1 for update of i skip locked;
  if not found then return null; end if;
  if r.state='queued' and r.attempts>=3 then
    update app.telegram_intake set status='held',reason='Source check failed three times. Retry later.'
      where id=r.id;
    select * into r from app.telegram_progress where id=r.id;
  end if;
  if r.state='queued' then
    kind:='inspect'; payload:=jsonb_build_object('url',r.link,'position',r.position);
  elsif r.state in ('pending','review') then
    kind:='card';
    update app.scholarship_candidate set nonce_hash=p_nonce_hash
      where id=r.candidate_id and status=r.state;
    if not found then return null; end if;
    payload:=jsonb_build_object('id',r.candidate_id,'candidate',r.candidate,'status',r.state,'position',r.position);
  else kind:='notice'; payload:=app.telegram_summary(r); end if;
  update app.telegram_intake set lease=key,next_at=now()+interval '45 seconds',
    attempts=case when task=r.state then attempts+1 else 1 end,task=r.state where id=r.id;
  return jsonb_build_object('id',r.id,'lease',key,'kind',kind,'payload',payload);
end $$;

-- No guide is safe by default. Migration 0033 installs the full validator.
create function app.intake_issue(p jsonb) returns text language sql immutable
set search_path=pg_catalog,pg_temp as $$
  select 'The application guide checker is not installed.'::text
$$;

create function public.stage_telegram_intake(p_chat_hash text,p_id uuid,p_lease uuid,
  p_source uuid,p_revision text,p_candidate jsonb) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare i app.telegram_intake; outcome text; issue text; candidate uuid; link text:=p_candidate->>'url';
begin
  if not app.scholarship_admin_active(p_chat_hash) then return 'denied'; end if;
  select * into i from app.telegram_intake where id=p_id and chat_hash=p_chat_hash and lease=p_lease
    and status='queued' and next_at>now() for update;
  if not found then return 'denied'; end if;
  perform 1 from public.source s join public.organisation o on o.id=s.organisation_id
    where s.id=p_source and s.kind='official_page' for share of s,o;
  perform 1 from app.scholarship_page where source_id=p_source for share;
  -- The initial page can be a lead. Only the exact authorised official page
  -- may supply facts. Reject permission or registry changes during the read.
  issue:=app.intake_issue(p_candidate);
  if issue is not null or jsonb_typeof(p_candidate->'guide') is distinct from 'object' then
    outcome:='guide';
  elsif p_candidate->>'original_url' is distinct from i.link
     or not exists(select from public.telegram_intake_sources() s where s.url=i.link and (s.lead or s.id=p_source))
     or not exists(select from app.scholarship_sources s where s.id=p_source and s.revision=p_revision and s.url=link) then
    outcome:='permission';
  else
    outcome:=public.ingest_scholarship(p_source,p_candidate);
    if outcome in ('pending','review') then
      select id into strict candidate from app.scholarship_candidate where source_id=p_source and
        intake=app.sha256_hex(app.link_key(link)||'|'||coalesce(p_candidate->>'deadline_on',''))
        and status in ('review','pending') and source_revision=p_revision;
    end if;
  end if;
  update app.telegram_intake set
    status=case when candidate is not null then 'tracking' when outcome='duplicate' then 'duplicate' else 'held' end,
    candidate_id=candidate,lease=null,task=null,attempts=0,next_at=now(),
    reason=case when outcome='permission' then 'The registered page or permission changed. Recheck the source.'
      when outcome='guide' then left(coalesce(issue,'The official application steps need verification.'),200)
      when candidate is null and outcome<>'duplicate' then 'The official facts did not pass editorial checks.' end
    where id=i.id;
  return outcome;
end $$;

-- A receipt cannot advance a different worker's lease or assert publication.
-- p_reason is supplied only for safe, final source holds from the inspector.
create function public.finish_telegram_intake(p_chat_hash text,p_id uuid,p_lease uuid,p_ok boolean,p_reason text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not app.scholarship_admin_active(p_chat_hash) then return false; end if;
  update app.telegram_intake set lease=null,
    next_at=case when p_ok then now() else now()+make_interval(secs=>attempts*10) end,
    status=case when p_ok and task='queued' then 'held' else status end,
    reason=case when p_ok and task='queued' then p_reason else reason end,
    notified=case when p_ok and task<>'queued' then task else notified end
    where id=p_id and chat_hash=p_chat_hash and lease=p_lease and next_at>now()
      and (not p_ok or (task='queued' and length(trim(p_reason))>0) or (task<>'queued' and p_reason is null));
  return found;
end $$;

revoke all on app.telegram_progress,app.telegram_due from public,anon,authenticated,service_role;
revoke all on function app.intake_issue(jsonb),app.telegram_decision(),app.telegram_summary(app.telegram_progress),
  app.telegram_intake_due(),public.telegram_intake_sources(),public.queue_telegram_intake(text,bigint,bigint,text[]),
  public.acknowledge_telegram_intake(text,bigint),public.telegram_intake_status(text),public.take_telegram_intake(text,text,uuid),
  public.stage_telegram_intake(text,uuid,uuid,uuid,text,jsonb),public.finish_telegram_intake(text,uuid,uuid,boolean,text)
  from public,anon,authenticated,service_role;
grant execute on function public.telegram_intake_sources(),public.queue_telegram_intake(text,bigint,bigint,text[]),
  public.acknowledge_telegram_intake(text,bigint),public.telegram_intake_status(text),public.take_telegram_intake(text,text,uuid),
  public.stage_telegram_intake(text,uuid,uuid,uuid,text,jsonb),public.finish_telegram_intake(text,uuid,uuid,boolean,text)
  to service_role;
notify pgrst,'reload schema';
