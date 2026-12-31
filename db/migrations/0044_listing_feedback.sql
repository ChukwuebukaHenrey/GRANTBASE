-- A private editorial note should suspend only a future Telegram publication.
-- A changed catalogue, privileged source, or decision on save would be a defect.
create table app.listing_feedback (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references public.cycle(id) on delete cascade,
  admin_id uuid not null references public.staff(user_id) on delete cascade,
  update_id bigint not null check(update_id>=0),
  topic text not null check(topic in ('placement','broken','closed','details','other')),
  suggested_type text references public.opp_type(code),
  note text not null check(length(btrim(note)) between 1 and 800),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique(admin_id,update_id)
);
create index listing_feedback_open on app.listing_feedback(cycle_id,created_at desc) where resolved_at is null;
create index listing_feedback_queue on app.listing_feedback(admin_id,created_at desc,id);

-- Stale reviews lose their nonce and live notices have no review at all.
-- Keep the owner and cycle after the short-lived delivery log is pruned.
create table app.feedback_notice (
  cycle_id uuid primary key references public.cycle(id) on delete cascade,
  admin_id uuid not null references public.staff(user_id) on delete cascade
);
alter table app.listing_feedback enable row level security;
alter table app.feedback_notice enable row level security;
revoke all on app.listing_feedback,app.feedback_notice from public,anon,authenticated,service_role;

create function app.remember_feedback_notice() returns trigger
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  insert into app.feedback_notice(cycle_id,admin_id)
    select c.id,a.admin_id from app.scholarship_admin a
      left join app.cycle_review r on new.kind='review' and r.id=new.target and r.admin_id=a.admin_id
      join public.cycle c on c.id=case when new.kind='review' then r.cycle_id else new.target end
    on conflict(cycle_id) do update set admin_id=excluded.admin_id;
  return new;
end $$;

create function app.install_feedback_notices() returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if to_regclass('app.scholarship_job') is null then return; end if;
  create or replace trigger remember_feedback_notice after update on app.scholarship_job
    for each row when (new.kind in ('live_notice','review') and old.finished_at is null and new.finished_at is not null
      and new.attempts>0 and not new.failed) execute function app.remember_feedback_notice();
  insert into app.feedback_notice(cycle_id,admin_id)
    select c.id,a.admin_id from app.scholarship_job j cross join app.scholarship_admin a
      left join app.cycle_review r on j.kind='review' and r.id=j.target and r.admin_id=a.admin_id
      join public.cycle c on c.id=case when j.kind='review' then r.cycle_id else j.target end
      where j.kind in ('live_notice','review') and j.finished_at is not null and j.attempts>0 and not j.failed
    on conflict do nothing;
end $$;
select app.install_feedback_notices();

-- Both save and Verify lock the same cycle. A refusal here rolls back the
-- entire publication subtransaction in 0043, including the build and evidence.
create function app.check_listing_feedback() returns trigger
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if exists(select from app.listing_feedback where cycle_id=new.cycle_id and resolved_at is null) then
    raise exception 'GB082 Resolve open feedback in /feedback before publishing.';
  end if;
  return new;
end $$;
create trigger check_listing_feedback before update of status on app.cycle_review
  for each row when (new.status='published' and old.status='approved') execute function app.check_listing_feedback();

create function app.feedback_actor(p_chat_hash text) returns uuid
language sql set search_path=pg_catalog,pg_temp as $$
  select a.admin_id from app.scholarship_admin a join public.staff s on s.user_id=a.admin_id
    where a.chat_hash=p_chat_hash and s.role='admin' for share of a,s
$$;

create function app.feedback_cards(actor uuid)
returns table(cycle_id uuid,title text,official_url text,slug text,current_type text,cycle_status text)
language sql stable set search_path=pg_catalog,pg_temp as $$
  select c.id,p.name,c.official_url,p.slug,p.type,c.status from public.cycle c
    join public.programme p on p.id=c.programme_id join (
      select cycle_id from app.cycle_review where admin_id=actor and nonce_hash is not null
      union select cycle_id from app.feedback_notice where admin_id=actor
    ) sent on sent.cycle_id=c.id
$$;

create function public.listing_feedback_targets(p_chat_hash text,p_offset int default 0,p_cycle_id uuid default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid:=app.feedback_actor(p_chat_hash);
begin
  if actor is null then return '{"status":"forbidden"}'; end if;
  return (with targets as materialized (
    select * from app.feedback_cards(actor) where p_cycle_id is null or cycle_id=p_cycle_id
  ), page as (
    select * from targets order by title,cycle_id limit 10 offset greatest(0,p_offset)
  ), items as (
    select p.*,coalesce(i.open_count,0) as open_count,i.topic,i.suggested_type from page p
      left join lateral (
        select count(*) over() as open_count,f.topic,f.suggested_type from app.listing_feedback f
          where f.cycle_id=p.cycle_id and f.admin_id=actor and f.resolved_at is null
          order by f.created_at desc,f.id limit 1
      ) i on true
  ) select jsonb_build_object('status','ok','total',(select count(*) from targets),
      'items',coalesce(jsonb_agg(items order by title,cycle_id),'[]')) from items);
end $$;

create function public.listing_feedback_queue(p_chat_hash text,p_offset int default 0,p_cycle_id uuid default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid:=app.feedback_actor(p_chat_hash);
begin
  if actor is null then return '{"status":"forbidden"}'; end if;
  return (with pending as materialized (
    select f.id,f.cycle_id,p.name as title,p.slug,p.type as current_type,c.status as cycle_status,c.official_url,
      f.note,f.topic,f.suggested_type,f.created_at
      from app.listing_feedback f join public.cycle c on c.id=f.cycle_id join public.programme p on p.id=c.programme_id
      where f.admin_id=actor and f.resolved_at is null and (p_cycle_id is null or f.cycle_id=p_cycle_id)
  ), page as (select * from pending order by created_at desc,id limit 3 offset greatest(0,p_offset))
    select jsonb_build_object('status','ok','total',(select count(*) from pending),
      'items',coalesce(jsonb_agg(page order by created_at desc,id),'[]')) from page);
end $$;

create function app.feedback_receipt(item app.listing_feedback,state text) returns jsonb
language sql stable set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('status',state,'id',item.id,'cycle_id',c.id,'title',p.name,
    'topic',item.topic,'suggested_type',item.suggested_type,'current_type',p.type,'slug',p.slug,'cycle_status',c.status,
    'open_count',(select count(*) from app.listing_feedback where cycle_id=c.id and admin_id=item.admin_id and resolved_at is null))
    from public.cycle c join public.programme p on p.id=c.programme_id where c.id=item.cycle_id
$$;

create function public.save_listing_feedback(
  p_chat_hash text,p_update_id bigint,p_sent_at bigint,p_note text,p_topic text,p_suggested_type text default null,
  p_cycle_id uuid default null,p_review_id uuid default null,p_nonce_hash text default null,
  p_title text default null,p_official_url text default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid:=app.feedback_actor(p_chat_hash); item app.listing_feedback; target uuid;
  cleaned text:=btrim(regexp_replace(p_note,E'[\\r\\n\\t ]+',' ','g'));
begin
  if actor is null then return '{"status":"forbidden"}'; end if;
  if (p_update_id>=0 and p_sent_at between extract(epoch from now())::bigint-86400 and extract(epoch from now())::bigint+60
    and length(p_note)<=800 and length(cleaned)>0 and cleaned !~ '[[:cntrl:]]'
    and cleaned !~ U&'[\200B-\200F\202A-\202E\2066-\2069\FEFF]'
    and cleaned !~* '([[:alnum:]_.+-]+@[[:alnum:].-]+[.][a-z]+|[0-9]{10,}|(password|token|secret|api[_-]?key|session)[ ]*[:=]|bearer[ ]+|sk-[a-z0-9_-]{12,})'
    and p_topic in ('placement','broken','closed','details','other')
    and (p_suggested_type is null or exists(select from public.opp_type where code=p_suggested_type))
    and num_nonnulls(p_cycle_id,p_review_id,p_title)=1
    and (p_review_id is null)=(p_nonce_hash is null)
    and (p_official_url is null or p_title is not null)
  ) is not true then return '{"status":"invalid"}'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_chat_hash,44));
  select * into item from app.listing_feedback where admin_id=actor and update_id=p_update_id;
  if found then return app.feedback_receipt(item,'replay'); end if;

  if p_review_id is not null then
    select cycle_id into target from app.cycle_review
      where id=p_review_id and admin_id=actor and nonce_hash=p_nonce_hash;
  else
    select case when count(*)=1 then (array_agg(cycle_id))[1] end into target
      from app.feedback_cards(actor)
      where cycle_id=p_cycle_id or (title=p_title and (p_official_url is null or official_url=p_official_url));
  end if;
  perform 1 from public.cycle where id=target for update;
  if not found then return '{"status":"unavailable"}'; end if;

  delete from app.listing_feedback where resolved_at<now()-interval '30 days';
  if (select count(*) from app.listing_feedback where admin_id=actor and created_at>now()-interval '1 day')>=100
    or pg_database_size(current_database())>=400*1024*1024 then return '{"status":"limit"}'; end if;
  insert into app.listing_feedback(cycle_id,admin_id,update_id,note,topic,suggested_type)
    values(target,actor,p_update_id,cleaned,p_topic,p_suggested_type) returning * into item;
  return app.feedback_receipt(item,'saved');
end $$;

create function public.resolve_listing_feedback(p_chat_hash text,p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid:=app.feedback_actor(p_chat_hash); item app.listing_feedback;
begin
  if actor is null then return '{"status":"forbidden"}'; end if;
  perform 1 from public.cycle c join app.listing_feedback f on f.cycle_id=c.id
    where f.id=p_id and f.admin_id=actor for update of c;
  if not found then return '{"status":"unavailable"}'; end if;
  update app.listing_feedback set resolved_at=coalesce(resolved_at,now())
    where admin_id=actor and id=p_id returning * into item;
  return app.feedback_receipt(item,'resolved');
end $$;

revoke all on function app.remember_feedback_notice(),app.install_feedback_notices(),app.check_listing_feedback(),
  app.feedback_actor(text),app.feedback_cards(uuid),app.feedback_receipt(app.listing_feedback,text)
  from public,anon,authenticated,service_role;
revoke all on function public.listing_feedback_targets(text,int,uuid),public.listing_feedback_queue(text,int,uuid),
  public.save_listing_feedback(text,bigint,bigint,text,text,text,uuid,uuid,text,text,text),public.resolve_listing_feedback(text,uuid)
  from public,anon,authenticated;
grant execute on function public.listing_feedback_targets(text,int,uuid),public.listing_feedback_queue(text,int,uuid),
  public.save_listing_feedback(text,bigint,bigint,text,text,text,uuid,uuid,text,text,text),public.resolve_listing_feedback(text,uuid)
  to service_role;
notify pgrst,'reload schema';
