-- /find is a separate, explicit request to look up a public topic. It
-- authorises neither a read nor a source grant. No search snippets are stored.
alter table app.intake_work add column searched text[] not null default '{}';

create function public.request_owner_search(p_chat_hash text,p_ref text,p_update bigint,p_host text,p_query text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare ticket uuid;
begin
  if (p_update>=0 and p_host ~ '^[a-z0-9.-]{4,120}$' and app.intake_url('https://'||p_host||'/notices')
      and not app.is_secondary_url('https://'||p_host||'/notices') and p_query ~ '^[a-zA-Z][a-zA-Z0-9 -]{3,89}$'
      and p_query !~* '[0-9]{5}|[a-zA-Z0-9]{26}|token|password|secret|bearer|api[- ]?key') is not true
    then return false; end if;
  perform 1 from app.scholarship_admin a join public.staff s on s.user_id=a.admin_id
    where a.chat_hash=p_chat_hash and s.role='admin' for share of a,s;
  if not found then return false; end if;
  ticket:=app.held_owner_ticket(p_chat_hash,p_ref);
  perform 1 from app.telegram_intake i join app.intake_work w using(id)
    where i.id=ticket and i.chat_hash=p_chat_hash and i.status='held' and i.candidate_id is null
      and i.sent_at>now()-interval '24 hours' and p_update>greatest(i.update_id,w.last_command)
      and i.reason is distinct from 'Declined by owner.' for update of i,w;
  if not found then return false; end if;
  update app.intake_work set request=jsonb_build_object('search',jsonb_build_object('query',p_query,'host',p_host)),
    offer=null,nonce_hash=null,last_command=p_update,searched='{}' where id=ticket;
  update app.telegram_intake set status='queued',notified=null,task=null,lease=null,next_at=now(),attempts=0,reason=null
    where id=ticket;
  return true;
end $$;

-- Two counters, no customer data. Separate from the scheduled research
-- receipt: a pasted link must never consume or close the morning job.
create table app.intake_search_budget (
  provider text primary key check(provider in ('tavily','firecrawl')),
  day date not null,
  daily integer not null default 0 check(daily between 0 and 4),
  monthly integer not null default 0 check(monthly between 0 and 50),
  total bigint not null default 0 check(total>=0 and (provider<>'firecrawl' or total<=40))
);
alter table app.intake_search_budget enable row level security;
revoke all on app.intake_search_budget from public,anon,authenticated,service_role;

create function public.reserve_intake_discovery(p_chat_hash text,p_id uuid,p_lease uuid,p_provider text,p_units int)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare today date:=(statement_timestamp() at time zone 'Africa/Lagos')::date;
begin
  if ((p_provider='tavily' and p_units=1) or (p_provider='firecrawl' and p_units=2)) is not true
    or not app.scholarship_admin_active(p_chat_hash) then return false; end if;
  -- At most one request per provider per explicit search, even after
  -- worker retries. A timed-out request may have used the free allowance.
  perform 1 from app.telegram_intake i join app.intake_work w using(id)
    where i.id=p_id and i.chat_hash=p_chat_hash and i.lease=p_lease and i.next_at>now()
      and i.status='queued' and i.task='queued' and i.sent_at>now()-interval '24 hours'
      and i.candidate_id is null and not (p_provider=any(w.searched))
      and (w.request ? 'search' or app.url_host(w.target)='nlngscholarships.smapply.io')
    for update of i,w;
  if not found then return false; end if;
  insert into app.intake_search_budget as b(provider,day,daily,monthly,total)
    values(p_provider,today,p_units,p_units,p_units)
    on conflict(provider) do update set day=today,
      daily=case when b.day=today then b.daily+p_units else p_units end,
      monthly=case when date_trunc('month',b.day)=date_trunc('month',today) then b.monthly+p_units else p_units end,
      total=b.total+p_units
    where b.day<=today and (b.day<today or b.daily+p_units<=4)
      and (date_trunc('month',b.day)<date_trunc('month',today) or b.monthly+p_units<=50)
      and (b.provider<>'firecrawl' or b.total+p_units<=40);
  if not found then return false; end if;
  update app.intake_work set searched=array_append(searched,p_provider) where id=p_id;
  return true;
end $$;
revoke all on function public.request_owner_search(text,text,bigint,text,text),
  public.reserve_intake_discovery(text,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.request_owner_search(text,text,bigint,text,text),
  public.reserve_intake_discovery(text,uuid,uuid,text,integer) to service_role;
