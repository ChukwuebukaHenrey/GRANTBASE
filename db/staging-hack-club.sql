-- Staging only. One daily snapshot of the permitted public API, never a publication.
-- https://hackathons.hackclub.com/data/ requires a linked Hack Club Hackathons credit.
do $$ begin
  if to_regprocedure('app.enqueue_staging_dispatch()') is null then
    raise exception 'Requires staging dispatch';
  end if;
end $$;
create table if not exists app.hack_club_snapshot (
  singleton boolean primary key default true check (singleton),
  checked_at timestamptz not null default now(),
  leads jsonb not null check (jsonb_typeof(leads)='array' and jsonb_array_length(leads)<=250 and octet_length(leads::text)<=262144)
);
alter table app.hack_club_snapshot enable row level security;
revoke all on app.hack_club_snapshot from public, anon, authenticated, service_role;
create or replace function app.enqueue_hack_club() returns bigint
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  rid bigint;
begin
  select net.http_post(
    url := 'https://gucafmihsysrqftdeico.supabase.co/functions/v1/dispatcher?source=hack-club',
    headers := jsonb_build_object('Authorization','Bearer ' || token,'Content-Type','application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 26000
  ) into strict rid;
  insert into app.dispatch_ticket values
    ('hack-club:' || encode(sha256(convert_to(token,'UTF8')),'hex'),clock_timestamp()+interval '60 seconds',rid);
  return rid;
end $$;
revoke all on function app.enqueue_hack_club() from public, anon, authenticated, service_role;

create or replace function public.store_hack_club(p_leads jsonb) returns boolean
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into app.hack_club_snapshot(leads) values (p_leads)
  on conflict (singleton) do update set checked_at=now(), leads=excluded.leads returning true
$$;
revoke all on function public.store_hack_club(jsonb) from public, anon, authenticated;
grant execute on function public.store_hack_club(jsonb) to service_role;

create or replace function public.latest_hack_club() returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select jsonb_build_object('checked_at',checked_at,'leads',leads)
  from app.hack_club_snapshot where app.is_staff() and checked_at>now()-interval '26 hours'
$$;
revoke all on function public.latest_hack_club() from public, anon, service_role;
grant execute on function public.latest_hack_club() to authenticated;
select cron.schedule('hack-club-review','15 5 * * *','select app.enqueue_hack_club()');
notify pgrst, 'reload schema';
