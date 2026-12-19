-- Keep the existing priority, consent, locking and single-use token rules from 0008.
create or replace function public.outbox_claim(p_channel text, p_remaining int, p_reserve int, p_limit int default 100)
returns setof public.outbox language plpgsql security definer set search_path = public, pg_temp as $$
declare n_high int; r record; tok text;
begin
  update public.outbox o set status = 'skipped', last_error = 'suppressed'
   where o.status = 'pending' and o.channel = 'email' and o.priority <> 'P0'
     and exists (select 1 from public.suppression s where s.email = lower(o.recipient));
  update public.outbox o set status = 'skipped', last_error = 'not an active subscriber'
   where o.status = 'pending' and o.channel = 'email' and o.priority in ('P3','P4') and o.member_id is null
     and not exists (select 1 from public.subscriber s where s.email = lower(o.recipient) and s.status = 'active');

  create temporary table if not exists _gb_claimed (id bigint not null, token text) on commit drop;
  -- Clear only rows from this transaction's previous claim. The Data API rejects unqualified deletes.
  delete from pg_temp._gb_claimed where id is not null;
  with picked as (
    select id from public.outbox
     where status = 'pending' and channel = p_channel and next_attempt_at <= now() and priority in ('P0','P1')
     order by case when priority = 'P0' and template <> 'subscribe_confirm' then 0 when priority = 'P1' then 1 else 2 end, created_at
     limit greatest(0, least(p_limit, p_remaining))
     for update skip locked)
  insert into pg_temp._gb_claimed(id) select id from picked;
  select count(*) into n_high from pg_temp._gb_claimed;
  with picked as (
    select id from public.outbox
     where status = 'pending' and channel = p_channel and next_attempt_at <= now() and priority in ('P2','P3','P4')
     order by priority, created_at limit greatest(0, least(p_limit - n_high, p_remaining - n_high - p_reserve))
     for update skip locked)
  insert into pg_temp._gb_claimed(id) select id from picked;

  update public.outbox o set status = 'sending', attempts = attempts + 1, claimed_at = now(), handed_at = null,
         payload = o.payload - 'token'
    from pg_temp._gb_claimed c where o.id = c.id;

  for r in select o.id, o.payload, o.recipient from public.outbox o join pg_temp._gb_claimed c on c.id = o.id
            where o.template = 'subscribe_confirm' loop
    tok := app.random_token();
    update public.subscriber s set confirm_token_hash = app.sha256_hex(tok), confirm_sent_at = now()
     where s.status = 'pending'
       and (s.id::text = r.payload ->> 'subscriber_id' or (r.payload ->> 'subscriber_id' is null and s.email = lower(r.recipient)));
    if found then
      update pg_temp._gb_claimed set token = tok where id = r.id;
    else
      update public.outbox set status = 'skipped', last_error = 'subscriber no longer pending' where id = r.id;
      delete from pg_temp._gb_claimed where id = r.id;
    end if;
  end loop;

  return query
    select (case when c.token is null then o
                 else jsonb_populate_record(o, jsonb_build_object('payload', o.payload || jsonb_build_object('token', c.token))) end).*
    from public.outbox o join pg_temp._gb_claimed c on c.id = o.id;
end $$;
