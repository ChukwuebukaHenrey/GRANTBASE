-- LOG-15 /go decisions that disagree with the publishing decision; LOG-16 click ledger counts non-human/non-delivered clicks
-- Spec docs/02 GB031 "Apply link on the organisation's own domain; admin can override"; docs/05 S4 interstitial
-- "Shown when ... a risky listing is under 72 hours old"; v3 §9 / commercial DEFINITIONS for filtered clicks.
select set_config('request.jwt.claims', '', false);
select r.mk(50, now() + interval '30 days', 'https://forms.gle/AbCdEf');     -- off-domain form (common for Nigerian programmes)
select r.mk(51, now() + interval '30 days'); update public.cycle set fee_required = true, fee_note = 'N5,000 processing fee' where id = r.c(51);
select r.mk(52, now() + interval '60 days', 'https://apply.example.org/f', 25);
select r.mk(53, now() + interval '30 days');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1');
select public.publish_cycle(r.c(50)); select public.publish_cycle(r.c(51)); select public.publish_cycle(r.c(52)); select public.publish_cycle(r.c(53));
reset role;
select r.check('LOG-15a a link an admin approved at publish (GB031 override) must be reachable through /go',
  (public.go_resolve(r.c(50), null, 'ip-50', 'browser', false, 'web') ->> 'allowed')::boolean,
  format('published by admin; /go allowed=%s -> decideRedirect "blocked: destination not on allowlist" (410 "This link is no longer available")',
    public.go_resolve(r.c(50), null, 'ip-50b', 'browser', false, 'web') ->> 'allowed'));
select r.check('LOG-15b a fee-charging listing (structural risk 50) published 0 h ago must get the interstitial',
  (public.go_resolve(r.c(51), null, 'ip-51', 'browser', false, 'web') ->> 'risk_score')::int >= 20,
  format('go_resolve risk_score=%s (editor score only; structural_risk=%s is ignored at /go) -> direct 302',
    public.go_resolve(r.c(51), null, 'ip-51b', 'browser', false, 'web') ->> 'risk_score', app.structural_risk(r.c(51))));
-- cycle 52 first published 30 days ago; today its apply link changes and it is republished
update public.cycle set published_at = now() - interval '30 days' where id = r.c(52);
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000a1');
update public.cycle set apply_url = 'https://apply.example.org/new-form' where id = r.c(52); select public.publish_cycle(r.c(52));
reset role;
select r.check('LOG-15c a risky listing whose link changed today must be treated as "recently published" at /go',
  (public.go_resolve(r.c(52), null, 'ip-52', 'browser', false, 'web') ->> 'published_hours_ago')::numeric < 72,
  format('published_hours_ago=%s (uses first publication only)', round((public.go_resolve(r.c(52), null, 'ip-52b', 'browser', false, 'web') ->> 'published_hours_ago')::numeric)));

select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1'); select public.withdraw_cycle(r.c(53), 'fraud confirmed'); reset role;
select public.go_resolve(r.c(53), 'tok-l16', 'ip-53', 'browser', false, 'sponsor');
select r.check('LOG-16d a click that was refused (410 withdrawn) must not count as a filtered (human, delivered) click',
  (select is_filtered from public.click where token = 'tok-l16'),
  format('click row is_filtered=%s filter_reason=%s', (select is_filtered from public.click where token = 'tok-l16'), (select filter_reason from public.click where token = 'tok-l16')));
select public.go_resolve(r.c(53), 'tok-l16-head', 'ip-53h', 'browser', true, 'web');
select r.check('LOG-16e a HEAD request is recorded with filter_reason "head"',
  (select filter_reason from public.click where token = 'tok-l16-head') = 'head',
  format('filter_reason=%s', (select filter_reason from public.click where token = 'tok-l16-head')));
