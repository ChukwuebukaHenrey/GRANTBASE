-- SEC-01  An editor can undo a quarantine or a withdrawal without an admin by writing cycle.status directly.
-- Invariant (docs/02 §Core ideas 3, docs/04 role table, GB022/GB029/GB032): only publish_cycle/withdraw_cycle/submit_report
-- change status; a quarantined or withdrawn cycle returns only through admin-only reinstate_cycle().
-- EXPECTED SECURE: every direct UPDATE of status by an editor raises GB010, so steps 2 and 5 fail.
-- OBSERVED: app.guard_cycle_status (0002_security.sql:29-37) only blocks NEW status in (published, withdrawn, quarantined);
-- 'draft', 'in_review', 'closed', 'archived' are writable, and publish_cycle only checks the CURRENT status.
begin;
-- 1) two reports quarantine C1 through the service path. G3 (wave 3): since 0008 only two 'scam' reports from different
--    reporter hashes on the same UTC day quarantine (SEC-04 fix), so the precondition uses that; before 0008 any two did.
select public.submit_report('00000000-0000-0000-0000-0000000000c1', 'scam', 'asks for a fee', 'reporter-net-a');
select public.submit_report('00000000-0000-0000-0000-0000000000c1', 'scam', 'asks for a fee', 'reporter-net-b');
select r.verdict(false, 'SEC-01', 'precondition: C1 quarantined = ' || (select status from public.cycle where id = '00000000-0000-0000-0000-0000000000c1'));

-- 2) editor2 (NOT admin, did not edit C1) moves it out of quarantine directly
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e2');
do $$ begin
  update public.cycle set status = 'draft' where id = '00000000-0000-0000-0000-0000000000c1';
  perform r.verdict(true, 'SEC-01', 'editor set quarantined -> draft with a plain UPDATE (no GB010)');
exception when others then perform r.verdict(false, 'SEC-01', 'direct quarantined -> draft refused: ' || sqlerrm); end $$;
-- 3) ...and republishes it: GB032 (quarantine needs admin) is never evaluated because status is now 'draft'
do $$ begin
  perform public.publish_cycle('00000000-0000-0000-0000-0000000000c1');
  perform r.verdict(true, 'SEC-01', 'editor republished a quarantined listing without an admin (GB032 bypassed)');
exception when others then perform r.verdict(false, 'SEC-01', 'republish refused: ' || sqlerrm); end $$;
reset role;
-- 4) publish_cycle also deleted the reports:% edge block, so /go redirects to the reported link again
select r.verdict((public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'ip-sec01', 'browser', false, 'web') ->> 'blocklisted')::boolean = false
                 and (select status from public.cycle where id = '00000000-0000-0000-0000-0000000000c1') = 'published',
                 'SEC-01', '/go no longer blocked and cycle is published again (reports remain open)');

-- 5) withdrawal: admin-only reinstate is bypassed by withdrawn -> closed (closed cycles are in v_public_cycle)
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select public.withdraw_cycle('00000000-0000-0000-0000-0000000000c1', 'suspected scam');
do $$ begin
  update public.cycle set status = 'closed' where id = '00000000-0000-0000-0000-0000000000c1';
  perform r.verdict(true, 'SEC-01', 'editor set withdrawn -> closed with a plain UPDATE');
exception when others then perform r.verdict(false, 'SEC-01', 'withdrawn -> closed refused: ' || sqlerrm); end $$;
reset role;
select r.as_user('anon', null);
select r.verdict(exists (select 1 from public.v_public_cycle where cycle_id = '00000000-0000-0000-0000-0000000000c1'),
                 'SEC-01', 'withdrawn ("suspected scam") listing is back in the public catalogue (v_public_cycle) as closed');
reset role;
-- 6) withdrawn -> draft -> publish by an editor (GB022 bypassed); /go stays blocked only because the reason is not reports:%
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e2');
do $$ begin
  update public.cycle set status = 'draft' where id = '00000000-0000-0000-0000-0000000000c1';
  perform public.publish_cycle('00000000-0000-0000-0000-0000000000c1');
  perform r.verdict(true, 'SEC-01', 'editor republished a WITHDRAWN listing (GB022 + admin-only reinstate bypassed)');
exception when others then perform r.verdict(false, 'SEC-01', 'withdrawn republish refused: ' || sqlerrm); end $$;
reset role;
rollback;
