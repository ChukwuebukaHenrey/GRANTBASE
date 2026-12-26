-- Both approval channels use the publication checks from 0013. Only this
-- private implementation accepts an actor. Staff RPCs still derive auth.uid()
-- from the caller. The Telegram path resolves the owner binding under lock.
create function app.publish_approved_cycle(p_cycle uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.cycle; snap jsonb; prev jsonb; v_id bigint; ev int; notified int := 0;
        v_admin boolean; v_risk int; v_target text; v_host text; v_org_domain text; v_subs text[];
        v_offdomain text; v_offurl text; v_exact text; v_ev_bad text[]; v_ev_first text;
begin
  select role = 'admin' into v_admin from public.staff where user_id = p_actor for share;
  if not found then raise exception 'GB020 staff only' using errcode = '42501'; end if;
  select * into c from public.cycle where id = p_cycle for update;
  if not found then raise exception 'GB021 cycle not found'; end if;
  if c.status in ('withdrawn','archived') then raise exception 'GB022 cannot publish a % cycle', c.status; end if;
  -- quarantined, or blocked at /go for any reason: only an admin can put it back (LOG-02)
  if not v_admin and (c.status = 'quarantined' or exists (select 1 from public.edge_blocklist b where b.cycle_id = p_cycle)) then
    raise exception 'GB032 a quarantined or blocked cycle needs an admin to republish' using errcode = '42501';
  end if;
  select count(*) into ev from public.cycle_evidence where cycle_id = p_cycle;
  if ev = 0 then raise exception 'GB023 at least one evidence quote is required before publishing'; end if;
  if not c.rolling and c.deadline_at is null and c.deadline_on is null and not c.open_when_checked then
    raise exception 'GB024 a deadline, rolling admission or verified open registration is required';
  end if;
  if c.deadline_on is not null and not exists (
      select from public.cycle_evidence e where e.cycle_id=p_cycle and e.field='deadline' and btrim(e.quote)<>'') then
    raise exception 'GB024 include a source quote for the closing date';
  end if;
  -- risk = max(editor score, server floor); the floor is computed here, never copied from a column the editor controls
  v_risk := greatest(c.risk_score, app.risk_floor(p_cycle));
  if v_risk >= 40 and not v_admin then
    raise exception 'GB025 risk score % needs an admin', v_risk using errcode = '42501';
  end if;
  if c.fee_required and coalesce(c.fee_note, '') = '' then raise exception 'GB026 fee_required needs a fee_note'; end if;
  -- links must be unambiguous for everyone, admins included (SEC-02)
  v_target := coalesce(c.apply_url, c.official_url);
  v_host := app.url_host(v_target);
  v_exact := app.url_exact(v_target);
  if not app.valid_https_url(v_target) or not app.valid_https_url(c.official_url) then
    raise exception 'GB042 % is not a plain https link', left(v_target, 200) using errcode = '23514';
  end if;
  select o.official_domain, o.allowed_subdomains into v_org_domain, v_subs
    from public.programme p join public.organisation o on o.id = p.org_id where p.id = c.programme_id;
  -- An undated registration needs a new official quote for every admin review.
  if c.open_when_checked then
    if not v_admin then raise exception 'GB020 admin review required for undated registration' using errcode='42501'; end if;
    if not exists (
      select from public.cycle_evidence e join public.programme p on p.id=c.programme_id
        join public.organisation o on o.id=p.org_id
      where e.cycle_id=p_cycle and e.field='open_status' and length(btrim(e.quote))>=5
        and o.verified_at is not null and app.host_allowed(e.url, v_org_domain, v_subs)
        and app.host_allowed(c.official_url, v_org_domain, v_subs)
        and e.retrieved_at between now()-interval '24 hours' and now()
        and (c.last_checked_at is null or e.retrieved_at > c.last_checked_at)
    ) then raise exception 'GB024 recheck registration and record fresh open_status evidence from the verified organiser'; end if;
  end if;
  -- not on the organisation's own site (exact domain, www., admin-listed subdomains; never a shared host): an admin must approve THIS link
  if not app.host_allowed(v_target, v_org_domain, v_subs)
     and not exists (select 1 from public.publication_version x where x.cycle_id = p_cycle and x.offdomain_url = v_exact) then
    if not v_admin then
      raise exception 'GB031 the apply link is not on the organisation''s own domain; an admin must approve it' using errcode = '42501';
    end if;
    v_offdomain := v_host; v_offurl := v_exact;
  end if;
  -- evidence links render as direct links on the page: trusted host, the approved apply link, or an admin's approval of that exact link
  select coalesce(array_agg(distinct coalesce(app.url_exact(e.url), e.url)), '{}') into v_ev_bad
    from public.cycle_evidence e
   where e.cycle_id = p_cycle and not app.host_allowed(e.url, v_org_domain, v_subs)
     and app.url_exact(e.url) is distinct from v_exact
     and not exists (select 1 from public.publication_version x where x.cycle_id = p_cycle and app.url_exact(e.url) = any (x.evidence_approved));
  -- medium risk (20-39): the publisher must not have authored any of the content being approved (four-eyes)
  if v_risk >= 20 and not v_admin and app.authored_unapproved(p_cycle, p_actor) then
    raise exception 'GB034 medium-risk listing: a different editor must review and publish it' using errcode = '42501';
  end if;

  update public.cycle set last_checked_at = now(), last_checked_by = p_actor,
         published_at = coalesce(published_at, now()) where id = p_cycle;
  snap := app.cycle_snapshot(p_cycle);
  select snapshot into prev from public.publication_version where cycle_id = p_cycle order by id desc limit 1;
  perform set_config('app.publishing', p_cycle::text, true);
  insert into public.publication_version(cycle_id, snapshot, snapshot_hash, approved_by, risk_score, offdomain_host, offdomain_url, evidence_approved)
  values (p_cycle, snap, app.sha256_hex(snap::text), p_actor, v_risk, v_offdomain, v_offurl, case when v_admin then v_ev_bad else '{}' end) returning id into v_id;
  perform set_config('app.publishing', '', true);
  -- refused after the version insert so that the aggregator-evidence rule (GB037, raised by the insert trigger, admins included) keeps precedence; the raise rolls the version back
  if cardinality(v_ev_bad) > 0 and not v_admin then
    v_ev_first := app.url_host(v_ev_bad[1]);
    raise exception 'GB062 an evidence link (%) is not on the organisation''s own site; an admin must approve it', left(coalesce(v_ev_first, v_ev_bad[1]), 100) using errcode = '42501';
  end if;
  if c.status <> 'published' then perform app.set_status(p_cycle, 'published'); end if;
  delete from public.edge_blocklist where cycle_id = p_cycle and reason like 'reports:%';   -- reachable only by an admin
  if prev is not null and (prev -> 'deadline_at' is distinct from snap -> 'deadline_at'
                           or prev ->> 'deadline_on' is distinct from snap ->> 'deadline_on'
                           or prev -> 'apply_url' is distinct from snap -> 'apply_url'
                           or prev -> 'official_url' is distinct from snap -> 'official_url') then
    notified := app.notify_savers(p_cycle, 'corrected', v_id::text);
  end if;
  perform app.enqueue_build('publish ' || p_cycle);
  return jsonb_build_object('version_id', v_id, 'notified', notified);
end $$;

revoke all on function app.publish_approved_cycle(uuid,uuid) from public, anon, authenticated, service_role;
create or replace function public.publish_cycle(p_cycle uuid) returns jsonb
language sql security definer set search_path=pg_catalog,pg_temp as $$
  select app.publish_approved_cycle(p_cycle, auth.uid())
$$;

-- Preserve the existing API source restrictions, including the extra staging
-- allowlist if that installer is already present. Never opt in an existing row.
alter table public.source drop constraint source_collection_method_check,
  add constraint source_collection_method_check check (collection_method in
    ('manual_check','rss_poll','email_ingest','partner_feed','api','scholarship_page'));
do $$
declare existing text;
begin
  select pg_get_expr(conbin,conrelid) into strict existing from pg_constraint
    where conrelid='public.source'::regclass and conname='source_collection_supported';
  execute format('alter table public.source drop constraint source_collection_supported,
    add constraint source_collection_supported check ((%s) or
    (kind=''official_page'' and is_primary and collection_method=''scholarship_page''))',existing);
end $$;

create table app.scholarship_page (
  source_id uuid primary key references public.source(id) on delete cascade,
  approved_at timestamptz not null default now()
);
create table app.scholarship_admin (
  singleton boolean primary key default true check(singleton),
  chat_hash text not null check(chat_hash ~ '^[0-9a-f]{64}$'),
  admin_id uuid not null references public.staff(user_id) on delete cascade
);
create table app.scholarship_candidate (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.source(id),
  source_revision text not null,
  intake text not null,
  candidate jsonb not null,
  status text not null check(status in ('pending','review','published','rejected','stale')),
  nonce_hash text check(nonce_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  decided_at timestamptz, decided_by uuid references auth.users(id) on delete set null,
  reason text, cycle_id uuid references public.cycle(id)
);
create unique index scholarship_one_intake on app.scholarship_candidate(intake) where status<>'stale';
create index scholarship_review_queue on app.scholarship_candidate(created_at,id) where status in ('pending','review');
alter table app.scholarship_admin enable row level security;
alter table app.scholarship_page enable row level security;
alter table app.scholarship_candidate enable row level security;
revoke all on app.scholarship_admin, app.scholarship_page, app.scholarship_candidate from public, anon, authenticated, service_role;

create function app.bind_scholarship_admin(p_chat_hash text,p_admin uuid) returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  perform 1 from public.staff where user_id=p_admin and role='admin' for share;
  if not found then raise exception 'An existing admin is required' using errcode='42501'; end if;
  insert into app.scholarship_admin(chat_hash,admin_id) values(p_chat_hash,p_admin)
    on conflict(singleton) do update set chat_hash=excluded.chat_hash,admin_id=excluded.admin_id;
end $$;
create function app.scholarship_admin_active(p_chat_hash text) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists (select from app.scholarship_admin a join public.staff s on s.user_id=a.admin_id
    where a.chat_hash=p_chat_hash and s.role='admin')
$$;

-- A page permission is for one exact, already verified source. A changed
-- organisation, URL, permission, or suspended source requires a fresh opt-in.
create function app.invalidate_scholarship_page() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  delete from app.scholarship_page where source_id=new.id;
  return new;
end $$;
create trigger scholarship_page_invalidate after update on public.source for each row
when (old.url is distinct from new.url or old.active is distinct from new.active
   or old.collection_method is distinct from new.collection_method or old.kind is distinct from new.kind
   or old.organisation_id is distinct from new.organisation_id or old.is_primary is distinct from new.is_primary
   or old.permission_status is distinct from new.permission_status or old.permission_basis is distinct from new.permission_basis
   or old.permission_note is distinct from new.permission_note)
execute function app.invalidate_scholarship_page();

create view app.scholarship_sources as
  select s.id,s.url,o.name as organisation,o.official_domain as domain,o.id as org_id,
    app.sha256_hex(jsonb_build_array(s.id,s.url,extract(epoch from s.permission_checked_at),s.collection_method,
      o.id,o.name,o.official_domain,extract(epoch from o.verified_at),extract(epoch from coalesce(f.approved_at,p.approved_at)))::text) as revision
  from public.source s join public.organisation o on o.id=s.organisation_id
  left join public.source_feed f on f.source_id=s.id and f.url=s.url and f.enabled
  left join app.scholarship_page p on p.source_id=s.id
  where s.active and s.is_primary and s.permission_status='allowed'
    and s.permission_basis in ('terms_of_service','written_permission','partner_agreement')
    and length(btrim(s.permission_note))>0 and s.permission_checked_at is not null
    and o.verified_at is not null and app.valid_https_url(s.url) and s.url !~ '#'
    and app.host_allowed(s.url,o.official_domain,'{}') and not app.is_secondary_url(s.url)
    and app.url_host(s.url) !~ '(^|[.])devpost[.]com$'
    and ((s.kind='rss' and s.collection_method='rss_poll' and f.approved_by is not null and f.approved_at<=now())
      or (s.kind='official_page' and s.collection_method='scholarship_page' and p.approved_at<=now()));
revoke all on app.scholarship_sources from public,anon,authenticated,service_role;

create function app.enable_scholarship_page(p_source uuid) returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  update public.source set collection_method='scholarship_page' where id=p_source and kind='official_page' and is_primary;
  if not found then raise exception 'A primary official page is required'; end if;
  insert into app.scholarship_page(source_id) values(p_source)
    on conflict(source_id) do update set approved_at=now();
  if not exists(select from app.scholarship_sources where id=p_source) then
    raise exception 'Requires explicit collection permission and a verified official domain' using errcode='42501';
  end if;
end $$;
create function public.scholarship_sources()
returns table(id uuid,url text,organisation text,domain text)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select id,url,organisation,domain from app.scholarship_sources order by id
$$;

-- A parser score cannot make a candidate eligible. Require independently
-- checkable facts and retain uncertain cases for the editorial workflow.
create function app.scholarship_ready(c jsonb,org text) returns boolean
language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare q jsonb:=c->'quotes'; d date; k text; day_part text; month_part text; year_part text;
begin
  if (c->>'confidence'='high' and c->'flags'='[]'::jsonb and c->'fee_required'='false'::jsonb
    and lower(trim(c->>'organiser'))=lower(trim(org)) and length(trim(c->>'title')) between 3 and 160
    and jsonb_typeof(c->'title')='string' and jsonb_typeof(q)='object'
    and c->>'eligibility'=q->>'eligibility' and c->>'funding'=q->>'funding'
    and c->>'deadline_on' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true then return false; end if;
  foreach k in array array['eligibility','funding','fee','deadline'] loop
    if (jsonb_typeof(q->k)='string' and length(trim(q->>k)) between 3 and 400) is not true then return false; end if;
  end loop;
  begin d:=(c->>'deadline_on')::date;
  exception when invalid_datetime_format or datetime_field_overflow then return false;
  end;
  if d<=(now() at time zone 'Africa/Lagos')::date then return false; end if;
  day_part:='0?'||extract(day from d)::int||'(st|nd|rd|th)?';
  month_part:='('||to_char(d,'FMMonth')||'|'||to_char(d,'Mon')||')[.]?';
  year_part:=extract(year from d)::int::text;
  return (q->>'deadline' ~* ('\m('||d::text||'|'||day_part||' +'||month_part||',? +'||year_part
      ||'|'||month_part||' +'||day_part||',? +'||year_part||')\M')
    and q->>'eligibility' ~* '\m(nigeria|nigerians?|all nationalities|all countries|worldwide)\M'
    and q->>'eligibility' ~* '\m(all fields|all disciplines|any field|any discipline)\M'
    and q->>'eligibility' !~* '\m(except|exclud[a-z]*|not|ineligible|cannot|unable|restricted|only|must|residents? of|citizens? of|resident in|non[- ]nigerian)\M'
    and q->>'funding' ~* '(tuition|stipend|funding|funded|award of|support of|₦|USD|NGN|bursary|grant of)'
    and q->>'funding' !~* '\m(no|not|none|without|unfunded)\M'
    and q->>'fee' ~* '\m(no (application )?fees?|free to apply|applications? (is |are )?free)\M'
    and q->>'fee' !~* '\m(payment|deposit|payable|pay|charged|but|except|unless|however)\M'
    and not app.fee_text(c::text)) is true;
end $$;

create function public.ingest_scholarship(p_source uuid,p_candidate jsonb) returns text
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
  select * into previous from app.scholarship_candidate where intake=key and status<>'stale' for update;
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

create function public.decide_scholarship(p_id uuid,p_nonce_hash text,p_chat_hash text,p_action text,p_reason text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid; c app.scholarship_candidate; src app.scholarship_sources; doc jsonb;
  slug text; pid uuid; cid uuid; decision text; released jsonb;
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
  perform 1 from public.source s join public.organisation o on o.id=s.organisation_id
    where s.id=c.source_id for share of s,o;
  perform 1 from public.source_feed where source_id=c.source_id for share;
  perform 1 from app.scholarship_page where source_id=c.source_id for share;
  select * into src from app.scholarship_sources where id=c.source_id;
  if not found or src.revision<>c.source_revision or c.created_at<=now()-interval '24 hours' then
    decision:='stale';
  elsif p_action='reject' then
    decision:='rejected';
  elsif c.status<>'pending' or not app.scholarship_ready(doc,src.organisation) or
    not app.host_allowed(doc->>'url',src.domain,'{}') or app.is_secondary_url(doc->>'url') then
    return jsonb_build_object('status','review');
  else
    -- Serialize two different date claims for the same application page.
    perform pg_advisory_xact_lock(hashtextextended(app.link_key(doc->>'url'),30));
    if exists(select from public.cycle x where app.link_key(x.official_url)=app.link_key(doc->>'url')
        and (x.status in ('draft','in_review','published','quarantined') or x.deadline_on::text=doc->>'deadline_on')) then
      decision:='stale';
    else
      begin
        slug:=coalesce(nullif(trim(both '-' from left(regexp_replace(lower(doc->>'title'),'[^a-z0-9]+','-','g'),63)),''),'scholarship')
          ||'-'||left(c.intake,16);
        insert into public.programme(slug,org_id,name,type,disciplines,summary,official_home_url)
          values(slug,src.org_id,doc->>'title','scholarship','{general}',
            'Scholarship from '||left(src.organisation,100)||'. '||left(doc->>'eligibility',400)
            ||' Check the official page for full requirements.',doc->>'url') returning id into pid;
        insert into public.cycle(programme_id,source_id,label,deadline_on,official_url,benefit,fee_required,distribution_markets)
          values(pid,c.source_id,'Closing '||(doc->>'deadline_on'),(doc->>'deadline_on')::date,doc->>'url',
            doc->>'funding',false,'{NG}') returning id into cid;
        insert into public.cycle_evidence(cycle_id,field,url,quote,retrieved_at,added_by)
          select cid,k,doc->>'url',doc->'quotes'->>k,c.created_at,actor
          from unnest(array['deadline','eligibility','funding','fee']) k;
        if app.risk_floor(cid)>=20 then raise exception 'GB025 manual risk review required' using errcode='42501'; end if;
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

revoke all on function app.bind_scholarship_admin(text,uuid),app.scholarship_admin_active(text),
  app.invalidate_scholarship_page(),app.enable_scholarship_page(uuid),app.scholarship_ready(jsonb,text),
  public.ingest_scholarship(uuid,jsonb),public.scholarship_sources(),public.decide_scholarship(uuid,text,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.ingest_scholarship(uuid,jsonb),public.scholarship_sources(),
  public.decide_scholarship(uuid,text,text,text,text) to service_role;
