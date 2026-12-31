-- Only the paired owner may reopen previously delivered review cards. A fresh
-- card replaces the selected keyboard without changing the original decision or expiry.
create function public.telegram_review_list(p_chat_hash text,p_offset int)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid:=app.feedback_actor(p_chat_hash);
begin
  if actor is null or p_offset is null or p_offset not between 0 and 99999
    then return '{"status":"forbidden"}'; end if;
  return (with targets as materialized (
    select r.id,p.name as title,r.status,
      exists(select from app.listing_feedback f where f.cycle_id=c.id and f.resolved_at is null) as feedback,
      exists(select from public.edge_blocklist b where b.cycle_id=c.id) as held,
      exists(select from app.review_steps s where s.review_id=r.id and s.revision=r.revision) as prepared
    from app.cycle_review r join public.cycle c on c.id=r.cycle_id join public.programme p on p.id=c.programme_id
    where r.admin_id=actor and r.nonce_hash is not null and r.status in ('pending','approved')
      and r.expires_at>statement_timestamp()
  ), page as (
    select * from targets order by (status='approved') desc,feedback desc,title,id limit 8 offset p_offset
  ) select jsonb_build_object('status','ok','total',(select count(*) from targets),
    'items',coalesce(jsonb_agg(page order by (status='approved') desc,feedback desc,title,id),'[]')) from page);
end $$;

create function public.refresh_telegram_review(p_chat_hash text,p_id uuid,p_nonce_hash text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid:=app.feedback_actor(p_chat_hash); card jsonb;
begin
  if actor is null or (p_nonce_hash is not null and p_nonce_hash!~'^[a-f0-9]{64}$') then return null; end if;
  perform 1 from public.cycle c join app.cycle_review r on r.cycle_id=c.id
    where r.id=p_id and r.admin_id=actor for update of c;
  if not found then return null; end if;
  perform 1 from app.cycle_review r where r.id=p_id and r.admin_id=actor and r.nonce_hash is not null
    and r.status in ('pending','approved') and r.expires_at>clock_timestamp() for update;
  if not found then return null; end if;
  card:=app.cycle_review_card(p_id);
  if card is null then return null; end if;
  -- Preview with null and keep the old keyboard usable until Telegram
  -- acknowledges delivery. Recheck the same immutable review on activation.
  if p_nonce_hash is not null then
    update app.cycle_review set nonce_hash=p_nonce_hash where id=p_id;
  end if;
  return card||jsonb_build_object('feedback_open',exists(select from app.listing_feedback f
    where f.cycle_id=(card->>'cycle_id')::uuid and f.resolved_at is null));
end $$;

revoke all on function public.telegram_review_list(text,int),public.refresh_telegram_review(text,uuid,text)
  from public,anon,authenticated;
grant execute on function public.telegram_review_list(text,int),public.refresh_telegram_review(text,uuid,text)
  to service_role;
notify pgrst,'reload schema';
