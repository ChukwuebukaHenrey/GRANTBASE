-- Team G2 logic audit: shared helpers and fixtures. Applied by audit/repro/logic/run-sql.sh to a FRESH database
-- built from the shim + migrations only (no CI fixtures). Statements run in autocommit, so now() advances between them.
create schema r;
grant usage on schema r to anon, authenticated, service_role;

-- check(id, spec_holds, observed): prints SPEC-HOLDS or VIOLATION; never aborts, so every check runs.
create or replace function r.check(p_id text, p_holds boolean, p_observed text) returns text language plpgsql as $$
begin
  raise notice '% % | observed: %', case when p_holds then 'SPEC-HOLDS' else 'VIOLATION ' end, p_id, p_observed;
  return case when p_holds then 'SPEC-HOLDS ' else 'VIOLATION ' end || p_id;
end $$;
create or replace function r.as_user(p_role text, p_sub uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case when p_sub is null then '' else json_build_object('sub', p_sub)::text end, false);
  execute format('set role %I', p_role);
end $$;
-- run a statement as the current role and report OK/ERROR instead of aborting
create or replace function r.try(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql into v;
  return 'OK ' || coalesce(v, '');
exception when others then return 'ERROR ' || sqlerrm;
end $$;
grant execute on all functions in schema r to anon, authenticated, service_role;

insert into auth.users(id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000e1', 'editor-a@gb.test', '{"is_adult":"true"}'),
 ('00000000-0000-0000-0000-0000000000e2', 'editor-b@gb.test', '{"is_adult":"true"}'),
 ('00000000-0000-0000-0000-0000000000a1', 'admin@gb.test',    '{"is_adult":"true"}'),
 ('00000000-0000-0000-0000-0000000000b1', 'm1@example.test',  '{"is_adult":"true"}'),
 ('00000000-0000-0000-0000-0000000000b2', 'm2@example.test',  '{"is_adult":"true"}');
insert into public.staff(user_id, role) values
 ('00000000-0000-0000-0000-0000000000e1', 'editor'), ('00000000-0000-0000-0000-0000000000e2', 'editor'),
 ('00000000-0000-0000-0000-0000000000a1', 'admin');
insert into public.consent(subject_type, subject_id, purpose, granted, text_version, source) values
 ('member', '00000000-0000-0000-0000-0000000000b1', 'reminder_email', true, 'v1', 'fixture'),
 ('member', '00000000-0000-0000-0000-0000000000b2', 'reminder_email', true, 'v1', 'fixture');
-- G3 (wave 3): since 0009 a subdomain is trusted only when an admin lists it (SEC-44 fix); the fixtures' apply links are on
-- apply.example.org, so the organisation lists it (as the migration owner, i.e. a trusted writer).
insert into public.organisation(id, name, official_domain, verified_at, allowed_subdomains) values
 ('00000000-0000-0000-0000-00000000000a', 'Example Foundation', 'example.org', now(), '{apply.example.org}');

-- r.mk(n, deadline, apply_url, risk, rolling): programme + cycle + one evidence row, created as the migration owner.
create or replace function r.mk(n int, p_deadline timestamptz, p_apply text default 'https://apply.example.org/f',
                                p_risk int default 0, p_rolling boolean default false) returns uuid language plpgsql as $$
declare pid uuid := ('00000000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid;
        cid uuid := ('00000000-0000-0000-0002-' || lpad(n::text, 12, '0'))::uuid;
begin
  insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url)
  values (pid, 'prog-' || n, '00000000-0000-0000-0000-00000000000a', 'Programme ' || n, 'scholarship', '{engineering}',
          'An annual scholarship used by the logic audit fixtures; forty characters minimum.', 'https://example.org/p');
  insert into public.cycle(id, programme_id, label, deadline_at, rolling, official_url, apply_url, risk_score)
  values (cid, pid, '2027 intake', p_deadline, p_rolling, 'https://example.org/p', p_apply, p_risk);
  insert into public.cycle_evidence(cycle_id, field, url, quote) values (cid, 'deadline', 'https://example.org/p', 'Closes on the date shown.');
  return cid;
end $$;
create or replace function r.c(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0002-' || lpad(n::text, 12, '0'))::uuid $$;
grant execute on all functions in schema r to anon, authenticated, service_role;
