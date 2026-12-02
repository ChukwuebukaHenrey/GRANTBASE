-- SEC-07  Editor-only controls in publish_cycle are defeated through tables an editor can write but that are not audited
-- or not trusted-by-admin: organisation.official_domain (GB031 off-domain rule) and cycle_evidence / programme /
-- eligibility_spec (GB034 four-eyes rule only looks at admin_event rows, which only the cycle trigger writes).
-- EXPECTED SECURE: (a) an editor cannot make an off-domain link "on-domain" by editing the organisation;
--                  (b) an editor who changed any published content of a medium-risk listing cannot publish it (GB034).
-- OBSERVED: both succeed.
begin;
-- (a) GB031 via organisation.official_domain (staff_rw on organisation, 0002_security.sql:165)
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('00000000-0000-0000-0000-0000000007c1', '00000000-0000-0000-0000-0000000000f1', 'sec07 a', now() + interval '20 days',
  'https://example.org/scholarship', 'https://pay-portal.evil.example/apply');
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0000-0000000007c1', 'deadline', 'https://example.org/x', 'q');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
do $$ begin perform public.publish_cycle('00000000-0000-0000-0000-0000000007c1');
  perform r.verdict(true, 'SEC-07', 'control: off-domain publish allowed?!');
exception when others then perform r.verdict(false, 'SEC-07', 'control: off-domain publish refused (' || left(sqlerrm, 40) || '...)'); end $$;
update public.organisation set official_domain = 'evil.example' where id = '00000000-0000-0000-0000-00000000000a';
do $$ begin perform public.publish_cycle('00000000-0000-0000-0000-0000000007c1');
  perform r.verdict(true, 'SEC-07', 'editor re-pointed organisation.official_domain to evil.example and published the off-domain link without an admin');
exception when others then perform r.verdict(false, 'SEC-07', 'refused: ' || sqlerrm); end $$;
reset role;
select r.verdict(count(*) = 0, 'SEC-07', 'admin_event rows recording the organisation change: ' || count(*))
  from public.admin_event where entity <> 'cycle';

-- (b) GB034 four-eyes via unaudited evidence / programme edits
update public.organisation set official_domain = 'example.org' where id = '00000000-0000-0000-0000-00000000000a';   -- undo (a)
select set_config('request.jwt.claims', '', false);   -- fixture rows below are created by "nobody", not editor1
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url, risk_score) values
 ('00000000-0000-0000-0000-0000000007c2', '00000000-0000-0000-0000-0000000000f1', 'sec07 b', now() + interval '20 days',
  'https://example.org/scholarship', 'https://apply.example.org/form', 25);
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0000-0000000007c2', 'deadline', 'https://example.org/x', 'q');
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e2');
select public.publish_cycle('00000000-0000-0000-0000-0000000007c2');     -- editor2 reviews + publishes (allowed: different person)
reset role;
update public.publication_version set approved_at = now() - interval '1 hour' where cycle_id = '00000000-0000-0000-0000-0000000007c2';  -- time passes
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
update public.cycle_evidence set quote = 'Pay the N5,000 processing fee to the account below to be considered.' where cycle_id = '00000000-0000-0000-0000-0000000007c2';
update public.programme set summary = 'Pay the processing fee at the link to confirm your slot. This summary was changed by the same editor who publishes it.'
 where id = '00000000-0000-0000-0000-0000000000f1';
do $$ begin perform public.publish_cycle('00000000-0000-0000-0000-0000000007c2');
  perform r.verdict(true, 'SEC-07', 'same editor changed evidence + programme summary of a medium-risk listing and published it alone (GB034 not raised)');
exception when others then perform r.verdict(false, 'SEC-07', 'refused: ' || sqlerrm); end $$;
-- control: editing the cycle row itself IS caught (backdate again: inside one transaction now() is constant)
reset role;
update public.publication_version set approved_at = now() - interval '1 hour' where cycle_id = '00000000-0000-0000-0000-0000000007c2';
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
update public.cycle set benefit = 'x' where id = '00000000-0000-0000-0000-0000000007c2';
do $$ begin perform public.publish_cycle('00000000-0000-0000-0000-0000000007c2');
  perform r.verdict(true, 'SEC-07', 'control: cycle-row edit not caught');
exception when others then perform r.verdict(false, 'SEC-07', 'control: cycle-row edit is caught (' || left(sqlerrm, 8) || ')'); end $$;
reset role;
rollback;
