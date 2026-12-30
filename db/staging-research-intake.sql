-- Staging only. Apply after 0037, staging-research, staging-automation and
-- staging-telegram-intake. Deploy the matching worker BEFORE opting in with
-- select app.set_research_intake(true). The scheduler itself does no I/O.
do $$ begin
  if to_regclass('app.research_lead') is null or to_regclass('app.scholarship_job') is null
    or to_regprocedure('app.enqueue_telegram_intake()') is null
    or to_regclass('app.intake_search_budget') is null then
    raise exception 'Install the research and Telegram staging prerequisites first';
  end if;
end $$;

create table if not exists app.research_intake_config (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  owner_id uuid, chat_hash text, last_run timestamptz, last_failure timestamptz
);
alter table app.research_intake_config enable row level security;
revoke all on app.research_intake_config from public,anon,authenticated,service_role;
insert into app.research_intake_config(singleton) values(true) on conflict do nothing;

-- Preserve a do-not-contact preference across ticket retention without
-- keeping a URL, publisher contact details or correspondence.
create table if not exists app.discovery_decline (
  owner_id uuid references public.staff(user_id) on delete cascade,
  host_hash text not null,
  primary key(owner_id,host_hash)
);
alter table app.discovery_decline enable row level security;
revoke all on app.discovery_decline from public,anon,authenticated,service_role;

-- Machine work has no Telegram update or acknowledgement. sent_at is queue
-- entry time for this work, so retention and button expiration still apply.
alter table app.telegram_intake
  alter column update_id drop not null,
  add column if not exists discovery_kind text check(discovery_kind in ('research','feed')),
  add column if not exists discovery_id bigint,
  add column if not exists discovery_prompt boolean not null default false,
  add column if not exists permission_state text check(permission_state in ('draft','requested','declined')),
  add column if not exists requested_at timestamptz,
  add column if not exists reminded_at timestamptz;
do $$ begin
  if not exists(select from pg_constraint where conrelid='app.telegram_intake'::regclass and conname='intake_origin') then
    alter table app.telegram_intake add constraint intake_origin check(
      (update_id is not null and discovery_kind is null and discovery_id is null and not discovery_prompt)
      or (update_id is null and discovery_kind is not null and discovery_id is not null
          and link is not null and not acknowledged));
  end if;
end $$;
alter table app.intake_scope add column if not exists discovery boolean not null default false;

create or replace function app.set_research_intake(p_enabled boolean) returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare a app.scholarship_admin;
begin
  if p_enabled then
    select * into a from app.scholarship_admin where app.scholarship_admin_active(chat_hash) for share;
    if not found then raise exception 'An active bound administrator is required' using errcode='42501'; end if;
  end if;
  update app.research_intake_config set enabled=p_enabled,owner_id=a.admin_id,chat_hash=a.chat_hash;
end $$;

-- Rebinding the bot never silently transfers the opt-in to another admin.
create or replace view app.research_intake_owner as
  select a.* from app.scholarship_admin a join app.research_intake_config c
    on c.owner_id=a.admin_id and c.chat_hash=a.chat_hash
  where c.enabled and app.scholarship_admin_active(a.chat_hash);

-- Keep the attributed Hack Club queue in the staff console. Only count
-- current review items, never infer registration dates or copy the leads.
create or replace function app.discovery_hackathon_count() returns integer
language plpgsql stable set search_path=pg_catalog,pg_temp as $$
begin
  if to_regprocedure('app.daily_hack_club_items(timestamptz)') is null
    or to_regclass('app.hack_club_snapshot') is null then return null; end if;
  if exists(select from app.hack_club_snapshot where checked_at>now()-interval '26 hours'
    and checked_at<=now()+interval '1 minute') then
    return (select count(*) from app.daily_hack_club_items(now()));
  end if;
  return null;
end $$;

-- An approved feed can supply only a link, never rights to read that link.
-- The separate GitHub API permissions are limited to staff review.

create or replace view app.research_intake_leads as
  select 'research'::text as kind,l.id,l.url,l.created_at,l.day
  from app.research_lead l join app.research_run r using(day)
  where not l.dismissed and not r.held and r.provider is not null
  union all
  select 'feed',l.id,l.url,l.discovered_at,(l.discovered_at at time zone 'Africa/Lagos')::date
  from public.source_lead l join public.source s on s.id=l.source_id
  join public.source_feed f on f.source_id=s.id and f.enabled and f.url=s.url
  where l.decision is distinct from 'dismissed' and f.approved_at<=l.discovered_at and f.approved_by is not null
    and s.kind='rss' and s.collection_method='rss_poll' and s.active and s.permission_status='allowed'
    and s.permission_basis in ('terms_of_service','written_permission','partner_agreement')
    and length(trim(s.permission_note))>0 and app.url_host(f.url) !~ '(^|[.])devpost[.]com$'
    and not app.is_secondary_url(l.url);

create or replace function app.discovery_url(u text) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select app.intake_url(u) and u ~ '^https://[^/]+/[^/]'
    and app.url_host(u) !~ '(^|[.])xn--|^(apply|application|login|portal|signin|sso)[.]'
    and app.url_path(u) !~ '(^|[-_/])(portal|log[-_]?in|sign[-_]?in|sign[-_]?up|sso|apply[-_](now|online)|application[-_]form)([./_-]|$)'
    and app.url_path(u) !~ '/(apply|register|dashboard)([.][a-z]+)?$'
    and (app.url_path(u) !~ '[.][a-z0-9]+$' or app.url_path(u) ~ '[.](html?|xhtml|shtml|aspx?|php|cfm|jsp)$')
    and not exists(select from public.source s where app.url_host(s.url)=app.url_host(u)
      and s.permission_status in ('restricted','forbidden'))
$$;

-- Only independently registered exact organiser notices can take the legacy
-- path. A chat page always needs the policy and fingerprint rechecks.
create or replace function app.discovery_method(u text,actor_id uuid) returns text
language sql stable set search_path=pg_catalog,pg_temp as $$
  select case
    when exists(select from public.telegram_intake_sources() t where t.url=u and not t.lead
      and not exists(select from app.intake_page p where p.source_id=t.id)) then 'exact'
    when (app.scope_for(u,actor_id)).discovery then 'scope'
    else 'prompt' end
$$;

create or replace function app.discovery_active(i app.telegram_intake) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select from app.research_intake_owner a,app.research_intake_leads l
    where a.chat_hash=i.chat_hash and l.kind=i.discovery_kind and l.id=i.discovery_id and l.url=i.link
      and i.sent_at>now()-interval '24 hours' and app.discovery_url(i.link)
      and i.permission_state is distinct from 'declined' and i.reason is distinct from 'Declined by owner.'
      and not exists(select from app.scholarship_candidate c where c.status='rejected'
        and app.link_key(i.link) in (app.link_key(c.candidate->>'url'),app.link_key(c.candidate->>'original_url'))))
$$;

-- Do not accept /source, /notice, /find or /facts against paused or
-- withdrawn work. Keep the ambiguity check over all unexpired references.
create or replace function app.held_owner_ticket(owner_hash text,ref text) returns uuid
language sql stable set search_path=pg_catalog,pg_temp as $$
  select case when count(*)=1 and bool_and(i.reason is distinct from 'Declined by owner.'
    and (i.discovery_kind is null or app.discovery_active(i))) then (array_agg(i.id))[1] end
  from app.telegram_intake i join app.intake_work w using(id)
  where i.chat_hash=owner_hash and left(i.id::text,8)=ref and i.status='held'
    and i.candidate_id is null and i.sent_at>now()-interval '24 hours'
$$;

-- An inactive machine inspection must not reserve an owner's manual paste.
-- Live tracking cards and catalogue duplicates retain the 0036 reservation.
create or replace function app.intake_busy(owner_hash text,u text,skip_id uuid) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select from app.telegram_intake i left join app.scholarship_candidate c on c.id=i.candidate_id
    left join app.intake_work w on w.id=i.id
    where i.chat_hash=owner_hash and i.id is distinct from skip_id and i.sent_at>now()-interval '24 hours'
      and ((i.status='queued' and (i.discovery_kind is null or app.discovery_active(i)))
        or (i.status='tracking' and c.status not in ('rejected','stale')))
      and app.link_key(u) in (app.link_key(i.link),app.link_key(w.target)))
    or exists(select from public.cycle c where c.status in ('draft','in_review','published','quarantined')
      and app.link_key(c.official_url)=app.link_key(u))
$$;

-- Retire the matching paused inspection in the manual intake transaction.
-- Re-enabling discovery must never wake a second inspection for that URL.
create or replace function app.supersede_discovery() returns trigger
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  update app.telegram_intake i set status='duplicate',notified='duplicate',lease=null
    where i.chat_hash=new.chat_hash and i.discovery_kind is not null and i.status in ('queued','held')
      and (app.link_key(i.link)=app.link_key(new.link) or exists(select from app.intake_work w
        where w.id=i.id and app.link_key(w.target)=app.link_key(new.link)))
      and not app.discovery_active(i);
  return new;
end $$;
create or replace trigger supersede_discovery after insert or update of status on app.telegram_intake
  for each row when (new.update_id is not null and new.status='queued') execute function app.supersede_discovery();

-- Keep the original functions private as the authority on manual submissions,
-- nonces, policy and evidence. The extra conditions below only restrict machine work.
do $$ begin
  if to_regprocedure('app.manual_work_scope(app.intake_work,uuid)') is null then
    alter function app.owner_work_scope(app.intake_work,uuid) rename to manual_work_scope;
    alter function app.telegram_evidence_allowed(app.telegram_intake,uuid,jsonb) rename to original_evidence_allowed;
    alter function app.telegram_summary(app.telegram_progress) rename to original_telegram_summary;
    alter function public.owner_publication_proof(text,uuid,text) set schema app;
    alter function public.decide_owner_link(text,uuid,text,text) set schema app;
    alter function public.take_telegram_intake(text,text,uuid) rename to take_owner_intake;
    alter function public.take_owner_intake(text,text,uuid) set schema app;
  end if;
end $$;
revoke all on function app.owner_publication_proof(text,uuid,text),app.decide_owner_link(text,uuid,text,text),
  app.take_owner_intake(text,text,uuid) from public,anon,authenticated,service_role;

create or replace function app.owner_work_scope(w app.intake_work,owner_id uuid) returns app.intake_scope
language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare g app.intake_scope; i app.telegram_intake;
begin
  g:=app.manual_work_scope(w,owner_id);
  select * into i from app.telegram_intake where id=w.id and discovery_kind is not null;
  if found and (g.discovery is not true or not app.discovery_active(i)) then return null; end if;
  return g;
end $$;

-- Only the existing nonce-checked page/folder tap on a discovery rights
-- card creates a recurring grant. Neither /source nor tracking is sufficient.
create or replace function public.decide_owner_link(p_chat_hash text,p_id uuid,p_nonce_hash text,p_action text)
returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare i app.telegram_intake; result text;
begin
  select * into i from app.telegram_intake where id=p_id and chat_hash=p_chat_hash
    and discovery_kind is not null for update;
  if found and not app.discovery_active(i) then return 'denied'; end if;
  result:=app.decide_owner_link(p_chat_hash,p_id,p_nonce_hash,p_action);
  if i.id is not null and result='queued' and p_action in ('s','f') then
    update app.intake_scope set discovery=true where id=(select scope_id from app.intake_work where id=p_id);
  end if;
  return result;
end $$;

-- Keep the 0032 state machine and row shape. An automated discovery may
-- await a person for hours; its build clock starts at approval. Use the same
-- state for the lease, delivery receipt and /status to avoid losing delays.
create or replace view app.telegram_progress as
  select i.id,i.chat_hash,i.update_id,i.position,i.sent_at,i.link,i.candidate_id,i.version_id,
    i.status,i.reason,i.acknowledged,i.notified,i.task,i.attempts,i.next_at,i.lease,c.candidate->>'title' as title,c.candidate,v.verified_live_at,
    case when i.status<>'tracking' then i.status
      when c.status='published' then
        case when p.status is distinct from 'published' or p.version_id is distinct from i.version_id
               or exists(select from public.edge_blocklist b where b.cycle_id=c.cycle_id) then 'unavailable'
             when v.build_status='live' and v.verified_live_at>=v.approved_at then 'live'
             when v.build_status='failed' then 'mismatch'
             when now()>=(case when i.discovery_kind is null then i.sent_at else v.approved_at end)
               +interval '3 minutes' then 'delayed' else 'building' end
      when c.status='rejected' then 'rejected'
      when c.status in ('pending','review') and c.created_at>now()-interval '24 hours'
           and exists(select from app.scholarship_sources s where s.id=c.source_id and s.revision=c.source_revision)
         then c.status
      else 'stale' end as state,
    '/p/'||p.programme_slug||'/'||p.cycle_id as path
  from app.telegram_intake i left join app.scholarship_candidate c on c.id=i.candidate_id
  left join public.publication_version v on v.id=i.version_id and v.cycle_id=c.cycle_id
  left join public.v_public_cycle p on p.cycle_id=v.cycle_id;

-- Stop before inspection, including after dismissal or withdrawal while
-- waiting in the queue. Keep release receipts independent after approval.
create or replace view app.telegram_due as
  select p.* from app.telegram_progress p where notified is distinct from state and next_at<=now()
    and sent_at>now()-interval '14 days' and (task is distinct from state or attempts<3 or state='queued')
    and app.scholarship_admin_active(chat_hash)
    and (update_id is not null or state not in ('queued','held','pending','review') or exists(
      select from app.telegram_intake i join app.research_intake_owner a on a.chat_hash=i.chat_hash
      where i.id=p.id and app.discovery_active(i)
        and (exists(select from app.intake_work w where w.id=i.id)
          or app.discovery_method(i.link,a.admin_id)='exact')));

create or replace function app.telegram_summary(r app.telegram_progress) returns jsonb
language sql stable set search_path=pg_catalog,pg_temp as $$
  select case when r.update_id is not null then app.original_telegram_summary(r)
    else (app.original_telegram_summary(r)-'seconds')||jsonb_build_object('discovery',
      (select discovery_kind from app.telegram_intake where id=r.id)) end
$$;
create or replace function public.take_telegram_intake(p_chat_hash text,p_nonce_hash text,p_id uuid default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare job jsonb; origin text;
begin
  job:=app.take_owner_intake(p_chat_hash,p_nonce_hash,p_id);
  select discovery_kind into origin from app.telegram_intake where id=(job->>'id')::uuid;
  if origin is null then return job; end if;
  if job#>>'{payload,review,kind}'='prompt' and exists(
    select from app.research_permissions where id=(job->>'id')::uuid) then
    job:=jsonb_set(job,'{payload,review,permission_queue}','true');
  end if;
  return jsonb_set(job,'{payload,discovery}',to_jsonb(origin));
end $$;

create or replace function public.owner_publication_proof(p_chat_hash text,p_id uuid,p_nonce_hash text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare proof jsonb;
begin
  proof:=app.owner_publication_proof(p_chat_hash,p_id,p_nonce_hash);
  if proof is not null and exists(select from app.telegram_intake i where i.candidate_id=p_id
    and i.discovery_kind is not null and not app.discovery_active(i)) then return '{"stale":true}'; end if;
  return proof;
end $$;

-- This predicate runs at staging AND in the locked approval transaction.
-- Serialize with the lead decision and reject an already declined cycle even
-- when another lead or a directory handed off to the same organiser page.
create or replace function app.telegram_evidence_allowed(i app.telegram_intake,src_id uuid,doc jsonb)
returns boolean language plpgsql set search_path=pg_catalog,pg_temp as $$
declare w app.intake_work;
begin
  if i.discovery_kind is not null then
    perform 1 from app.research_intake_config for share;
    if i.discovery_kind='research' then
      perform 1 from app.research_lead where id=i.discovery_id for share;
    else
      perform 1 from public.source_lead l join public.source_feed f using(source_id)
        join public.source s on s.id=l.source_id
        where l.id=i.discovery_id for share of l,f,s;
    end if;
    if not app.discovery_active(i) or doc->>'parser' is distinct from 'prose-v1'
      or exists(select from app.scholarship_candidate c where c.status='rejected'
        and c.intake=app.sha256_hex(app.link_key(doc->>'url')||'|'||coalesce(doc->>'deadline_on','')))
      then return false; end if;
    select * into w from app.intake_work where id=i.id;
    if found then
      if app.owner_grants_valid(w,i.link) is not true or w.target is distinct from (doc->>'url')
        or not exists(select from app.intake_scope g where g.id=w.scope_id and g.discovery)
        then return false; end if;
    elsif i.link is distinct from (doc->>'url') or exists(select from app.intake_page where source_id=src_id)
      then return false;
    end if;
  end if;
  return app.original_evidence_allowed(i,src_id,doc);
end $$;

-- Keep ungranted links in their existing private queues. Retrying this view
-- picks them up after a grant without sending a prompt for every link.
create or replace view app.discovery_pending as
  select distinct on (app.link_key(l.url)) l.*,app.url_host(l.url) as host,
    app.discovery_method(l.url,a.admin_id) as method
  from app.research_intake_leads l cross join app.research_intake_owner a
  where l.day between app.research_now()::date-6 and app.research_now()::date
    and l.created_at between now()-interval '7 days' and now()
    and app.discovery_url(l.url) and not app.intake_busy(a.chat_hash,l.url,null)
    and not exists(select from app.discovery_decline b where b.owner_id=a.admin_id
      and b.host_hash=app.sha256_hex(app.url_host(l.url)))
    and not exists(select from app.scholarship_candidate c where c.status in ('rejected','published','pending','review')
      and app.link_key(l.url) in (app.link_key(c.candidate->>'url'),app.link_key(c.candidate->>'original_url')))
    and not exists(select from app.telegram_intake i left join app.intake_work w using(id)
      where app.link_key(l.url) in (app.link_key(i.link),app.link_key(w.target))
        and (i.discovery_kind is not null or i.sent_at>now()-interval '24 hours' or i.reason='Declined by owner.')
        and not (i.discovery_prompt and i.status='held' and w.target=i.link and w.offer->>'kind' is not distinct from 'prompt'
          and i.permission_state is distinct from 'declined'))
  order by app.link_key(l.url),app.discovery_method(l.url,a.admin_id)='prompt',l.created_at,l.kind,l.id;

-- Called only with the same per-chat lock as the manual submission RPC.
create or replace function app.queue_discovery(kind text,lead_id bigint,u text,method text,
  previous uuid default null,command_id bigint default -1) returns boolean
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare owner_hash text; ticket uuid; prompt boolean:=method='prompt'; prior app.telegram_intake;
  today date:=app.research_now()::date;
begin
  select chat_hash into owner_hash from app.research_intake_owner;
  if not found or pg_database_size(current_database())>=400*1024*1024
    or (select count(*) from app.telegram_intake where sent_at>now()-interval '1 day')>=100
    or (select count(*) from app.telegram_intake where discovery_kind is not null
      and (sent_at at time zone 'Africa/Lagos')::date=today)>=10
    or (prompt and (select count(*) from app.telegram_intake where discovery_prompt
      and (sent_at at time zone 'Africa/Lagos')::date=today)>=2) then return false; end if;
  if previous is null and prompt and exists(select from app.telegram_intake i
    left join app.intake_work w using(id) where app.url_host(i.link)=app.url_host(u)
    and ((i.sent_at>now()-interval '7 days' and (i.discovery_prompt or w.offer->>'kind'='prompt'))
      or i.permission_state in ('requested','declined'))) then return false; end if;
  if app.intake_busy(owner_hash,u,null) then return false; end if;
  -- Retire an earlier prompt only if it is still untouched. Never extend
  -- its nonce or lifetime, or displace a concurrent owner decision.
  select i.* into prior from app.telegram_intake i join app.intake_work w using(id)
    where i.chat_hash=owner_hash and i.discovery_prompt and i.status='held' and w.target=i.link
      and w.offer->>'kind'='prompt' and i.link=u and i.permission_state is distinct from 'declined'
      and (previous is null or (i.id=previous and w.last_command<command_id))
      order by i.sent_at desc limit 1 for update of i,w;
  if found then
    if prior.lease is not null and prior.next_at>now() then return false; end if;
    update app.telegram_intake set status='duplicate',notified='duplicate',lease=null where id=prior.id;
    update app.intake_work set offer=null,nonce_hash=null where id=prior.id;
  elsif previous is not null then return false;
  end if;
  insert into app.telegram_intake(chat_hash,position,sent_at,link,status,reason,discovery_kind,
      discovery_id,discovery_prompt,permission_state,requested_at,reminded_at)
    values(owner_hash,1,now(),u,case when prompt then 'held' else 'queued' end,
      case when prompt then 'No permission yet. Check the source instructions in chat.' end,
      kind,lead_id,prompt,prior.permission_state,prior.requested_at,prior.reminded_at) returning id into ticket;
  if method<>'exact' then
    insert into app.intake_work(id,target,last_command,offer) values(ticket,u,command_id,
      case when prompt then '{"kind":"prompt","official":false}'::jsonb end);
  end if;
  return true;
end $$;

create or replace function app.run_research_intake() returns int
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare owner_hash text; n int:=0; item record;
begin
  perform 1 from app.research_intake_config where enabled for update skip locked;
  if not found then return 0; end if;
  select chat_hash into owner_hash from app.research_intake_owner;
  if not found then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_hash,32));
  begin
    for item in select * from app.discovery_pending order by method='prompt',created_at,kind,id loop
      exit when n>=10;
      if app.queue_discovery(item.kind,item.id,item.url,item.method) then n:=n+1; end if;
    end loop;
    -- One private reminder for all due requests. No organiser contact.
    update app.telegram_intake i set reminded_at=now()
      from app.research_permissions p where p.id=i.id and p.follow_up and i.reminded_at is null;
    if found then
      insert into app.scholarship_job(job_key,kind,summary)
        values('permission-follow-up:'||app.research_now()::date,'alert',
          'Permission requests have been outstanding for seven days. Check /permissions before following up.')
        on conflict(job_key) do nothing;
    end if;
    update app.research_intake_config set last_run=now(),last_failure=null;
    return n;
  exception when others then
    -- The subtransaction rolls back incomplete batches. Do not copy any lead,
    -- database error or provider data into the alert or health response.
    update app.research_intake_config set last_failure=now();
    insert into app.scholarship_job(job_key,kind,summary)
      values('research-intake:'||app.research_now()::date,'alert',
        'Discovery intake failed. Check staging permissions, database health and the next scheduled run.')
      on conflict(job_key) do nothing;
    return 0;
  end;
end $$;

-- Draft bookkeeping is private. A request is never a grant. An owner can
-- renew an expired prompt explicitly while the lead and its ticket remain.
create or replace view app.research_permissions as
  select i.id,i.chat_hash,left(i.id::text,8) as ref,app.url_host(i.link) as host,i.link as url,
    coalesce(i.permission_state,'pending') as state,
    coalesce(i.requested_at<=now()-interval '7 days',false) as follow_up,
    i.sent_at<=now()-interval '24 hours' as expired,i.sent_at,i.discovery_kind,i.discovery_id
  from app.telegram_intake i join app.intake_work w using(id)
  join app.research_intake_owner a on a.chat_hash=i.chat_hash
  join app.research_intake_leads l on l.kind=i.discovery_kind and l.id=i.discovery_id and l.url=i.link
  where i.discovery_prompt and i.status='held' and w.target=i.link and w.offer->>'kind'='prompt'
    and i.sent_at>now()-interval '14 days' and i.permission_state is distinct from 'declined'
    and app.discovery_url(i.link) and app.discovery_method(i.link,a.admin_id)='prompt'
    and not app.intake_busy(i.chat_hash,i.link,i.id)
    and not exists(select from app.scholarship_candidate c where c.status='rejected'
      and app.link_key(i.link) in (app.link_key(c.candidate->>'url'),app.link_key(c.candidate->>'original_url')));

create or replace function public.research_permission_queue(p_chat_hash text,p_ref text default null) returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select case when app.scholarship_admin_active(p_chat_hash) then coalesce(
    (select jsonb_agg(to_jsonb(p)) from (select ref,host,url,state,follow_up,expired,discovery_kind as discovery
      from app.research_permissions where chat_hash=p_chat_hash and (p_ref is null or ref=p_ref)
      order by follow_up desc,state='requested',sent_at desc,id limit 5) p),'[]'::jsonb) end
$$;

create or replace function public.track_research_permission(p_chat_hash text,p_ref text,p_state text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare ticket uuid;
begin
  if not app.scholarship_admin_active(p_chat_hash)
    or coalesce(p_state,'') not in ('draft','requested','declined') then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_chat_hash,32));
  select (array_agg(id))[1] into ticket from app.research_permissions
    where chat_hash=p_chat_hash and ref=p_ref having count(*)=1;
  update app.telegram_intake set permission_state=p_state,
    requested_at=case when p_state='requested' then coalesce(requested_at,now()) end,
    reason=case when p_state='declined' then 'Declined by owner.' else reason end,
    notified=case when p_state='declined' then 'held' else notified end
  where id=ticket and status='held' and (permission_state is distinct from 'requested' or p_state<>'draft');
  if not found then return false; end if;
  if p_state='declined' then
    insert into app.discovery_decline(owner_id,host_hash)
      select a.admin_id,app.sha256_hex(app.url_host(i.link))
      from app.telegram_intake i join app.research_intake_owner a on a.chat_hash=i.chat_hash
      where i.id=ticket on conflict do nothing;
    update app.intake_work set offer=null,nonce_hash=null where id=ticket;
  end if;
  return true;
end $$;

create or replace function public.refresh_research_permission(p_chat_hash text,p_ref text,p_update bigint)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare p app.research_permissions;
begin
  if not app.scholarship_admin_active(p_chat_hash) or coalesce(p_update,-1)<0 then return false; end if;
  perform 1 from app.research_intake_config where enabled for update;
  perform pg_advisory_xact_lock(hashtextextended(p_chat_hash,32));
  select * into p from app.research_permissions where chat_hash=p_chat_hash and ref=p_ref;
  if not found or not p.expired or (select count(*) from app.research_permissions
      where chat_hash=p_chat_hash and ref=p_ref)<>1 then return false; end if;
  return app.queue_discovery(p.discovery_kind,p.discovery_id,p.url,'prompt',p.id,p_update);
end $$;

create or replace function app.research_intake_status() returns jsonb
language sql stable set search_path=pg_catalog,pg_temp as $$
  with totals as (
    select count(*) filter(where (sent_at at time zone 'Africa/Lagos')::date=app.research_now()::date) as queued_today,
      count(*) filter(where discovery_prompt and (sent_at at time zone 'Africa/Lagos')::date=app.research_now()::date) as prompts_today,
      count(*) filter(where status='held' and permission_state is distinct from 'declined') as held,
      count(*) filter(where attempts>=3 and lease is null and notified is distinct from task) as failed
    from app.telegram_intake where discovery_kind is not null and sent_at>now()-interval '14 days'
  ), pending as (
    select count(*) filter(where method='prompt') as blocked,
      count(*) filter(where method<>'prompt') as waiting from app.discovery_pending
  ), followup as (
    select count(*) filter(where state='requested') as requested,count(*) filter(where follow_up) as follow_up
    from app.research_permissions
  )
  select to_jsonb(t)||to_jsonb(p)||to_jsonb(f)||jsonb_build_object('enabled',c.enabled,'last_run',c.last_run,
    'hackathons',app.discovery_hackathon_count(),
    'healthy',c.enabled and exists(select from app.research_intake_owner) and c.last_failure is null
      and coalesce(c.last_run>now()-interval '35 minutes',false) and t.failed=0)
  from app.research_intake_config c,totals t,pending p,followup f
$$;
create or replace function public.research_intake_status(p_chat_hash text) returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select case when app.scholarship_admin_active(p_chat_hash) then app.research_intake_status() end
$$;
revoke all on app.research_intake_owner,app.research_intake_leads,app.discovery_pending,app.research_permissions
  from public,anon,authenticated,service_role;
revoke all on function app.supersede_discovery(),app.discovery_hackathon_count(),app.set_research_intake(boolean),app.discovery_url(text),app.discovery_method(text,uuid),
  app.discovery_active(app.telegram_intake),app.owner_work_scope(app.intake_work,uuid),
  app.telegram_summary(app.telegram_progress),app.telegram_evidence_allowed(app.telegram_intake,uuid,jsonb),
  app.queue_discovery(text,bigint,text,text,uuid,bigint),app.run_research_intake(),app.research_intake_status()
  from public,anon,authenticated,service_role;
revoke all on function public.decide_owner_link(text,uuid,text,text),public.take_telegram_intake(text,text,uuid),
  public.owner_publication_proof(text,uuid,text),public.research_permission_queue(text,text),
  public.track_research_permission(text,text,text),public.refresh_research_permission(text,text,bigint),
  public.research_intake_status(text) from public,anon,authenticated;
grant execute on function public.decide_owner_link(text,uuid,text,text),public.take_telegram_intake(text,text,uuid),
  public.owner_publication_proof(text,uuid,text),public.research_permission_queue(text,text),
  public.track_research_permission(text,text,text),public.refresh_research_permission(text,text,bigint),
  public.research_intake_status(text) to service_role;
select cron.schedule('research-intake','*/15 * * * *','select app.run_research_intake()');
notify pgrst,'reload schema';
