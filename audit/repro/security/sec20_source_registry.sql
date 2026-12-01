-- SEC-20..23  Source registry (db/migrations/0006_sources.sql). Same conventions as the other sec*.sql scripts:
-- runs inside BEGIN ... ROLLBACK, prints "VULNERABLE SEC-nn : observed" or "secure SEC-nn : expected-secure held".
-- Run via:  REPRO_DB=gb_audit_g1b PGHOST=... bash audit/repro/security/run.sh   (needs 0006 in db/migrations)
begin;
select set_config('request.jwt.claims', '', false);
-- registry fixtures (as the owner): an aggregator registered with www, one registered on the apex, a non-primary social page
insert into public.source(id, name, url, kind, is_primary, permission_status, permission_basis) values
 ('00000000-0000-0020-0000-000000000001', 'Opportunity Desk', 'https://www.opportunitydesk.example/', 'aggregator', false, 'allowed', 'robots_txt'),
 ('00000000-0000-0020-0000-000000000002', 'Scholars Aggregator', 'https://scholarsagg.example', 'aggregator', false, 'allowed', 'robots_txt'),
 ('00000000-0000-0020-0000-000000000003', 'Opps NG Facebook', 'https://www.facebook.com/oppsng', 'social', false, 'allowed', 'terms_of_service');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('00000000-0000-0020-0000-0000000000c1', '00000000-0000-0000-0000-0000000000f1', 'sec20', now() + interval '20 days',
  'https://example.org/scholarship', 'https://apply.example.org/form');

-- ---------------------------------------------------------------- controls: GB037 catches the plain forms
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
do $$ declare u text; begin
  foreach u in array array['https://scholarsagg.example/2027-scholarship', 'https://SCHOLARSAGG.EXAMPLE/x', 'https://news.scholarsagg.example/x',
                           'https://scholarsagg.example:443/x', 'https://www.opportunitydesk.example/x', 'https://www.facebook.com/oppsng/posts/1'] loop
    begin
      insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0020-0000-0000000000c1', 'deadline', u, 'q');
      perform r.verdict(true, 'SEC-20', 'control accepted: ' || u);
    exception when others then perform r.verdict(false, 'SEC-20', 'control refused (GB037): ' || u); end;
  end loop; end $$;

-- ---------------------------------------------------------------- SEC-20 bypasses of the host matching
-- EXPECTED SECURE: every URL below is refused with GB037 (each loads the aggregator / the registered secondary page).
-- OBSERVED: accepted. Browser hosts: see sec20_source_hosts.mjs.
do $$ declare u text; begin
  foreach u in array array[
      'https://opportunitydesk.example/2027-scholarship',            -- registered with www: apex and sibling subdomains not covered
      'https://blog.opportunitydesk.example/2027-scholarship',
      'https://scholarsagg.example./2027-scholarship',                -- trailing-dot FQDN, same site in every browser
      'https://example.org:x@scholarsagg.example/2027-scholarship',   -- userinfo: url_host() stops at ':' (SEC-02 parser)
      'https://scholarsagg.example\.example.org/2027-scholarship',    -- backslash: browser host scholarsagg.example (SEC-02)
      'https://facebook.com/oppsng/posts/1',                          -- non-aggregator secondary registered with www
      'https://m.facebook.com/oppsng/posts/1',
      'https://www.facebook.com:443/oppsng/posts/1'] loop
    begin
      insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0020-0000-0000000000c1', 'deadline', u, 'q');
      perform r.verdict(true, 'SEC-20', 'GB037 not raised for secondary-source evidence ' || u);
    exception when others then perform r.verdict(false, 'SEC-20', 'refused: ' || u); end;
  end loop; end $$;
-- the publish-time backstop uses the same matcher, so the cycle publishes with aggregator evidence
do $$ begin perform public.publish_cycle('00000000-0000-0020-0000-0000000000c1');
  perform r.verdict(true, 'SEC-20', 'publish_cycle backstop passed with ' ||
    (select count(*) from public.cycle_evidence where cycle_id = '00000000-0000-0020-0000-0000000000c1') || ' secondary-source evidence rows');
exception when others then perform r.verdict(false, 'SEC-20', 'backstop refused: ' || sqlerrm); end $$;
reset role;

-- ---------------------------------------------------------------- SEC-21 an editor lifts GB037 by reclassifying the source
-- docs/13: "Nobody can override it, admins included." EXPECTED SECURE: kind/is_primary of a source are admin-only (or
-- changing them re-validates existing evidence). OBSERVED: an editor turns the aggregator into a primary 'portal'.
select set_config('request.jwt.claims', '', false);
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('00000000-0000-0020-0000-0000000000c2', '00000000-0000-0000-0000-0000000000f1', 'sec21', now() + interval '20 days',
  'https://example.org/scholarship', 'https://apply.example.org/form');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e2');
do $$ begin
  update public.source set kind = 'portal', is_primary = true where id = '00000000-0000-0020-0000-000000000002';
  insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0020-0000-0000000000c2', 'deadline', 'https://scholarsagg.example/2027', 'q');
  perform public.publish_cycle('00000000-0000-0020-0000-0000000000c2');
  perform r.verdict(true, 'SEC-21', 'editor reclassified aggregator -> primary portal, quoted it and published (GB037 overridden; only admin_event records it)');
exception when others then perform r.verdict(false, 'SEC-21', 'refused: ' || sqlerrm); end $$;
reset role;

-- ---------------------------------------------------------------- SEC-22 an editor blocks publishing for a whole public suffix
-- EXPECTED SECURE: a source host must be a registrable domain (not a public suffix like edu.ng / gov.ng / com.ng).
-- OBSERVED: an 'aggregator' at https://edu.ng makes every *.edu.ng evidence row "secondary": new evidence AND every
-- republish (corrections, deadline changes) of any university listing fails with GB037 until someone finds the row.
select set_config('request.jwt.claims', '', false);
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('00000000-0000-0020-0000-0000000000c3', '00000000-0000-0000-0000-0000000000f1', 'sec22', now() + interval '20 days',
  'https://example.org/scholarship', 'https://apply.example.org/form');
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0020-0000-0000000000c3', 'deadline', 'https://unilag.edu.ng/scholarships', 'q');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
do $$ begin
  insert into public.source(name, url, kind, is_primary) values ('Nigerian universities', 'https://edu.ng', 'aggregator', false);
  perform r.verdict(true, 'SEC-22', 'editor registered an aggregator on the public suffix edu.ng');
exception when others then perform r.verdict(false, 'SEC-22', 'refused: ' || sqlerrm); end $$;
reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e2');
do $$ begin perform public.publish_cycle('00000000-0000-0020-0000-0000000000c3');
  perform r.verdict(false, 'SEC-22', 'listing quoting unilag.edu.ng still publishes');
exception when others then perform r.verdict(true, 'SEC-22', 'publish of a listing quoting https://unilag.edu.ng now fails: ' || left(sqlerrm, 60)); end $$;
reset role;

-- ---------------------------------------------------------------- SEC-23 append-only log pins staff identities forever
-- EXPECTED SECURE: a former staff member's account can be erased (NDPA), with check-log rows pseudonymised.
-- OBSERVED: source_check.checked_by and source.created_by/permission_checked_by reference auth.users without ON DELETE;
-- the append-only trigger forbids nulling them, so delete_me (and an admin deleting the auth user) fails.
select set_config('request.jwt.claims', '', false);
insert into auth.users(id, email, raw_user_meta_data) values ('00000000-0000-0020-0000-0000000000e3', 'editor3@grantbase.test', '{"is_adult":"true"}');
insert into public.staff(user_id, role) values ('00000000-0000-0020-0000-0000000000e3', 'editor');
select r.as_user('authenticated', '00000000-0000-0020-0000-0000000000e3');   -- a fresh editor whose only footprint is one check
select public.record_source_check('00000000-0000-0020-0000-000000000001', 'no_change');
do $$ begin perform public.delete_me();
  perform r.verdict(false, 'SEC-23', 'staff account deleted');
exception when others then perform r.verdict(true, 'SEC-23', 'delete_me for an editor who recorded a check fails: ' || left(sqlerrm, 90)); end $$;
reset role;

-- ---------------------------------------------------------------- SOUND (expected secure; each line should print "secure")
select r.as_user('anon', null);
do $$ begin perform 1 from public.source; perform r.verdict(true, 'SOUND-0006', 'anon read source');
exception when insufficient_privilege then perform r.verdict(false, 'SOUND-0006', 'anon cannot read source/source_check'); end $$;
reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000b1');
select r.verdict((select count(*) from public.source) > 0 or (select count(*) from public.source_check) > 0, 'SOUND-0006', 'member sees no sources or checks (RLS)');
do $$ begin insert into public.source(name, url, kind) values ('member src', 'https://member.example', 'portal');
  perform r.verdict(true, 'SOUND-0006', 'member inserted a source');
exception when others then perform r.verdict(false, 'SOUND-0006', 'member cannot insert a source'); end $$;
do $$ begin perform public.duplicate_candidates(p_cycle => '00000000-0000-0000-0000-0000000000c1');
  perform r.verdict(true, 'SOUND-0006', 'member ran duplicate_candidates');
exception when others then perform r.verdict(false, 'SOUND-0006', 'member cannot run duplicate_candidates / sources_due / record_source_check (GB020)'); end $$;
reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
do $$ begin update public.source set last_checked_at = now() + interval '300 days' where id = '00000000-0000-0020-0000-000000000001';
  perform r.verdict(true, 'SOUND-0006', 'editor wrote last_checked_at');
exception when insufficient_privilege then perform r.verdict(false, 'SOUND-0006', 'editor cannot write last_checked_at/next_check_due (column grants)'); end $$;
do $$ begin update public.source_check set outcome = 'changed';
  perform r.verdict(true, 'SOUND-0006', 'editor updated source_check');
exception when insufficient_privilege then perform r.verdict(false, 'SOUND-0006', 'source_check is not writable by staff (append-only)'); end $$;
reset role;
do $$ begin update public.source_check set outcome = 'changed';
  perform r.verdict(found, 'SOUND-0006', 'owner rewrote source_check');
exception when insufficient_privilege then perform r.verdict(false, 'SOUND-0006', 'even the owner cannot rewrite source_check (trigger)'); end $$;
select r.verdict(count(*) > 0, 'SOUND-0006', '0006 functions executable by anon: ' || coalesce(string_agg(p.oid::regprocedure::text, ', '), 'none'))
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public','app') and has_function_privilege('anon', p.oid, 'execute')
   and p.proname in ('host_suffixes','is_shared_host','year_in','local_year','title_tokens','jaccard','type_conflict','same_intake','append_only',
                     'source_before_write','audit_source','is_secondary_url','guard_evidence_source','guard_publish_evidence',
                     'record_source_check','sources_due','duplicate_candidates');
-- next_check_due trigger: never checked -> created_at; checked -> last + interval; interval change recomputes
update public.source set check_every_days = 3 where id = '00000000-0000-0020-0000-000000000001';
select r.verdict(not (next_check_due = last_checked_at + interval '3 days'), 'SOUND-0006', 'next_check_due follows last_checked_at + check_every_days after an interval change')
  from public.source where id = '00000000-0000-0020-0000-000000000001';
rollback;
