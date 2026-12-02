-- LOG-13 "two independent reporters" quarantine (docs/02 GB032; docs/09)
-- The Worker sends p_reporter_hash = ipHash(ip, secret, TODAY) (apps/worker/src/index.ts /api/report), so one person
-- reporting on two days arrives as two different hashes. pipeline.repro.test.ts LOG-13a shows the hashes differ.
select set_config('request.jwt.claims', '', false);
select r.mk(40, now() + interval '30 days'); select r.mk(41, now() + interval '30 days');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select public.publish_cycle(r.c(40)); select public.publish_cycle(r.c(41));
reset role;
select public.submit_report(r.c(40), 'other', 'deadline looks wrong', 'hash-of-ip-A-on-day-1');
create temp table l13 as select public.submit_report(r.c(40), 'other', 'still wrong', 'hash-of-ip-A-on-day-2') ->> 'quarantined' as q;
select r.check('LOG-13b one person reporting on two days must not count as two independent reporters',
  (select q from l13)::boolean = false,
  format('status after the same person''s 2nd report=%s', (select status from public.cycle where id = r.c(40))));

-- admin reviews and republishes WITHOUT resolving the two open reports; one new report re-quarantines immediately
select public.submit_report(r.c(41), 'scam', 'a', 'h1'); select public.submit_report(r.c(41), 'scam', 'b', 'h2');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1'); select public.publish_cycle(r.c(41)); reset role;
create temp table l13c as select public.submit_report(r.c(41), 'other', 'typo', 'h3') ->> 'quarantined' as q;
select r.check('LOG-13c after an admin clears a quarantine, ONE new report must not re-quarantine (needs two new independent reporters)',
  (select q from l13c)::boolean = false,
  format('open reports counted=%s; status=%s', (select count(*) from public.report where cycle_id = r.c(41) and status = 'open'), (select status from public.cycle where id = r.c(41))));
