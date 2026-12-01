-- SEC-10  Paths that serve the LIVE (unapproved) cycle/programme row instead of the approved snapshot, and the save
-- policy gap that lets a member point a save at any cycle.
-- Invariant (docs/02 §Core ideas 2, tests T04d/T19): nothing unapproved reaches the public or members.
-- EXPECTED SECURE: calendar_feed shows the approved snapshot's name/deadline; save UPDATE keeps cycle_is_public();
--                  a cycle cannot be INSERTed directly as 'published' (guard covers INSERT).
-- OBSERVED: below.
begin;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000b1');
select public.create_calendar_token('CALTOKEN_sec10_aaaaaaa');
reset role;
-- an editor makes an UNPUBLISHED edit to the name and deadline of the published C1
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
update public.programme set name = 'UNAPPROVED DRAFT NAME' where id = '00000000-0000-0000-0000-0000000000f1';
update public.cycle set deadline_at = now() + interval '2 days' where id = '00000000-0000-0000-0000-0000000000c1';
reset role;
select r.verdict(title = 'UNAPPROVED DRAFT NAME', 'SEC-10', 'calendar_feed returns unapproved programme name "' || title || '" and deadline ' || deadline_at::date)
  from public.calendar_feed('CALTOKEN_sec10_aaaaaaa');
select r.verdict((public.email_context('00000000-0000-0000-0000-0000000000c1') ->> 'programme_name') = 'UNAPPROVED DRAFT NAME', 'SEC-10',
                 'control: email_context uses the snapshot (name=' || (public.email_context('00000000-0000-0000-0000-0000000000c1') ->> 'programme_name') || ')');

-- save UPDATE policy has no cycle_is_public(): a member can repoint a save at a draft (FK = existence oracle for any uuid)
insert into public.cycle(id, programme_id, label, deadline_at, official_url) values
 ('00000000-0000-0000-0000-0000000010c9', '00000000-0000-0000-0000-0000000000f1', 'sec10 draft', now() + interval '5 days', 'https://example.org/s');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000b1');
do $$ begin
  update public.save set cycle_id = '00000000-0000-0000-0000-0000000010c9' where cycle_id = '00000000-0000-0000-0000-0000000000c1';
  perform r.verdict(found, 'SEC-10', 'member repointed an existing save to an unpublished draft cycle (insert policy would refuse)');
exception when others then perform r.verdict(false, 'SEC-10', 'repoint refused: ' || sqlerrm); end $$;
reset role;

-- guard_cycle_status is BEFORE UPDATE only: an editor can INSERT a cycle already 'published' (no evidence, no snapshot,
-- no risk checks). cycle_is_public() is then true (saves allowed), plan_reminders/calendar_feed treat it as live.
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
do $$ begin
  insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, status) values
   ('00000000-0000-0000-0000-0000000010ca', '00000000-0000-0000-0000-0000000000f1', 'sec10 inserted published', now() + interval '5 days',
    'https://example.org/s', 'https://evil.example/', 'published');
  perform r.verdict(true, 'SEC-10', 'editor INSERTed a cycle with status=published, bypassing publish_cycle (GB010 is UPDATE-only)');
exception when others then perform r.verdict(false, 'SEC-10', 'insert refused: ' || sqlerrm); end $$;
reset role;
select r.verdict(app.cycle_is_public('00000000-0000-0000-0000-0000000010ca'), 'SEC-10', 'cycle_is_public() = true for the never-reviewed cycle (members can save it)');
rollback;
