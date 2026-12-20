-- GB-F-066 / N-1. Check exact overloads (not just names), invoker/definer mode,
-- and execute grants for the RPC and policy helpers used by the shipped apps.
-- Run after the normal migration/test setup as the test DB owner.

with expected(signature, is_definer, anon_exec, auth_exec, service_exec) as (
  values
    -- The helper changed to SECURITY DEFINER in 0009 to read shared-host policy.
    ('app.host_allowed(text,text,text[])', true,  false, true,  true),
    ('app.trusted_writer()',              false, false, true,  true),
    ('app.is_staff()',                    true,  true,  true,  true),
    ('app.is_admin()',                    true,  true,  true,  true),

    -- Both deployed redirect RPC signatures are server-only overloads.
    ('public.go_resolve(uuid,text,text,text,boolean,text,bigint)', true, false, false, true),
    ('public.go_resolve(uuid,text,text,text,boolean,text)',        true, false, false, true),
    ('public.go_resolve(uuid,text,text,text,boolean,text,bigint,text)', true, false, false, true),

    -- Browser editor RPCs deliberately run with invoker rights and authenticated grants.
    ('public.load_editor_draft(uuid)',                         false, false, true, false),
    ('public.save_editor_draft(uuid,text,jsonb,jsonb,jsonb)',  false, false, true, false),
    ('public.publish_editor_draft(uuid,text,boolean)',         false, false, true, false),
    ('public.withdraw_editor_draft(uuid,text,text)',           false, false, true, false),
    ('public.propose_editor_eligibility(uuid,text,bigint,text,text[])', false, false, true, false),
    ('public.verify_editor_eligibility(uuid,text,bigint,text,text[])',  false, false, true, false),
    ('public.editor_eligibility_coverage()',                   false, false, true, false),
    ('public.my_settings()',                     true, false, true, true),
    ('public.set_reminder_consent(boolean,text)', true, false, true, true),
    ('public.create_calendar_token(text)',        true, false, true, true),
    ('public.delete_me()',                        true, false, true, true),
    ('public.finish_google_signup(boolean)',      true, false, true, false),

    -- Worker RPCs are callable only with its service credential; the unsubscribe
    -- wrapper is SECURITY INVOKER and delegates to its service-only app function.
    ('public.submit_report(uuid,text,text,text)', true, false, false, true),
    ('public.submit_listing(text,text,text,text,text,text,text)', true, false, false, true),
    ('public.submit_enquiry(text,text,text,text,text)', true, false, false, true),
    ('public.subscribe_request(text,text[],text,text,text,text)', true, false, false, true),
    ('public.subscribe_confirm(text)', true, false, false, true),
    ('public.unsubscribe(text)', true, false, false, true),
    ('public.calendar_feed(text)', true, false, false, true),
    ('public.record_bounce(text,text)', true, false, false, true),
    ('public.record_payment(text,uuid,integer,jsonb)', true, false, false, true),
    ('public.record_email_unsubscribe(text,timestamp with time zone)', false, false, false, true)
), checked as (
  select e.signature,
         to_regprocedure(e.signature) as oid,
         e.is_definer, e.anon_exec, e.auth_exec, e.service_exec
  from expected e
)
select t.ok(not exists (
  select 1 from checked c
  where c.oid is null
     or (select p.prosecdef from pg_proc p where p.oid = c.oid) is distinct from c.is_definer
     or has_function_privilege('anon', c.oid, 'execute') is distinct from c.anon_exec
     or has_function_privilege('authenticated', c.oid, 'execute') is distinct from c.auth_exec
     or has_function_privilege('service_role', c.oid, 'execute') is distinct from c.service_exec
), 'N-1 exact RPC identities, invoker/definer modes, and role grants match the packaged contract');

-- A second overload can silently widen PostgREST dispatch or inherit weaker grants.
-- These public RPC names must have precisely the listed overload count.
with expected(name, overloads) as (values
  ('go_resolve', 3),
  ('host_allowed', 1),
  ('trusted_writer', 1),
  ('load_editor_draft', 1),
  ('save_editor_draft', 1),
  ('publish_editor_draft', 1),
  ('withdraw_editor_draft', 1),
  ('propose_editor_eligibility', 1),
  ('verify_editor_eligibility', 1),
  ('editor_eligibility_coverage', 1),
  ('my_settings', 1),
  ('set_reminder_consent', 1),
  ('create_calendar_token', 1),
  ('delete_me', 1),
  ('finish_google_signup', 1),
  ('submit_report', 1),
  ('submit_listing', 1),
  ('submit_enquiry', 1),
  ('subscribe_request', 1),
  ('subscribe_confirm', 1),
  ('unsubscribe', 1),
  ('calendar_feed', 1),
  ('record_bounce', 1),
  ('record_payment', 1),
  ('record_email_unsubscribe', 1)
)
select t.ok(not exists (
  select 1 from expected e
  where (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
         where n.nspname = case when e.name in ('host_allowed','trusted_writer') then 'app' else 'public' end
           and p.proname=e.name) <> e.overloads
), 'N-1 packaged RPC/helper names have no unreviewed overloads');
