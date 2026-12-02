-- SEC-04  Any two open reports with different reporter_hash quarantine a published listing, whatever their field.
-- reporter_hash = HMAC(IP_HASH_SECRET:YYYY-MM-DD, ip) rotates daily (packages/platform/src/index.ts:24-26), so ONE person
-- reporting today and again tomorrow (or from two networks, e.g. Wi-Fi + mobile data) counts as two "independent" reporters.
-- EXPECTED SECURE (per 0003 comment "two independent scam reports" and docs/02 GB032): quarantine requires independent
--   reporters and a scam signal; a single actor cannot take a listing offline.
-- OBSERVED: submit_report (0003_functions.sql:186-204) counts distinct reporter_hash over ALL open reports of ANY field.
begin;
select public.submit_report('00000000-0000-0000-0000-0000000000c1', 'deadline', 'I think the date is wrong', 'hash-of-attacker-ip-on-day-1');
select public.submit_report('00000000-0000-0000-0000-0000000000c1', 'other', 'still wrong', 'hash-of-same-ip-on-day-2');
select r.verdict((select status from public.cycle where id = '00000000-0000-0000-0000-0000000000c1') = 'quarantined', 'SEC-04',
                 'two non-scam reports from one actor on consecutive days quarantined C1 (status=' ||
                 (select status from public.cycle where id = '00000000-0000-0000-0000-0000000000c1') || ')');
select r.verdict((public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'ip', 'browser', false, 'web') ->> 'blocklisted')::boolean, 'SEC-04',
                 '/go is now blocked and the listing left v_public_cycle (next build removes the page) until an admin republishes');
select r.as_user('anon', null);
select r.verdict(not exists (select 1 from public.v_public_cycle where cycle_id = '00000000-0000-0000-0000-0000000000c1'), 'SEC-04',
                 'listing no longer in the public catalogue');
reset role;
rollback;
