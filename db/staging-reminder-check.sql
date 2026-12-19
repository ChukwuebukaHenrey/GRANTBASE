-- Staging only. One private invocation, with no outbox, member or consent changes.
-- A dedicated ticket binds the mode, self-addressed sender and published cycle.
-- As with enqueue_staging_dispatch(), the net queue carries no reusable key.
do $$ begin
  if to_regprocedure('app.enqueue_staging_dispatch()') is null then
    raise exception 'Requires staging dispatch';
  end if;
end $$;
create or replace function app.enqueue_staging_reminder_check(p_admin uuid, p_live boolean default false)
returns bigint language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  mode text := case when p_live then 'live' else 'sandbox' end;
  sender text;
  cycle uuid;
  rid bigint;
  purpose text;
begin
  select lower(trim(u.email)) into sender
    from auth.users u join public.staff st on st.user_id=u.id
    join public.member m on m.id=u.id
    where u.id=p_admin and st.role='admin' and m.deleted_at is null
      and u.email_confirmed_at is not null and nullif(trim(u.email),'') is not null
      and not exists(select 1 from public.suppression s where s.email=lower(trim(u.email)));
  if sender is null then raise exception 'Eligible confirmed staging administrator required'; end if;
  select v.cycle_id into cycle from public.v_public_cycle v
    where v.status='published' and (v.doc->>'deadline_at')::timestamptz > now() + interval '5 minutes'
    order by (v.doc->>'deadline_at')::timestamptz, v.cycle_id limit 1;
  if cycle is null then raise exception 'No upcoming timed listing'; end if;
  select net.http_post(
    url := 'https://gucafmihsysrqftdeico.supabase.co/functions/v1/dispatcher?reminder=' || mode || '&cycle=' || cycle,
    headers := jsonb_build_object('Authorization','Bearer ' || token,'Content-Type','application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 25000
  ) into strict rid;
  purpose := encode(sha256(convert_to(token,'UTF8')),'hex') || ':' || mode || ':' || cycle || ':' || sender;
  insert into app.dispatch_ticket(digest,expires_at,request_id) values
    ('reminder:' || encode(sha256(convert_to(purpose,'UTF8')),'hex'),clock_timestamp()+interval '60 seconds',rid);
  return rid;
end $$;
revoke all on function app.enqueue_staging_reminder_check(uuid,boolean) from public, anon, authenticated, service_role;
