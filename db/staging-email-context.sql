-- Staging only. Install after staging-dispatch.sql and staging-go.sql and
-- before the dispatcher. Do not change the public resolver or production mail.
begin;
do $$ begin
  if to_regprocedure('app.enqueue_staging_dispatch()') is null
     or to_regprocedure('app.staging_destination(uuid)') is null then
    raise exception 'Requires staging dispatch and staging-go';
  end if;
end $$;

-- Read both functions in one snapshot. If Pages would refuse a redirect,
-- keep the approved listing, deadlines and fee information but omit its CTA.
create or replace function public.staging_email_context(p_cycle uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select case when app.staging_destination(p_cycle) is null
    then public.email_context(p_cycle) - 'go_url'
    else public.email_context(p_cycle) end
$$;
revoke all on function public.staging_email_context(uuid) from public, anon, authenticated;
grant execute on function public.staging_email_context(uuid) to service_role;
notify pgrst, 'reload schema';
commit;
