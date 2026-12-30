-- Keep the first paste in telegram_intake.link. A replacement notice needs
-- its own explicit official grant. Its provenance is not a source of facts.
alter table app.intake_work add column alternative boolean not null default false,
  add column registry_revision text,
  add constraint alternative_official_only check(not alternative or lead_scope is null);

create function app.intake_portal(u text) returns boolean
language sql immutable set search_path=pg_catalog,pg_temp as $$
  select coalesce(app.url_host(u) ~ '(^|[.])(smapply[.](io|ca)|surveymonkey[.](com|ca))$',false)
$$;

-- Separate the safe references we can keep privately from the URLs
-- eligible for policy review. The narrow exception for a shared portal
-- never extends to query strings, credentials or private paths.
create or replace function app.intake_reference(u text) returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(length(u)<=1000 and app.valid_https_url(u)
    and u ~ '^https://([a-z0-9][a-z0-9-]*[.])+[a-z]{2,}(/[A-Za-z0-9_~.-]+)*/?$'
    and u !~ '/[.]{1,2}(/|$)'
    and not exists(select from string_to_table(regexp_replace(u,'^https://[^/]+',''),'/') as parts(part)
      where part ~* '^(access[-_]?token|session|password|reset[-_]?password|secret|private|oauth|magic[-_]?link)$'
      or (length(part)>=48 and (length(part)>180 or part !~ '^[a-z]{2,20}(-([a-z]{1,20}|[0-9]{1,6})){3,30}$')))
    and app.url_host(u) !~ '(^|[.])(devpost[.]com|campusfrance[.]org|worldphoto[.]org|local|corp|intranet|internal|localhost|invalid|home|test|lan|onion|arpa|example)$'
    and not app.is_public_suffix(app.site_host(app.url_host(u)))
    and (app.intake_portal(u) or (not app.is_shared_host(app.url_host(u))
      and not exists(select from public.source s where lower(s.url)=lower(u)
        and (not s.active or s.permission_status in ('restricted','forbidden'))))),false)
$$;

create or replace function app.intake_url(u text) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select app.intake_reference(u) and not app.intake_portal(u)
$$;

-- Also exclude any historical exact grants and scheduled scholarship pages.
create or replace view app.scholarship_sources as
  select s.id,s.url,o.name as organisation,o.official_domain as domain,o.id as org_id,
    app.sha256_hex(jsonb_build_array(s.id,s.url,extract(epoch from s.permission_checked_at),s.collection_method,
      o.id,o.name,o.official_domain,extract(epoch from o.verified_at),extract(epoch from coalesce(f.approved_at,p.approved_at)))::text) as revision
  from public.source s join public.organisation o on o.id=s.organisation_id
  left join public.source_feed f on f.source_id=s.id and f.url=s.url and f.enabled
  left join app.scholarship_page p on p.source_id=s.id
  where not app.intake_portal(s.url) and s.active and s.is_primary and s.permission_status='allowed'
    and s.permission_basis in ('terms_of_service','written_permission','partner_agreement')
    and length(btrim(s.permission_note))>0 and s.permission_checked_at is not null
    and o.verified_at is not null and app.valid_https_url(s.url) and s.url !~ '#'
    and app.host_allowed(s.url,o.official_domain,'{}') and not app.is_secondary_url(s.url)
    and app.url_host(s.url) !~ '(^|[.])devpost[.]com$'
    and ((s.kind='rss' and s.collection_method='rss_poll' and f.approved_by is not null and f.approved_at<=now())
      or (s.kind='official_page' and s.collection_method='scholarship_page' and p.approved_at<=now()));

create or replace function public.telegram_intake_sources()
returns table(id uuid,url text,organisation text,domain text,lead boolean,revision text)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select t.* from app.telegram_intake_sources() t
  left join app.intake_page p on p.source_id=t.id
  left join app.intake_scope s on s.id=p.scope_id
  where not app.intake_portal(t.url) and (p.source_id is null or (s.revoked_at is null and s.expires_at>now() and p.revision=t.revision
    and exists(select from app.scholarship_admin a where a.admin_id=s.actor and app.scholarship_admin_active(a.chat_hash))))
$$;

create or replace function public.queue_owner_links(p_chat_hash text,p_update_id bigint,p_sent_at bigint,p_links text[])
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare receipt jsonb; i app.telegram_intake; u text; n int:=0;
begin
  if not app.scholarship_admin_active(p_chat_hash) then return null; end if;
  if exists(select from unnest(p_links) u0 where not app.intake_reference(u0)) then return '{"status":"invalid"}'; end if;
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

-- A permitted directory can point to a portal for identification only.
create or replace function public.follow_owner_lead(p_chat_hash text,p_id uuid,p_lease uuid,p_target text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not app.scholarship_admin_active(p_chat_hash) or not app.intake_reference(p_target)
     or app.is_secondary_url(p_target) then return false; end if;
  perform 1 from app.telegram_intake where id=p_id and chat_hash=p_chat_hash and status='queued'
    and lease=p_lease and next_at>now() for update;
  if not found then return false; end if;
  update app.intake_work w set lead_scope=w.scope_id,scope_id=null,target=p_target
    where id=p_id and not w.alternative and w.lead_scope is null and exists(select from app.intake_scope g
      where g.id=w.scope_id and g.lead and g.revoked_at is null and g.expires_at>now() and g.host<>app.url_host(p_target));
  if not found then return false; end if;
  update app.telegram_intake set lease=null,task=null,attempts=0,next_at=now() where id=p_id;
  return true;
end $$;

-- Resolve ambiguity before filtering on command sequence or target. A
-- collision must not silently switch to whichever ticket can accept a command.
create function app.held_owner_ticket(owner_hash text,ref text) returns uuid
language sql stable set search_path=pg_catalog,pg_temp as $$
  select case when count(*)=1 and bool_and(i.reason is distinct from 'Declined by owner.')
    then (array_agg(i.id))[1] end
    from app.telegram_intake i join app.intake_work w using(id)
    where i.chat_hash=owner_hash and left(i.id::text,8)=ref and i.status='held'
      and i.candidate_id is null and i.sent_at>now()-interval '24 hours'
$$;

-- No note text enters this API or the approval workflow.
create function public.owner_notes_available(p_chat_hash text,p_ref text) returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select app.scholarship_admin_active(p_chat_hash) and app.held_owner_ticket(p_chat_hash,p_ref) is not null
$$;

create function app.official_alternative(u text,original text,current_target text) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select app.intake_url(u) and not app.is_secondary_url(u)
    and app.url_host(u) !~ '^(apply|application|login|portal|signin|sso)[.]'
    and app.url_path(u) !~ '(^|[-_/])(portal|log[-_]?in|sign[-_]?in|sign[-_]?up|sso|apply[-_](now|online)|application[-_]form)([./_-]|$)'
    and app.url_path(u) !~ '/(apply|register|dashboard)([.][a-z]+)?$'
    and (app.url_path(u) !~ '[.][a-z0-9]+$' or app.url_path(u) ~ '[.](html?|xhtml|shtml|aspx?|php|cfm|jsp)$')
    and app.link_key(u) not in (app.link_key(original),app.link_key(current_target))
$$;

-- Pending work may have a different original paste. Reserve both links.
create or replace function app.intake_busy(owner_hash text,u text,skip_id uuid) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select from app.telegram_intake i left join app.scholarship_candidate c on c.id=i.candidate_id
    left join app.intake_work w on w.id=i.id
    where i.chat_hash=owner_hash and i.id is distinct from skip_id
      and i.sent_at>now()-interval '24 hours'
      and (i.status='queued' or (i.status='tracking' and c.status not in ('rejected','stale')))
      and app.link_key(u) in (app.link_key(i.link),app.link_key(w.target)))
    or exists(select from public.cycle c where c.status in ('draft','in_review','published','quarantined')
      and app.link_key(c.official_url)=app.link_key(u))
$$;

create function public.hold_owner_alternatives(p_chat_hash text,p_id uuid,p_lease uuid,p_urls text[],p_reason text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare original text; dest text; u text; choices text[]:='{}';
begin
  if not app.scholarship_admin_active(p_chat_hash) or p_urls is null or cardinality(p_urls)>3
     or array_ndims(p_urls)>1 or coalesce(trim(p_reason),'')='' or length(p_reason)>200
     or p_reason ~ '[[:cntrl:]]' then return false; end if;
  select i.link,w.target into original,dest from app.telegram_intake i join app.intake_work w using(id)
    where i.id=p_id and i.chat_hash=p_chat_hash and i.status='queued' and i.task='queued'
      and i.candidate_id is null and i.sent_at>now()-interval '24 hours'
      and i.lease=p_lease and i.next_at>now() for update of i,w;
  if not found then return false; end if;
  -- An unusable search result must not prevent a durable empty notice.
  foreach u in array p_urls loop
    if app.official_alternative(u,original,dest) and not app.intake_busy(p_chat_hash,u,p_id)
      and not exists(select from unnest(choices) prev where app.link_key(prev)=app.link_key(u))
      then choices:=array_append(choices,u); end if;
  end loop;
  if not public.finish_telegram_intake(p_chat_hash,p_id,p_lease,true,p_reason) then return false; end if;
  update app.intake_work set request=null,nonce_hash=null,
    offer=jsonb_build_object('kind','alternatives','urls',choices,'reason',p_reason) where id=p_id;
  return true;
end $$;

-- Only the nonce-checked callback or the replay-checked command may call
-- this helper. Both routes revalidate against current publisher decisions.
create function app.replace_owner_notice(owner_hash text,ticket uuid,dest text,command_id bigint)
returns boolean language plpgsql set search_path=pg_catalog,pg_temp as $$
declare i app.telegram_intake; w app.intake_work;
begin
  select * into i from app.telegram_intake where id=ticket and chat_hash=owner_hash and status='held'
    and reason is distinct from 'Declined by owner.'
    and candidate_id is null and sent_at>now()-interval '24 hours' for update;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_hash,32));
  select * into w from app.intake_work where id=ticket for update;
  if not found or app.official_alternative(dest,i.link,w.target) is not true
    or (command_id is not null and command_id<=greatest(i.update_id,w.last_command))
    or app.intake_busy(owner_hash,dest,ticket) then return false; end if;
  update app.intake_work set target=dest,alternative=true,scope_id=null,lead_scope=null,registry_revision=null,
    request=null,offer=null,nonce_hash=null,corrections='[]',fingerprint=null,page_hash=null,
    last_command=coalesce(command_id,last_command) where id=ticket;
  update app.telegram_intake set status='queued',notified=null,task=null,lease=null,next_at=now(),attempts=0,reason=null
    where id=ticket;
  return true;
end $$;

create function public.request_owner_notice(p_chat_hash text,p_ref text,p_update bigint,p_url text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  perform 1 from app.scholarship_admin a join public.staff s on s.user_id=a.admin_id
    where a.chat_hash=p_chat_hash and s.role='admin' for share of a,s;
  if not found or p_update is null then return false; end if;
  return app.replace_owner_notice(p_chat_hash,app.held_owner_ticket(p_chat_hash,p_ref),p_url,p_update);
end $$;

create or replace function public.request_intake_terms(p_chat_hash text,p_ref text,p_update bigint,p_role text,p_terms text,p_name text,p_agreement text default null)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare ticket uuid;
begin
  if not app.scholarship_admin_active(p_chat_hash) or not app.intake_url(p_terms)
    or p_role is null or p_role not in ('official','lead') or coalesce(length(p_name),0) not between 3 and 120
    or (p_agreement is not null and p_agreement !~ '^[A-Z0-9-]{4,32}$') or p_name ~ '[[:cntrl:]]' then return false; end if;
  ticket:=app.held_owner_ticket(p_chat_hash,p_ref);
  perform 1 from app.telegram_intake i join app.intake_work w using(id)
    where i.id=ticket and i.status='held' and i.reason is distinct from 'Declined by owner.' and w.last_command<p_update
      and app.intake_url(w.target) and w.target<>p_terms and app.url_host(w.target)=app.url_host(p_terms)
      and (p_role='official' or (w.lead_scope is null and not w.alternative))
      and (not w.alternative or not app.is_secondary_url(w.target)) for update of i,w;
  if not found then return false; end if;
  update app.intake_work set request=jsonb_strip_nulls(jsonb_build_object('terms',p_terms,'name',p_name,'lead',p_role='lead','agreement',p_agreement)),
    offer=null,nonce_hash=null,last_command=p_update where id=ticket;
  update app.telegram_intake set status='queued',lease=null,attempts=0,task=null,notified=null,next_at=now(),reason=null where id=ticket;
  return true;
end $$;

-- Existing owner submissions keep their matching folder permissions.
-- A replacement notice can use only the grant made on that ticket.
create function app.owner_work_scope(w app.intake_work,owner_id uuid) returns app.intake_scope
language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare s app.intake_scope;
begin
  if not app.intake_url(w.target) then return null; end if;
  if w.alternative then
    if app.is_secondary_url(w.target) then return null; end if;
    select * into s from app.intake_scope where id=w.scope_id and actor=owner_id and not lead
      and host=app.url_host(w.target) and expires_at>now() and revoked_at is null
      and (case when folder then starts_with(w.target,boundary) else w.target=boundary end);
  else
    s:=app.scope_for(w.target,owner_id);
    if w.lead_scope is not null and s.lead then return null; end if;
  end if;
  return s;
end $$;

create or replace function public.take_telegram_intake(p_chat_hash text,p_nonce_hash text,p_id uuid default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare job jsonb; w app.intake_work; grant_row app.intake_scope; owner_id uuid; review jsonb;
begin
  job:=app.take_telegram_intake(p_chat_hash,p_nonce_hash,p_id);
  if job is null then return null; end if;
  select * into w from app.intake_work where id=(job->>'id')::uuid for update;
  if not found then return job; end if;
  if job->>'kind'='inspect' then
    select admin_id into owner_id from app.scholarship_admin where chat_hash=p_chat_hash;
    grant_row:=app.owner_work_scope(w,owner_id);
    review:=jsonb_strip_nulls(jsonb_build_object('target',w.target,
      'alternative',case when w.alternative then true end,
      'request',case when w.request ? 'search' or app.intake_url(w.target) then w.request end,
      'scope',case when grant_row.id is not null then jsonb_build_object('id',grant_row.id,'lead',grant_row.lead,
        'terms',grant_row.terms,'hash',grant_row.policy_hash,'agreement',grant_row.agreement,'name',grant_row.organisation) end,
      'corrections',w.corrections,'fingerprint',w.fingerprint));
  elsif job#>>'{payload,state}'='held' and w.offer is not null then
    update app.intake_work set nonce_hash=p_nonce_hash where id=w.id;
    review:=w.offer||jsonb_build_object('target',w.target);
  else return job; end if;
  return jsonb_set(job,'{payload,review}',review);
end $$;

create or replace function public.hold_owner_link(p_chat_hash text,p_id uuid,p_lease uuid,p_offer jsonb,p_reason text)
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
    if w.request is null or w.request ? 'search' or not app.intake_url(w.target)
       or coalesce(p_offer->>'hash','') !~ '^[a-f0-9]{64}$' then return false; end if;
    p_offer:=w.request||jsonb_build_object('kind','rights','hash',p_offer->>'hash');
  end if;
  update app.intake_work set offer=p_offer,request=null,nonce_hash=null where id=p_id;
  return public.finish_telegram_intake(p_chat_hash,p_id,p_lease,true,p_reason);
end $$;

create or replace function public.decide_owner_link(p_chat_hash text,p_id uuid,p_nonce_hash text,p_action text)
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
  if not found then return 'denied'; end if;
  if p_action='x' then
    update app.intake_work set offer=null,request=null,nonce_hash=null where id=p_id;
    update app.telegram_intake set reason='Declined by owner.',notified='held' where id=p_id;
    return 'declined';
  elsif p_action in ('u','v','w') and w.offer->>'kind'='alternatives' then
    if app.replace_owner_notice(p_chat_hash,p_id,w.offer->'urls'->>(strpos('uvw',p_action)-1),null)
      then return 'queued'; end if;
    return 'denied';
  elsif not app.intake_url(w.target) then return 'denied';
  elsif p_action in ('s','f') and w.offer->>'kind'='rights' then
    bound:=case when p_action='f' then regexp_replace(w.target,'[^/]+/?$','') else w.target end;
    if p_action='f' and (bound !~ '^https://[^/]+/.+/$' or not starts_with(w.target,bound)) then return 'denied'; end if;
    if ((w.alternative or w.lead_scope is not null) and (w.offer->>'lead')::boolean)
      or (w.alternative and app.is_secondary_url(w.target)) or not app.intake_url(w.offer->>'terms')
      or app.url_host(w.target)<>app.url_host(w.offer->>'terms') then return 'denied'; end if;
    insert into app.intake_scope(actor,host,boundary,folder,lead,organisation,terms,policy_hash,agreement)
    values(actor_id,app.url_host(w.target),bound,p_action='f',(w.offer->>'lead')::boolean,
      w.offer->>'name',w.offer->>'terms',w.offer->>'hash',w.offer->>'agreement') returning id into fresh;
    update app.intake_work set scope_id=fresh,registry_revision=null,page_hash=null where id=p_id;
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

create or replace function public.bind_owner_page(p_chat_hash text,p_id uuid,p_lease uuid,p_scope uuid,p_hash text)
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
     or p_scope is distinct from (app.owner_work_scope(w,actor_id)).id then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(s.host,35));
  select * into src from public.source where lower(url)=lower(w.target) for update;
  if found then
    -- A separately approved exact notice can retain its own permission.
    -- Pin that revision in addition to the fresh grant without converting
    -- the registry entry into a chat-managed page.
    if w.alternative and src.permission_status='allowed'
      and not exists(select from app.intake_page where source_id=src.id) then
      select t.revision into rev from public.telegram_intake_sources() t where t.id=src.id
        and not t.lead and t.url=w.target and lower(t.organisation)=lower(s.organisation);
      if not found then return null; end if;
      update app.intake_work set registry_revision=rev where id=w.id;
      return (select to_jsonb(t) from public.telegram_intake_sources() t where t.id=src.id and t.revision=rev);
    end if;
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
  update app.intake_work set scope_id=s.id,registry_revision=null where id=w.id;
  return (select to_jsonb(t) from public.telegram_intake_sources() t where t.id=src.id);
exception when check_violation or unique_violation or insufficient_privilege or no_data_found then
  return null;
end $$;

create or replace function app.owner_grants_valid(w app.intake_work,original text) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select from public.telegram_intake_sources() t left join app.intake_page p on p.source_id=t.id
    where t.url=w.target and not t.lead and (
      p.scope_id=w.scope_id or (w.alternative and p.source_id is null and t.revision=w.registry_revision
        and exists(select from app.scholarship_admin a where app.scholarship_admin_active(a.chat_hash)
          and (app.owner_work_scope(w,a.admin_id)).id=w.scope_id))))
  and (case when w.alternative then w.lead_scope is null and app.link_key(w.target)<>app.link_key(original)
      and app.intake_url(w.target) and not app.is_secondary_url(w.target)
    when w.lead_scope is null then original=w.target else exists(
     select from public.telegram_intake_sources() t join app.intake_page p on p.source_id=t.id
      where t.url=original and t.lead and p.scope_id=w.lead_scope) end)
$$;

create or replace function app.prose_steps(p jsonb, cutoff text) returns jsonb language plpgsql stable
set search_path=pg_catalog,pg_temp as $$
declare q jsonb:=p->'quotes'; route text:=p#>>'{guide,route}'; contact text:=p#>>'{profile,contact}';
  steps jsonb:='[]'; action text; k text; names text; m text[]; email text[]; target text:=p->>'apply_url';
begin
  if contact like '%@%' and lower(split_part(contact,'@',2))<>app.site_host(app.url_host(p->>'url')) then return null; end if;
  if route<>'Email submission' and contact is not null then
    m:=regexp_match(q->>'contact','^(?:contact:? |(?:email|e-mail): )(?:(?:the )?(international office|admissions office)(?: at |: |, )?)?([\w.+-]+@[a-z0-9.-]+\.[a-z]{2,})?$','i');
    if coalesce(m[2],m[1]) is distinct from contact then return null; end if;
  end if;
  if route<>'Direct application' and (p ? 'apply_url' or q ? 'apply_url') then return null; end if;
  if route in ('University nomination','Referee submission') and q->>'deadline' !~* '^student\M' then return null; end if;
  case route
    when 'Direct application' then
      m:=regexp_match(q->>'route','^(?:apply(?: online)?|submit (?:your |the )?application) (?:through|via|using) (?:the )?(?:official |organiser[''’]s |organizer[''’]s )?((?:online |admissions |scholarship |application )?(?:portal|online form|application form))$','i');
      if m is null or p#>'{lines,apply_url}' is distinct from p#>'{lines,route}' then return null; end if;
      if not (p ? 'apply_url') then
        -- A private anchor can support a student instruction only if it
        -- matches the initial programme reference. The public CTA remains
        -- the authorised organiser notice. No outbound form URL is created.
        if (q->>'apply_url'=p->>'original_url' and app.intake_reference(p->>'original_url')
            and p->>'original_url' ~ '^https://[a-z0-9-]+[.]smapply[.](io|ca)/prog/[a-zA-Z0-9_-]+/?$'
            and app.intake_url(p->>'url')) is not true then return null; end if;
        action:='Open the organiser’s notice and follow its '||lower(m[1])||' link to submit your application.';
      else
        if (app.valid_https_url(target) and not app.is_secondary_url(target)
            and length(target)<=2000 and target=q->>'apply_url'
            and target !~* '(#|/(redirect|out|goto|jump|forward)(/|[?]|$)|%(2f|5c|23|3a|3f|25)|[?&][^=]*(token|password|secret|signature|api.?key|session|authorization|email|redirect|next|destination|return|url|target|continue))'
            and app.url_host(target)=app.url_host(p->>'url') and app.link_key(target)<>app.link_key(p->>'url')) is not true then return null; end if;
        action:='Use the organiser’s '||lower(m[1])||' to submit your application.';
      end if;
    when 'University nomination' then
      if contact is null or q->>'route' !~* '^(your |the )?(university|institution) (must nominate you|submits the nomination|must submit (your |the )?nomination)$' then return null; end if;
      steps:=steps||app.prose_step(p,'contact','Ask '||contact||' how to submit your nomination file to the university.');
      action:='Follow the university’s instructions for putting your file forward. The university submits the nomination.';
    when 'Referee submission' then
      if q->>'route' !~* '^(your |the )?referee (must submit|submits|will submit) (your |the )?application$' then return null; end if;
      action:='Ask your referee to make the submission and confirm when it has been sent.';
    when 'Email submission' then
      email:=regexp_match(q->>'route','^(?:e-?mail|send) (?:your |the )?(.+?) (?:by email )?to ([\w.+-]+@[a-z0-9.-]+\.[a-z]{2,})$','i');
      if (email[2]=contact and q->>'contact'=q->>'route' and p#>'{lines,contact}'=p#>'{lines,route}') is not true then return null; end if;
      if email[1] !~* '^(completed )?application( form)?$' and not exists(
          select from jsonb_each_text(q) d where key like 'documents%' and d.value=q->>'route') then return null; end if;
      action:='Email your application to '||contact||'.';
    else return null;
  end case;
  if q ?| array['account','form'] and (route<>'Direct application' or q->>'route' !~* 'portal$') then return null; end if;
  if q ? 'account' then
    if q->>'account' !~* '^(create|register) (an?|your) account (on|in) (the )?(application |online )?portal$' then return null; end if;
    steps:=steps||app.prose_step(p,'account','Register for access to the application portal.');
  end if;
  if q ? 'form' then
    if q->>'form' !~* '^(complete|fill in|fill out) (the |your )?(online )?application form$' then return null; end if;
    steps:=steps||app.prose_step(p,'form','Enter your details on the application form.');
  end if;
  for k in select key from jsonb_each_text(q) where key like 'documents%' order by key loop
    m:=regexp_match(q->>k,'^(?:required (?:documents|materials): |(?:applicants (?:must|should) |you (?:must|should) |please )?(prepare|provide|upload|attach|include) (?:your )?|(?:your |the )?application must include )(.+)$','i');
    names:=app.prose_materials(case when q->>k=q->>'route' then email[1] else m[2] end);
    if names is null then return null; end if;
    steps:=steps||app.prose_step(p,k,case when lower(m[1]) in ('upload','attach') then initcap(m[1])||' these documents for your application — ' else 'Prepare the required ' end||names||'.');
  end loop;
  steps:=steps||app.prose_step(p,'route',action);
  if contact is not null and route not in ('University nomination','Email submission') then
    steps:=steps||app.prose_step(p,'contact','If you need help with your submission, contact '||contact||'.');
  end if;
  return steps||app.prose_step(p,'deadline','Confirm submission by '||cutoff);
end $$;

-- Check a replacement against its independently approved page, never
-- against the inert original. Reuse the same predicate at publication.
create function app.telegram_evidence_allowed(i app.telegram_intake,src_id uuid,doc jsonb)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(i.link=doc->>'original_url' and
    case when w.alternative then
      doc->>'parser'='prose-v1' and w.target=doc->>'url' and w.page_hash=doc->>'fingerprint'
      and w.corrections=coalesce(doc->'corrections','[]')
      and app.owner_grants_valid(w,i.link)
      and exists(select from public.telegram_intake_sources() s where s.id=src_id and s.url=w.target and not s.lead)
    else exists(select from public.telegram_intake_sources() s where s.url=i.link and (s.lead or s.id=src_id)) end,false)
  from (select i.id) t left join app.intake_work w on w.id=t.id
$$;

create or replace function public.stage_telegram_intake(p_chat_hash text,p_id uuid,p_lease uuid,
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
  elsif not app.telegram_evidence_allowed(i,p_source,p_candidate)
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

-- Preserve the 0034 decision transaction behind 0035's checked approval.
-- Only the provenance predicate changes, exactly as at staging.
create or replace function app.decide_scholarship(p_id uuid,p_nonce_hash text,p_chat_hash text,p_action text,p_reason text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid; c app.scholarship_candidate; src app.scholarship_sources; doc jsonb;
  slug text; pid uuid; cid uuid; decision text; released jsonb; prose boolean; paid boolean;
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
  prose:=coalesce(doc->>'parser'='prose-v1',false);
  paid:=prose and doc->'fee_required'='true'::jsonb;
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
    or (prose and doc->>'url' is distinct from src.url)
    or (doc ? 'guide' and not exists (
      select from app.telegram_intake i where i.candidate_id=c.id and i.chat_hash=p_chat_hash
        and app.telegram_evidence_allowed(i,c.source_id,doc)
    )) or
    not app.host_allowed(doc->>'url',src.domain,'{}') or app.is_secondary_url(doc->>'url') then
    return jsonb_build_object('status','review');
  else
    -- Serialize two different date claims for the same application page.
    perform pg_advisory_xact_lock(hashtextextended(app.link_key(doc->>'url'),30));
    perform pg_advisory_xact_lock(hashtextextended(src.org_id::text||lower(trim(doc->>'title')),33));
    if prose and doc ? 'apply_url' then
      perform pg_advisory_xact_lock(hashtextextended(app.link_key(doc->>'apply_url'),34));
    end if;
    if exists(select from public.cycle x join public.programme z on z.id=x.programme_id
        where (app.link_key(x.official_url)=app.link_key(doc->>'url') or
          (prose and doc ? 'apply_url' and app.link_key(coalesce(x.apply_url,x.official_url))=app.link_key(doc->>'apply_url')) or
          (doc ? 'guide' and z.org_id=src.org_id and lower(trim(z.name))=lower(trim(doc->>'title'))))
        and (x.status in ('draft','in_review','published','quarantined') or x.deadline_on::text=doc->>'deadline_on')) then
      decision:='stale';
    else
      begin
        slug:=coalesce(nullif(trim(both '-' from left(regexp_replace(lower(doc->>'title'),'[^a-z0-9]+','-','g'),63)),''),'scholarship')
          ||'-'||left(c.intake,16);
        insert into public.programme(slug,org_id,name,type,disciplines,summary,official_home_url)
          values(slug,src.org_id,doc->>'title',case when doc ? 'guide' then doc->>'kind' else 'scholarship' end,
            case when prose then app.prose_disciplines(doc#>>'{profile,fields}') else '{general}' end,
            case when doc ? 'guide' then (doc#>>'{guide,summary}')||' '||(doc#>>'{guide,route}')||'.' else
            'Scholarship from '||left(src.organisation,100)||'. '||left(doc->>'eligibility',400)
            ||' Check the official page for full requirements.' end,doc->>'url') returning id into pid;
        insert into public.cycle(programme_id,source_id,label,deadline_on,deadline_at,official_url,apply_url,benefit,
                                 fee_required,fee_note,distribution_markets,levels,eligible_nationalities)
          values(pid,c.source_id,'Closing '||coalesce(doc#>>'{profile,deadlineWAT}',doc->>'deadline_on'),
            case when not (doc ? 'guide' and doc ? 'deadline_at') then (doc->>'deadline_on')::date end,
            case when doc ? 'guide' then (doc->>'deadline_at')::timestamptz end,doc->>'url',
            case when doc ? 'guide' then doc->>'apply_url' end,
            case when not prose and doc ? 'guide' then doc#>>'{guide,summary}' else doc->>'funding' end,paid,
            case when paid then doc#>>'{profile,applicationCost}'
              when prose and doc->'fee_required'='null'::jsonb then 'Application cost unconfirmed. Check with the organiser.' end,
            '{NG}',
            case when prose and doc#>>'{profile,year}' ~ '^[1-6]00 level$' then array[left(doc#>>'{profile,year}',3)||'L']
                 when prose and doc#>>'{profile,year}'='final year' then array['final_year']
                 when doc#>>'{profile,level}' in ('masters','phd') or (prose and doc#>>'{profile,level}'='postdoc') then array[doc#>>'{profile,level}'] else '{}'::text[] end,
            case when doc#>>'{profile,nationality}'='Nigeria' then array['NG'] else '{}'::text[] end) returning id into cid;
        if doc ? 'guide' then update app.scholarship_candidate set cycle_id=cid where id=c.id; end if;
        insert into public.cycle_evidence(cycle_id,field,url,quote,retrieved_at,added_by)
          select cid,k,doc->>'url',doc->'quotes'->>k,c.created_at,actor
          from unnest(array['deadline','eligibility','funding','fee']) k
          where doc->'quotes'->>k is not null;
        if app.risk_floor(cid)>=20 and not (paid and app.structural_risk(cid)=50 and app.inherited_risk(cid)<20) then
          raise exception 'GB025 manual risk review required' using errcode='42501';
        end if;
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

revoke all on function app.intake_portal(text),app.intake_reference(text),app.held_owner_ticket(text,text),
  app.official_alternative(text,text,text),app.replace_owner_notice(text,uuid,text,bigint),
  app.owner_work_scope(app.intake_work,uuid),app.telegram_evidence_allowed(app.telegram_intake,uuid,jsonb),
  public.hold_owner_alternatives(text,uuid,uuid,text[],text),public.request_owner_notice(text,text,bigint,text),
  public.owner_notes_available(text,text) from public,anon,authenticated,service_role;
grant execute on function public.hold_owner_alternatives(text,uuid,uuid,text[],text),
  public.request_owner_notice(text,text,bigint,text),public.owner_notes_available(text,text) to service_role;
notify pgrst,'reload schema';
