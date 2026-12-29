-- Private Telegram source review. The original exact-URL API remains available to
-- the editorial workflow. Chat grants never turn on the daily page scanner.
create table app.intake_scope (
  id uuid primary key default gen_random_uuid(),
  -- Keep the reviewed scope attached to its pages after staff departure.
  -- A missing actor can never satisfy the admin binding or be reactivated.
  actor uuid references public.staff(user_id) on delete set null,
  host text not null,
  boundary text not null,
  folder boolean not null,
  lead boolean not null,
  organisation text not null check(length(organisation) between 3 and 120),
  terms text not null,
  agreement text check(agreement ~ '^[A-Z0-9-]{4,32}$'),
  policy_hash text not null check(policy_hash ~ '^[a-f0-9]{64}$'),
  approved_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '30 days',
  revoked_at timestamptz,
  check(expires_at>approved_at and expires_at<=approved_at+interval '30 days')
);
create index intake_scope_host on app.intake_scope(host,actor) where revoked_at is null;
create table app.intake_page (
  source_id uuid primary key references public.source(id) on delete cascade,
  scope_id uuid not null references app.intake_scope(id) on delete restrict,
  revision text not null
);
create table app.intake_work (
  id uuid primary key references app.telegram_intake(id) on delete cascade,
  target text not null,
  request jsonb,
  offer jsonb,
  nonce_hash text,
  scope_id uuid references app.intake_scope(id),
  lead_scope uuid references app.intake_scope(id),
  corrections jsonb not null default '[]',
  fingerprint text,
  page_hash text,
  last_command bigint not null default -1
);
alter table app.intake_scope enable row level security;
alter table app.intake_page enable row level security;
alter table app.intake_work enable row level security;
revoke all on app.intake_scope,app.intake_page,app.intake_work from public,anon,authenticated,service_role;

create function app.intake_url(u text) returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(length(u)<=1000 and app.valid_https_url(u)
    and u ~ '^https://([a-z0-9][a-z0-9-]*[.])+[a-z]{2,}(/[A-Za-z0-9_~.-]+)*/?$'
    and u !~ '/[.]{1,2}(/|$)'
    and not exists(select from string_to_table(regexp_replace(u,'^https://[^/]+',''),'/') as parts(part)
      where part ~* '^(access[-_]?token|session|password|reset[-_]?password|secret|private|oauth|magic[-_]?link)$'
      or (length(part)>=48 and (length(part)>180 or part !~ '^[a-z]{2,20}(-([a-z]{1,20}|[0-9]{1,6})){3,30}$')))
    and app.url_host(u) !~ '(^|[.])(devpost[.]com|campusfrance[.]org|worldphoto[.]org|local|corp|intranet|internal|localhost|invalid|home|test|lan|onion|arpa|example)$'
    and not app.is_shared_host(app.url_host(u)) and not app.is_public_suffix(app.site_host(app.url_host(u)))
    and not exists(select from public.source s where lower(s.url)=lower(u)
      and (not s.active or s.permission_status in ('restricted','forbidden'))),false)
$$;

create function app.scope_for(u text,owner_id uuid) returns app.intake_scope
language sql stable set search_path=pg_catalog,pg_temp as $$
  select s.* from app.intake_scope s
  where actor=owner_id and s.host=app.url_host(u) and revoked_at is null and expires_at>now()
    and (case when folder then starts_with(u,boundary) else u=boundary end)
  order by length(boundary) desc,approved_at desc limit 1
$$;

-- Withdrawing a chat scope also removes its pages from the old exact registry.
alter function public.telegram_intake_sources() set schema app;
revoke all on function app.telegram_intake_sources() from public,anon,authenticated,service_role;
create function public.telegram_intake_sources()
returns table(id uuid,url text,organisation text,domain text,lead boolean,revision text)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select t.* from app.telegram_intake_sources() t
  left join app.intake_page p on p.source_id=t.id
  left join app.intake_scope s on s.id=p.scope_id
  where p.source_id is null or (s.revoked_at is null and s.expires_at>now() and p.revision=t.revision
    and exists(select from app.scholarship_admin a where a.admin_id=s.actor and app.scholarship_admin_active(a.chat_hash)))
$$;

-- A new message may request a fresh read after rejection or invalidation.
-- Keep the original decision, reason and digest for audit. Published intakes,
-- live cards, scanner rejections and Telegram update replays still deduplicate.
drop index app.scholarship_one_intake;
create unique index scholarship_one_intake on app.scholarship_candidate(intake)
  where status<>'stale' and not (status='rejected' and candidate ? 'guide');

create or replace function app.ingest_scholarship(p_source uuid,p_candidate jsonb) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare src app.scholarship_sources; link text:=p_candidate->>'url'; key text; state text; previous app.scholarship_candidate;
begin
  select * into src from app.scholarship_sources where id=p_source;
  if not found or (jsonb_typeof(p_candidate)='object' and octet_length(p_candidate::text)<=16384
    and length(link)<=2000 and app.valid_https_url(link) and app.host_allowed(link,src.domain,'{}')
    and not app.is_secondary_url(link) and link !~ '#' and app.url_host(link) !~ '(^|[.])devpost[.]com$'
    and jsonb_typeof(p_candidate->'flags')='array' and jsonb_typeof(p_candidate->'title')='string'
    and length(trim(p_candidate->>'title')) between 3 and 160) is not true then return 'denied'; end if;
  state:=case when app.scholarship_ready(p_candidate,src.organisation) then 'pending' else 'review' end;
  if state='review' and p_candidate->>'confidence'='high' then
    p_candidate:=p_candidate || jsonb_build_object('confidence','review','flags',p_candidate->'flags'||'["manual checks required"]'::jsonb);
  end if;
  key:=app.sha256_hex(app.link_key(link)||'|'||coalesce(p_candidate->>'deadline_on',''));
  perform pg_advisory_xact_lock(hashtextextended(key,29));
  select * into previous from app.scholarship_candidate where intake=key and status<>'stale'
    and not (status='rejected' and candidate ? 'guide' and p_candidate ? 'guide')
    order by created_at desc,id limit 1 for update;
  if found then
    if previous.status in ('published','rejected') or (previous.source_revision=src.revision and previous.candidate=p_candidate
       and previous.created_at>now()-interval '24 hours') then return 'duplicate'; end if;
    update app.scholarship_candidate set status='stale',nonce_hash=null,decided_at=now() where id=previous.id;
  end if;
  if exists(select from public.cycle c where app.link_key(c.official_url)=app.link_key(link)
        and (c.status in ('draft','in_review','published','quarantined') or c.deadline_on::text=p_candidate->>'deadline_on'))
    then return 'duplicate'; end if;
  insert into app.scholarship_candidate(source_id,source_revision,intake,candidate,status)
    values(p_source,src.revision,key,p_candidate,state);
  return state;
end $$;

create function app.intake_busy(owner_hash text,u text,skip_id uuid) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select from app.telegram_intake i left join app.scholarship_candidate c on c.id=i.candidate_id
    where i.chat_hash=owner_hash and i.id is distinct from skip_id and i.link=u
      and i.sent_at>now()-interval '24 hours'
      and (i.status='queued' or (i.status='tracking' and c.status not in ('rejected','stale'))))
    or exists(select from public.cycle c where c.status in ('draft','in_review','published','quarantined')
      and app.link_key(c.official_url)=app.link_key(u))
$$;
revoke all on function app.intake_busy(text,text,uuid) from public,anon,authenticated,service_role;

create or replace function public.queue_telegram_intake(p_chat_hash text,p_update_id bigint,p_sent_at bigint,p_links text[])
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
    elsif app.intake_busy(p_chat_hash,u,null) then
      state:='duplicate';
    else state:='queued'; accepted:=accepted+1; end if;
    insert into app.telegram_intake(chat_hash,update_id,position,sent_at,link,status,reason)
      values (p_chat_hash,p_update_id,idx,sent,u,state,
        case when state='held' then 'No permission to read this exact page. Check the link or review it manually.' end);
  end loop;
  return jsonb_build_object('status','accepted','queued',accepted);
end $$;

create function public.queue_owner_links(p_chat_hash text,p_update_id bigint,p_sent_at bigint,p_links text[])
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare receipt jsonb; i app.telegram_intake; u text; n int:=0;
begin
  if not app.scholarship_admin_active(p_chat_hash) then return null; end if;
  if exists(select from unnest(p_links) u0 where not app.intake_url(u0)) then return '{"status":"invalid"}'; end if;
  receipt:=public.queue_telegram_intake(p_chat_hash,p_update_id,p_sent_at,p_links);
  if receipt->>'status' is distinct from 'accepted' then return receipt; end if;
  for i in select * from app.telegram_intake where chat_hash=p_chat_hash and update_id=p_update_id order by position loop
    u:=p_links[i.position];
    if i.status='held' or (i.status='queued' and exists(select from app.intake_page p
      join public.source s on s.id=p.source_id where s.url=u)) then
      if app.intake_busy(p_chat_hash,u,i.id) then
        update app.telegram_intake set status='duplicate',reason=null where id=i.id;
        continue;
      end if;
      insert into app.intake_work(id,target) values(i.id,u);
      update app.telegram_intake set link=u,status='queued',reason=null where id=i.id;
    end if;
    if i.status<>'duplicate' then n:=n+1; end if;
  end loop;
  return receipt||jsonb_build_object('queued',n);
end $$;

-- Resolve a short reference only inside this owner's recent held requests.
create function public.request_intake_terms(p_chat_hash text,p_ref text,p_update bigint,p_role text,p_terms text,p_name text,p_agreement text default null)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare ticket uuid; dest text;
begin
  if not app.scholarship_admin_active(p_chat_hash) or p_ref !~ '^[a-f0-9]{8}$'
    or not app.intake_url(p_terms) or p_role not in ('official','lead') or length(p_name) not between 3 and 120
    or (p_agreement is not null and p_agreement !~ '^[A-Z0-9-]{4,32}$') or p_name ~ '[[:cntrl:]]' then return false; end if;
  begin
    select i.id,w.target into strict ticket,dest from app.telegram_intake i join app.intake_work w using(id)
      where chat_hash=p_chat_hash and left(i.id::text,8)=p_ref and i.status='held'
      and i.sent_at>now()-interval '24 hours' and w.last_command<p_update and i.candidate_id is null
      and (w.lead_scope is null or p_role='official') for update of i,w;
  exception when no_data_found or too_many_rows then return false; end;
  if dest=p_terms or app.url_host(dest)<>app.url_host(p_terms) then return false; end if;
  update app.intake_work set request=jsonb_strip_nulls(jsonb_build_object('terms',p_terms,'name',p_name,'lead',p_role='lead','agreement',p_agreement)),
    offer=null,nonce_hash=null,last_command=p_update where id=ticket;
  update app.telegram_intake set status='queued',lease=null,attempts=0,task=null,notified=null,next_at=now(),reason=null where id=ticket;
  return true;
end $$;

alter function public.take_telegram_intake(text,text,uuid) set schema app;
revoke all on function app.take_telegram_intake(text,text,uuid) from public,anon,authenticated,service_role;
create function public.take_telegram_intake(p_chat_hash text,p_nonce_hash text,p_id uuid default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare job jsonb; w app.intake_work; grant_row app.intake_scope; owner_id uuid; review jsonb;
begin
  job:=app.take_telegram_intake(p_chat_hash,p_nonce_hash,p_id);
  if job is null then return null; end if;
  select * into w from app.intake_work where id=(job->>'id')::uuid for update;
  if not found then return job; end if;
  if job->>'kind'='inspect' then
    select admin_id into owner_id from app.scholarship_admin where chat_hash=p_chat_hash;
    grant_row:=app.scope_for(w.target,owner_id);
    if w.lead_scope is not null and grant_row.lead then grant_row:=null; end if;
    review:=jsonb_strip_nulls(jsonb_build_object('target',w.target,'request',w.request,
      'scope',case when grant_row.id is not null then jsonb_build_object('id',grant_row.id,'lead',grant_row.lead,
        'terms',grant_row.terms,'hash',grant_row.policy_hash,'agreement',grant_row.agreement,'name',grant_row.organisation) end,
      'corrections',w.corrections,'fingerprint',w.fingerprint));
  elsif job#>>'{payload,state}'='held' and w.offer is not null then
    update app.intake_work set nonce_hash=p_nonce_hash where id=w.id;
    review:=w.offer||jsonb_build_object('target',w.target);
  else return job; end if;
  return jsonb_set(job,'{payload,review}',review);
end $$;

-- Source and correction cards carry only validated options and fingerprints.
create function public.hold_owner_link(p_chat_hash text,p_id uuid,p_lease uuid,p_offer jsonb,p_reason text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare w app.intake_work;
begin
  if not app.scholarship_admin_active(p_chat_hash) or length(p_offer::text)>10000
    or p_offer->>'kind' not in ('prompt','rights','partial') then return false; end if;
  perform 1 from app.telegram_intake where id=p_id and chat_hash=p_chat_hash and status='queued'
    and lease=p_lease and next_at>now() for update;
  if not found then return false; end if;
  select * into w from app.intake_work where id=p_id for update;
  if not found then return false; end if;
  if p_offer->>'kind'='rights' then
    if w.request is null or coalesce(p_offer->>'hash','') !~ '^[a-f0-9]{64}$' then return false; end if;
    p_offer:=w.request||jsonb_build_object('kind','rights','hash',p_offer->>'hash');
  end if;
  update app.intake_work set offer=p_offer,request=null,nonce_hash=null where id=p_id;
  return public.finish_telegram_intake(p_chat_hash,p_id,p_lease,true,p_reason);
end $$;

create function public.decide_owner_link(p_chat_hash text,p_id uuid,p_nonce_hash text,p_action text)
returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare w app.intake_work; actor_id uuid; bound text; fresh uuid; option jsonb;
begin
  select a.admin_id into actor_id from app.scholarship_admin a join public.staff s on s.user_id=a.admin_id
    where a.chat_hash=p_chat_hash and s.role='admin' for share of a,s;
  if not found or p_nonce_hash is null then return 'denied'; end if;
  perform 1 from app.telegram_intake where chat_hash=p_chat_hash and id=p_id and status='held'
    and candidate_id is null and sent_at>now()-interval '24 hours' for update;
  if not found then return 'denied'; end if;
  select * into w from app.intake_work where id=p_id and nonce_hash=p_nonce_hash for update;
  if not found or not app.intake_url(w.target) then return 'denied'; end if;
  if p_action='x' then
    update app.intake_work set offer=null,request=null,nonce_hash=null where id=p_id;
    update app.telegram_intake set reason='Declined by owner.',notified='held' where id=p_id;
    return 'declined';
  elsif p_action in ('s','f') and w.offer->>'kind'='rights' then
    bound:=case when p_action='f' then regexp_replace(w.target,'[^/]+/?$','') else w.target end;
    if p_action='f' and (bound !~ '^https://[^/]+/.+/$' or not starts_with(w.target,bound)) then return 'denied'; end if;
    if (w.lead_scope is not null and (w.offer->>'lead')::boolean)
      or app.url_host(w.target)<>app.url_host(w.offer->>'terms') then return 'denied'; end if;
    insert into app.intake_scope(actor,host,boundary,folder,lead,organisation,terms,policy_hash,agreement)
    values(actor_id,app.url_host(w.target),bound,p_action='f',(w.offer->>'lead')::boolean,
      w.offer->>'name',w.offer->>'terms',w.offer->>'hash',w.offer->>'agreement') returning id into fresh;
    update app.intake_work set scope_id=fresh where id=p_id;
  elsif p_action ~ '^[0-4]$' and w.offer->>'kind'='partial' then
    option:=w.offer->'suggestions'->(p_action::int);
    if option is null or jsonb_typeof(option)<>'object' or jsonb_array_length(w.corrections)>=4
       or coalesce(w.offer->>'fingerprint','')!~'^[a-f0-9]{64}$' then return 'denied'; end if;
    update app.intake_work set corrections=corrections||jsonb_build_array(option),fingerprint=w.offer->>'fingerprint' where id=p_id;
  else return 'denied'; end if;
  update app.intake_work set offer=null,nonce_hash=null where id=p_id;
  update app.telegram_intake set status='queued',notified=null,task=null,lease=null,next_at=now(),attempts=0,reason=null where id=p_id;
  return 'queued';
end $$;

-- Materialise one exact page, never an open-ended wildcard in the source table.
-- Explicit affiliation, permission and deactivation decisions by staff take priority.
create function public.bind_owner_page(p_chat_hash text,p_id uuid,p_lease uuid,p_scope uuid,p_hash text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare w app.intake_work; s app.intake_scope; actor_id uuid; org uuid; src public.source;
        rev text; note text; scope_id_expected uuid; basis text;
begin
  select a.admin_id into actor_id from app.scholarship_admin a join public.staff x on x.user_id=a.admin_id
    where a.chat_hash=p_chat_hash and x.role='admin' for share of a,x;
  if not found then return null; end if;
  select r.* into w from app.intake_work r join app.telegram_intake i using(id)
    where i.id=p_id and i.chat_hash=p_chat_hash and i.status='queued' and i.lease=p_lease
      and i.next_at>now() and i.sent_at>now()-interval '24 hours' for update of i,r;
  if not found or not app.intake_url(w.target) then return null; end if;
  select * into s from app.intake_scope where id=p_scope and actor=actor_id and expires_at>now()
    and revoked_at is null and policy_hash=p_hash for share;
  if not found or (w.lead_scope is not null and s.lead)
     or p_scope is distinct from (app.scope_for(w.target,actor_id)).id then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(s.host,35));
  select * into src from public.source where lower(url)=lower(w.target) for update;
  if found then
    if not src.active or src.url<>w.target or src.permission_status in ('restricted','forbidden')
       or src.kind<>(case when s.lead then 'aggregator' else 'official_page' end)
       or (src.collection_method<>'manual_check' and not exists(select from app.intake_page where source_id=src.id))
       or (src.permission_status='allowed' and not exists(select from app.intake_page where source_id=src.id)) then return null; end if;
    select scope_id into scope_id_expected from app.intake_page where source_id=src.id;
    if scope_id_expected=s.id then
      select t.revision into rev from public.telegram_intake_sources() t where t.id=src.id;
      if rev is null then return null; end if;
    end if;
  end if;
  if rev is null then
    if not s.lead then
      if app.is_secondary_url(w.target) then return null; end if;
      select id into org from public.organisation where official_domain=s.host
        and lower(name)=lower(s.organisation) and verified_at is not null limit 1 for share;
      if org is null then
        if exists(select from public.organisation where official_domain=s.host or lower(name)=lower(s.organisation))
           or src.organisation_id is not null then return null; end if;
        insert into public.organisation(name,official_domain,verified_at,verified_by)
          values(s.organisation,s.host,now(),actor_id) returning id into org;
      elsif src.organisation_id is not null and src.organisation_id<>org then return null; end if;
    elsif exists(select from public.organisation where official_domain=s.host) then return null;
    end if;
    basis:=case when s.agreement is not null then 'written_permission' else 'terms_of_service' end;
    note:='Telegram source decision '||s.id||' · '||s.policy_hash||' · expires '||s.expires_at;
    if src.id is null then
      insert into public.source(name,url,kind,is_primary,organisation_id,created_by,
        collection_method,permission_status,permission_basis,permission_note)
        values(s.organisation,w.target,case when s.lead then 'aggregator' else 'official_page' end,
          not s.lead,org,actor_id,'scholarship_page','allowed',basis,note) returning * into src;
    else
      update public.source set permission_status='allowed',permission_basis=basis,permission_note=note,
        collection_method='scholarship_page',organisation_id=org where id=src.id;
    end if;
    -- A renewed directory approval must also survive the previous grant's expiry.
    if s.lead then
      insert into app.scholarship_page(source_id,requires_guide) values(src.id,true)
        on conflict(source_id) do update set approved_at=now(),requires_guide=true;
    else perform app.enable_intake_page(src.id); end if;
    select t.revision into strict rev from app.telegram_intake_sources() t where t.id=src.id;
    insert into app.intake_page values(src.id,s.id,rev)
      on conflict(source_id) do update set scope_id=excluded.scope_id,revision=excluded.revision;
  end if;
  update app.intake_work set scope_id=s.id where id=w.id;
  return (select to_jsonb(t) from public.telegram_intake_sources() t where t.id=src.id);
exception when check_violation or unique_violation or insufficient_privilege or no_data_found then
  return null;
end $$;

-- One hop only. A directory may supply a URL, never a quote or an eligibility decision.
create function public.follow_owner_lead(p_chat_hash text,p_id uuid,p_lease uuid,p_target text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not app.scholarship_admin_active(p_chat_hash) or not app.intake_url(p_target)
     or app.is_secondary_url(p_target) then return false; end if;
  perform 1 from app.telegram_intake where id=p_id and chat_hash=p_chat_hash and status='queued'
    and lease=p_lease and next_at>now() for update;
  if not found then return false; end if;
  update app.intake_work w set lead_scope=w.scope_id,scope_id=null,target=p_target
    where id=p_id and w.lead_scope is null and exists(select from app.intake_scope g
      where g.id=w.scope_id and g.lead and g.revoked_at is null and g.expires_at>now() and g.host<>app.url_host(p_target));
  if not found then return false; end if;
  update app.telegram_intake set lease=null,task=null,attempts=0,next_at=now() where id=p_id;
  return true;
end $$;

-- The card names the stage. Never publish against a changed, withdrawn or expired
-- permission, even if a different grant now matches the same URL.
create function app.owner_grants_valid(w app.intake_work,original text) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select from public.telegram_intake_sources() t join app.intake_page p on p.source_id=t.id
    where t.url=w.target and not t.lead and p.scope_id=w.scope_id)
  and (case when w.lead_scope is null then original=w.target else exists(
     select from public.telegram_intake_sources() t join app.intake_page p on p.source_id=t.id
      where t.url=original and t.lead and p.scope_id=w.lead_scope) end)
$$;

create function public.verify_owner_draft(p_chat_hash text,p_id uuid,p_lease uuid,p_page_hash text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not app.scholarship_admin_active(p_chat_hash) or coalesce(p_page_hash,'')!~'^[a-f0-9]{64}$' then return false; end if;
  update app.intake_work w set page_hash=p_page_hash from app.telegram_intake i where i.id=w.id and i.id=p_id
    and i.lease=p_lease and i.next_at>now() and i.chat_hash=p_chat_hash and i.status='queued'
    and app.owner_grants_valid(w,i.link);
  return found;
end $$;

-- Authorise the second read only for the nonce-bearing pending card. Legacy
-- registered pages have no chat grant. Both the original link and exact target
-- must still be independently permitted and neither may rely on a chat grant.
-- A stale proof contains no URL. A wrong nonce reveals nothing.
create function public.owner_publication_proof(p_chat_hash text,p_id uuid,p_nonce_hash text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare w app.intake_work; i app.telegram_intake; c app.scholarship_candidate; target text; digest text;
begin
  if not app.scholarship_admin_active(p_chat_hash) then return null; end if;
  select * into c from app.scholarship_candidate where id=p_id and status='pending' and nonce_hash=p_nonce_hash
    and candidate->>'parser'='prose-v1';
  if not found then return null; end if;
  select * into i from app.telegram_intake where candidate_id=p_id and chat_hash=p_chat_hash and status='tracking';
  if not found then return null; end if;
  target:=c.candidate->>'url';
  digest:=c.candidate->>'fingerprint';
  if c.created_at<=now()-interval '24 hours' or c.candidate->>'original_url' is distinct from i.link
    or coalesce(digest,'') !~ '^[0-9a-f]{64}$'
    or coalesce(c.candidate->>'deadline_on','')<=to_char(now() at time zone 'Africa/Lagos','YYYY-MM-DD')
    or (c.candidate ? 'deadline_at' and c.candidate->>'deadline_at'<=to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    or not exists(select from public.telegram_intake_sources() t where t.id=c.source_id and not t.lead
         and t.url=target and t.revision=c.source_revision) then return '{"stale":true}'; end if;
  select * into w from app.intake_work where id=i.id;
  if not found then
    if exists(select from app.intake_page a join public.source s on s.id=a.source_id where s.url in (target,i.link))
       or (i.link<>target and not exists(select from public.telegram_intake_sources() t where t.url=i.link and t.lead))
       or c.candidate ? 'corrections' then return '{"stale":true}'; end if;
    return jsonb_build_object('legacy',true,'target',target,'hash',digest,'sources','[]'::jsonb);
  end if;
  if w.page_hash is distinct from digest or w.target is distinct from target
    or coalesce(c.candidate->'corrections','[]')<>w.corrections or not app.owner_grants_valid(w,i.link)
    then return '{"stale":true}'; end if;
  return jsonb_build_object('target',w.target,'hash',w.page_hash,
    'sources',(select jsonb_agg(jsonb_build_object('terms',s.terms,'hash',s.policy_hash,'agreement',s.agreement,
      'url',case when s.lead then i.link else w.target end)) from app.intake_scope s
      where s.id=w.scope_id or s.id=w.lead_scope));
end $$;

-- Only the checked callback can approve a fingerprinted draft. A definitive
-- change invalidates this card and its nonce. Transient transport errors
-- do not call this RPC and leave the original approval available to retry.
alter function public.decide_scholarship(uuid,text,text,text,text) set schema app;
revoke all on function app.decide_scholarship(uuid,text,text,text,text) from public,anon,authenticated,service_role;
create function public.decide_scholarship(p_id uuid,p_nonce_hash text,p_chat_hash text,p_action text,p_reason text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor_id uuid; c app.scholarship_candidate; proof jsonb;
begin
  if p_action is null or p_action not in ('approve','approve_checked','stale') then
    return app.decide_scholarship(p_id,p_nonce_hash,p_chat_hash,p_action,p_reason);
  end if;
  select a.admin_id into actor_id from app.scholarship_admin a join public.staff s on s.user_id=a.admin_id
    where s.role='admin' and a.chat_hash=p_chat_hash for share of a,s;
  if not found or p_reason is not null then return '{"status":"denied"}'; end if;
  select * into c from app.scholarship_candidate where id=p_id for update;
  if not found then return '{"status":"denied"}'; end if;
  if c.status not in ('review','pending') then return '{"status":"already_decided"}'; end if;
  if c.nonce_hash is null or c.nonce_hash is distinct from p_nonce_hash then return '{"status":"denied"}'; end if;
  if p_action='approve' then
    if c.candidate->>'parser'='prose-v1' or exists(select from app.intake_work w join app.telegram_intake i using(id)
      where i.candidate_id=p_id) then return '{"status":"denied"}'; end if;
    return app.decide_scholarship(p_id,p_nonce_hash,p_chat_hash,p_action,null);
  end if;
  -- Serialize against withdrawals and exact page edits, including a lead.
  perform 1 from app.intake_scope g join app.intake_work w on g.id in (w.scope_id,w.lead_scope)
    join app.telegram_intake i on i.id=w.id where i.candidate_id=p_id order by g.id for share of g;
  perform 1 from public.source s where s.url in (c.candidate->>'url',c.candidate->>'original_url') order by s.id for share;
  perform 1 from app.scholarship_page p join public.source s on s.id=p.source_id
    where s.url in (c.candidate->>'url',c.candidate->>'original_url') order by s.id for share of p;
  proof:=public.owner_publication_proof(p_chat_hash,p_id,p_nonce_hash);
  if proof is null then return '{"status":"denied"}'; end if;
  if p_action='stale' or proof ? 'stale' then
    update app.scholarship_candidate set status='stale',nonce_hash=null,decided_at=now(),decided_by=actor_id where id=p_id;
    insert into public.admin_event(actor,action,entity,entity_id,detail)
      values(actor_id,'stale','scholarship_candidate',p_id::text,
        jsonb_build_object('reason',case when proof ? 'stale' then 'expired_or_withdrawn' else 'source_changed' end));
    return '{"status":"stale"}';
  end if;
  return app.decide_scholarship(p_id,p_nonce_hash,p_chat_hash,'approve',null);
end $$;

create function public.revoke_owner_scope(p_chat_hash text,p_id uuid)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not app.scholarship_admin_active(p_chat_hash) then return false; end if;
  update app.intake_scope set revoked_at=now() where id=p_id and revoked_at is null and
    actor=(select admin_id from app.scholarship_admin where chat_hash=p_chat_hash);
  return found;
end $$;

revoke all on function app.scope_for(text,uuid),app.intake_url(text),app.owner_grants_valid(app.intake_work,text)
  from public,anon,authenticated,service_role;
do $$
declare f regprocedure;
begin
  foreach f in array array[
   'public.queue_owner_links(text,bigint,bigint,text[])'::regprocedure,
   'public.request_intake_terms(text,text,bigint,text,text,text,text)'::regprocedure,
   'public.decide_owner_link(text,uuid,text,text)'::regprocedure,
   'public.bind_owner_page(text,uuid,uuid,uuid,text)'::regprocedure,
   'public.follow_owner_lead(text,uuid,uuid,text)'::regprocedure,
   'public.hold_owner_link(text,uuid,uuid,jsonb,text)'::regprocedure,
   'public.verify_owner_draft(text,uuid,uuid,text)'::regprocedure,
   'public.owner_publication_proof(text,uuid,text)'::regprocedure,
   'public.revoke_owner_scope(text,uuid)'::regprocedure,
   'public.telegram_intake_sources()'::regprocedure,
   'public.take_telegram_intake(text,text,uuid)'::regprocedure,
   'public.decide_scholarship(uuid,text,text,text,text)'::regprocedure
  ] loop
    execute format('revoke all on function %s from public,anon,authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end $$;
notify pgrst,'reload schema';
