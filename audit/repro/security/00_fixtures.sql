-- SEC audit fixtures (G1). Applied ONCE to a throwaway DB built from db/test/00_supabase_shim.sql + db/migrations/*.
-- NOT wired into CI. Each secNN_*.sql script then runs inside BEGIN ... ROLLBACK against this baseline.
\set QUIET on
create schema if not exists r;
-- impersonate a PostgREST caller exactly like db/test/10_tests.sql (t.as_user)
create or replace function r.as_user(p_role text, p_sub uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case when p_sub is null then '' else json_build_object('sub', p_sub)::text end, false);
  execute format('set role %I', p_role);
end $$;
-- r.verdict(vulnerable, id, what): prints the observed outcome against the expected-secure outcome; never aborts.
create or replace function r.verdict(p_vulnerable boolean, p_id text, p_what text) returns void language plpgsql as $$
begin
  if p_vulnerable then raise notice 'VULNERABLE  % : %', p_id, p_what;
  else raise notice 'secure      % : %', p_id, p_what; end if;
end $$;
grant usage on schema r to anon, authenticated, service_role;
grant execute on all functions in schema r to anon, authenticated, service_role;

insert into auth.users(id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000e1', 'editor1@grantbase.test', '{"is_adult":"true"}'),
 ('00000000-0000-0000-0000-0000000000e2', 'editor2@grantbase.test', '{"is_adult":"true"}'),
 ('00000000-0000-0000-0000-0000000000a1', 'admin@grantbase.test',   '{"is_adult":"true"}'),
 ('00000000-0000-0000-0000-0000000000b1', 'm1@example.test',        '{"is_adult":"true"}'),
 ('00000000-0000-0000-0000-0000000000b2', 'm2@example.test',        '{"is_adult":"true"}');
insert into public.staff(user_id, role) values
 ('00000000-0000-0000-0000-0000000000e1', 'editor'), ('00000000-0000-0000-0000-0000000000e2', 'editor'),
 ('00000000-0000-0000-0000-0000000000a1', 'admin');
-- G3 (cycle 2, wave 3): since 0009 a subdomain of the official domain is trusted only when an admin lists it (SEC-44 fix),
-- so the fixture organisation lists apply.example.org, which C1's apply link uses. The column does not exist before 0009;
-- to replay a pre-0009 database use this file as of commit 109377c (single-column insert).
insert into public.organisation(id, name, official_domain, allowed_subdomains) values
 ('00000000-0000-0000-0000-00000000000a', 'Example Foundation', 'example.org', '{apply.example.org}');
insert into public.programme(id, slug, org_id, name, type, disciplines, summary, official_home_url) values
 ('00000000-0000-0000-0000-0000000000f1', 'example-undergrad-scholarship', '00000000-0000-0000-0000-00000000000a',
  'Example Undergraduate Scholarship', 'scholarship', '{engineering}',
  'An annual tuition scholarship for Nigerian engineering undergraduates in 200 to 400 level.', 'https://example.org/scholarship');
-- C1: a clean, published, low-risk listing (published by editor1 at fixture time)
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000f1', '2027 intake', now() + interval '20 days',
  'https://example.org/scholarship', 'https://apply.example.org/form');
insert into public.cycle_evidence(cycle_id, field, url, quote) values
 ('00000000-0000-0000-0000-0000000000c1', 'deadline', 'https://example.org/scholarship', 'Applications close on the date shown.');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select public.publish_cycle('00000000-0000-0000-0000-0000000000c1');
reset role;
-- member m1 saves C1 and opts into reminders
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000b1');
insert into public.save(member_id, cycle_id) values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000c1');
select public.set_reminder_consent(true, 'v1');
reset role;
select set_config('request.jwt.claims', '', false);
