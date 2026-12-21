-- Install once on staging after staging-daily-digest.sql and staging-email-context.sql.
begin;
do $$ begin
  if to_regprocedure('app.staging_digest_items(timestamptz,boolean)') is null
     or to_regprocedure('public.staging_email_context(uuid)') is null
     or to_regprocedure('public.consume_dispatch_ticket(text)') is null then
    raise exception 'Requires staging daily digest, email context and tickets';
  end if;
end $$;
create or replace function app.daily_preview_sender(actor uuid) returns text
language sql stable set search_path = pg_catalog, pg_temp as $$
  select lower(btrim(u.email)) from auth.users u
  join public.staff st on st.user_id=u.id join public.member m on m.id=u.id
  where u.id=actor and st.role='admin' and m.deleted_at is null and u.email_confirmed_at is not null
    and nullif(btrim(u.email),'') is not null
    and not exists(select from public.suppression s where s.email=lower(btrim(u.email)))
$$;
revoke all on function app.daily_preview_sender(uuid) from public, anon, authenticated, service_role;

-- Bind the configured sender and owner identity to the one-use token. Recheck
-- the account and suppression at consumption, before selecting this edition.
create or replace function public.take_staging_daily_preview(p_hash text, p_actor uuid, p_sender text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare items jsonb;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_sender is null then return null; end if;
  if not public.consume_dispatch_ticket('daily-preview:' || encode(sha256(convert_to(
    p_hash || ':' || p_actor::text || ':' || p_sender,'UTF8')),'hex')) then return null; end if;
  if app.daily_preview_sender(p_actor) is distinct from p_sender then return null; end if;

  with edition as materialized (select app.staging_digest_items(now(),true) as payload)
  select jsonb_build_object('day',to_char(now() at time zone 'Africa/Lagos','YYYY-MM-DD'),
    'new',payload->'new','closing',payload->'closing','cycles',
    (select jsonb_object_agg(id,public.staging_email_context(id::uuid))
     from jsonb_object_keys(payload->'versions') as ids(id)))
  into items from edition where payload is not null;
  return coalesce(items,'{"empty":true}'::jsonb);
end $$;
revoke all on function public.take_staging_daily_preview(text,uuid,text) from public, anon, authenticated;
grant execute on function public.take_staging_daily_preview(text,uuid,text) to service_role;
notify pgrst, 'reload schema';
commit;
