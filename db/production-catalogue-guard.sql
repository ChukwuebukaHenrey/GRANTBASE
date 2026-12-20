-- Hosted staging and production. Apply after the standard migrations.
-- The disposable database suite deliberately publishes reserved test domains.
-- Keep scripts/lib.ts screenCatalogue as the independent build-time backstop.
-- This guard only checks new approvals. Drafts and prior snapshots are unchanged.
create or replace function app.catalogue_fixture_reason(doc jsonb) returns text
language sql immutable strict security invoker set search_path = pg_catalog, pg_temp as $$
  -- Match the build's string walker: array elements inherit the parent key,
  -- while object values use their own key. Keys themselves are never markers.
  with recursive nodes(k, v) as (
    select ''::text, doc
    union all
    select child.k, child.v
      from nodes n cross join lateral (
        select key, value from jsonb_each(case when jsonb_typeof(n.v) = 'object' then n.v else '{}'::jsonb end)
        union all
        select n.k, value from jsonb_array_elements(case when jsonb_typeof(n.v) = 'array' then n.v else '[]'::jsonb end)
      ) child(k, v)
  ), strings as (
    select k, v #>> '{}' as val from nodes where jsonb_typeof(v) = 'string'
  )
  select case
    when doc ? 'fixture_marker' then 'Remove the fixture marker.'
    when position('(TEST)' in doc ->> 'programme_name') > 0 then 'Remove (TEST) from the programme name.'
    when position('(TEST)' in doc ->> 'org_name') > 0 then 'Remove (TEST) from the organisation name.'
    when exists (select 1 from strings where position('GRANTBASE-FIXTURE' in val) > 0
                                       or position('[TEST FIXTURE]' in val) > 0)
      then 'Replace the test data in the listing or its evidence.'
    when exists (select 1 from strings where k ~* '(^|_)(url|href|link)$' and val ~* '^https?://'
                   and app.browser_host(val) ~* '(^|[.])(example[.](com|org|net)|example|test|invalid|localhost)$')
      then 'Replace reserved test links with verified organiser or evidence links.'
  end
$$;

create or replace function app.guard_catalogue_fixture() returns trigger
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
declare
  reason text := app.catalogue_fixture_reason(new.snapshot);
begin
  if reason is not null then
    raise exception 'GB088 %', reason using errcode = '23514';
  end if;
  return new;
end $$;

revoke all on function app.catalogue_fixture_reason(jsonb), app.guard_catalogue_fixture()
  from public, anon, authenticated, service_role;

-- Sort after the earlier approval checks and before any AFTER INSERT actions.
create or replace trigger publication_version_screen_fixture before insert on public.publication_version
  for each row execute function app.guard_catalogue_fixture();
