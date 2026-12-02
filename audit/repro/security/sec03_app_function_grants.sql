-- SEC-03  SECURITY DEFINER helpers created in 0003 (app.set_status, app.notify_savers, app.enqueue_build, plus app.sha256_hex,
-- app.site_origin) keep Postgres' default EXECUTE-to-PUBLIC grant. 0002 revoked app.* only for functions that existed then;
-- 0003's closing revoke covers schema public only. anon/authenticated have USAGE on schema app (0002_security.sql:128).
-- EXPECTED SECURE: anon and authenticated get "permission denied for function set_status".
-- OBSERVED: anon can set any cycle to 'published' (no evidence/risk/snapshot checks) and enqueue P1 email to every saver.
-- Reachability: PostgREST exposes only configured schemas (public by default), so this needs `app` in the exposed schemas,
-- a future public function that runs dynamic SQL, or any other SQL path as anon/authenticated. Latent, not remote today.
begin;
select r.verdict(has_function_privilege('anon', 'app.set_status(uuid,text)', 'execute'), 'SEC-03', 'anon has EXECUTE on SECURITY DEFINER app.set_status');
select r.verdict(has_function_privilege('anon', 'app.notify_savers(uuid,text,text)', 'execute'), 'SEC-03', 'anon has EXECUTE on SECURITY DEFINER app.notify_savers');
select r.verdict(has_function_privilege('anon', 'app.enqueue_build(text)', 'execute'), 'SEC-03', 'anon has EXECUTE on SECURITY DEFINER app.enqueue_build');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('00000000-0000-0000-0000-0000000003c1', '00000000-0000-0000-0000-0000000000f1', 'sec03 draft', now() + interval '20 days',
  'https://example.org/scholarship', 'https://evil.example/');
select r.as_user('anon', null);
do $$ begin
  perform app.set_status('00000000-0000-0000-0000-0000000003c1', 'published');
  perform app.notify_savers('00000000-0000-0000-0000-0000000000c1', 'withdrawn', 'forged-' || gen_random_uuid());
  perform r.verdict(true, 'SEC-03', 'anon executed app.set_status(...,published) and app.notify_savers (forged "withdrawn" email to savers)');
exception when insufficient_privilege then perform r.verdict(false, 'SEC-03', 'anon refused: ' || sqlerrm); end $$;
reset role;
select r.verdict((select status from public.cycle where id = '00000000-0000-0000-0000-0000000003c1') = 'published', 'SEC-03',
                 'draft with no evidence and an off-domain link now has status=published (guard_cycle_status satisfied via app.via_rpc)');
select r.verdict(exists (select 1 from public.outbox where template = 'cycle_withdrawn' and dedupe_key like 'withdrawn:%forged-%'), 'SEC-03',
                 'forged cycle_withdrawn email queued at P1 for m1@example.test');
rollback;
