-- LOG-17 weekly digest: "New this week" and the thin-week rule
-- Spec docs/07: digest lists "cycles published in the last 7 days and those closing in the next 7"; "The digest is
-- not sent if fewer than 5 items are new or closing that week". docs/05 S1 "Recently added". A listing first published
-- two months ago and merely re-checked (docs/05 A1 "Needs re-check (30+ days)") is not new.
select set_config('request.jwt.claims', '', false);
select r.mk(61, now() + interval '40 days'); select r.mk(63, now() + interval '3 days');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1'); select public.publish_cycle(r.c(61)); reset role;
update public.publication_version set approved_at = now() - interval '60 days' where cycle_id = r.c(61);   -- first published 60 days ago
update public.cycle set published_at = now() - interval '60 days' where id = r.c(61);
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
select public.publish_cycle(r.c(61));      -- routine re-check, nothing changed
select public.publish_cycle(r.c(63));      -- genuinely new, closes in 3 days
reset role;
insert into public.subscriber(email, status, unsubscribe_token_hash) values ('reader@example.test', 'active', 'x');
select public.build_weekly_digest(now(), 1);
select r.check('LOG-17a a re-checked listing first published 60 days ago must not appear under "New this week"',
  not ((select payload -> 'new' from public.outbox where template = 'weekly_digest' limit 1) ? r.c(61)::text),
  format('digest "new" contains cycle 61: %s', (select payload -> 'new' from public.outbox where template = 'weekly_digest' limit 1) ? r.c(61)::text));
select r.check('LOG-17b one listing must count once toward the 5-item thin-week threshold',
  not (((select payload -> 'new' from public.outbox where template = 'weekly_digest' limit 1) ? r.c(63)::text)
       and ((select payload -> 'closing' from public.outbox where template = 'weekly_digest' limit 1) ? r.c(63)::text)),
  'cycle 63 is in BOTH "new" and "closing": counted twice by jsonb_array_length(new)+jsonb_array_length(closing) and listed twice in the email');
