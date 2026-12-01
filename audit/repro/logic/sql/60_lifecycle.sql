-- LOG-18 second withdrawal notice is swallowed by its dedupe key
-- Spec docs/07: cycle_withdrawn audience = savers; invariant 5/10: savers of a withdrawn (possibly fraudulent) listing are told.
-- LOG-22 rolling cycles with a final date never close; a past-deadline cycle can be published as open
-- Spec invariant 4 (expired never shown as active); docs/05 dates "Rolling" vs "Closed".
select set_config('request.jwt.claims', '', false);
select r.mk(70, now() + interval '30 days');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1'); select public.publish_cycle(r.c(70)); reset role;
insert into public.save(member_id, cycle_id) values ('00000000-0000-0000-0000-0000000000b1', r.c(70));
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1'); select public.withdraw_cycle(r.c(70), 'organiser paused intake'); reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1');
select public.reinstate_cycle(r.c(70), 'organiser confirmed'); select public.publish_cycle(r.c(70)); reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
create temp table l18 as select public.withdraw_cycle(r.c(70), 'now confirmed as a scam') ->> 'notified' as n;
reset role;
select r.check('LOG-18 a saver must be told about the SECOND withdrawal (now a scam) too',
  (select n from l18)::int = 1,
  format('notified=%s; withdrawn rows for the saver: %s', (select n from l18),
    (select string_agg(dedupe_key, ', ') from public.outbox where template = 'cycle_withdrawn' and payload->>'cycle_id' = r.c(70)::text)));

-- rolling admissions with a final closing date ("reviewed as received; final deadline 31 Jan")
select r.mk(71, now() - interval '1 day', 'https://apply.example.org/f', 0, true);
select r.mk(72, now() - interval '2 days');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
create temp table l22 as select r.try($q$select public.publish_cycle('00000000-0000-0000-0002-000000000071')::text$q$) as a,
                                r.try($q$select public.publish_cycle('00000000-0000-0000-0002-000000000072')::text$q$) as b;
reset role;
select public.expire_cycles(now());
select r.check('LOG-22a a rolling cycle whose final deadline passed must close',
  (select status from public.cycle where id = r.c(71)) = 'closed',
  format('status=%s, deadline 1 day ago; /go status=%s', (select status from public.cycle where id = r.c(71)),
    public.go_resolve(r.c(71), null, 'ip-71', 'browser', false, 'web') ->> 'status'));
select r.check('LOG-22b publishing a cycle whose deadline has already passed must be refused or published as closed',
  (select b from l22) like 'ERROR%',
  format('publish_cycle with deadline 2 days ago: %s (public as "published" until the next expire_cycles run, then counted as "new" in the digest)', (select b from l22)));
