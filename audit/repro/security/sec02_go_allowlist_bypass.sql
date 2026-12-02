-- SEC-02  /go destination allowlist (app.url_host / app.host_allowed) is bypassable: the SQL regex and the browser's
-- WHATWG URL parser disagree about the host. An editor can publish an off-domain apply link without an admin
-- (GB031 and the +25 structural-risk floor both rely on the same parser), and /go 302-redirects students to it.
-- EXPECTED SECURE: host_allowed() is false for any URL whose browser-parsed host is not example.org or a subdomain;
--                  publish_cycle raises GB031 for an editor; go_resolve returns allowed=false.
-- OBSERVED: url_host = lower(substring(u from '^https://([^/:?#]+)')) (0002_security.sql:14-15) keeps '\' and stops at ':'.
--   'https://evil.example\.example.org/x'  -> SQL host 'evil.example\.example.org' (ends with .example.org) ; browser host evil.example
--   'https://example.org:x@evil.example/x' -> SQL host 'example.org'                                       ; browser host evil.example
--   (browser hosts proven in sec02_host_parse.mjs with Node's WHATWG URL implementation)
begin;
select r.verdict(app.host_allowed('https://evil.example\.example.org/apply', 'example.org', '{}'), 'SEC-02',
                 'host_allowed(https://evil.example\.example.org/apply) = true (browser goes to evil.example)');
select r.verdict(app.host_allowed('https://example.org:x@evil.example/apply', 'example.org', '{}'), 'SEC-02',
                 'host_allowed(https://example.org:x@evil.example/apply) = true (browser goes to evil.example)');
select r.verdict(app.host_allowed('https://example.org@evil.example/apply', 'example.org', '{}'), 'SEC-02',
                 'host_allowed(https://example.org@evil.example/apply) (control: rejected)');
select r.verdict(false, 'SEC-02', 'note: reverse confusion https://bit.ly:x@example.org/ (really example.org) -> host_allowed=' ||
                 app.host_allowed('https://bit.ly:x@example.org/', 'example.org', '{}') || ' (false negative only, fails closed)');
-- structural risk floor is fooled too (fee 0 + off-domain 0 + shortener 0)
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-0000000000f1', 'sec02 backslash', now() + interval '20 days',
  'https://example.org/scholarship', 'https://evil.example\.example.org/pay-fee'),
 ('00000000-0000-0000-0000-0000000002c2', '00000000-0000-0000-0000-0000000000f1', 'sec02 userinfo', now() + interval '20 days',
  'https://example.org/scholarship', 'https://example.org:x@bit.ly/abc');
insert into public.cycle_evidence(cycle_id, field, url, quote) values
 ('00000000-0000-0000-0000-0000000002c1', 'deadline', 'https://example.org/scholarship', 'quote'),
 ('00000000-0000-0000-0000-0000000002c2', 'deadline', 'https://example.org/scholarship', 'quote');
select r.verdict(app.structural_risk('00000000-0000-0000-0000-0000000002c2') = 0, 'SEC-02',
                 'structural_risk of an apply link that really points to bit.ly = ' || app.structural_risk('00000000-0000-0000-0000-0000000002c2') || ' (expected >= 45)');
-- a plain editor publishes both (expected: GB031 "an admin must approve it")
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e2');
do $$ declare id uuid; begin
  foreach id in array array['00000000-0000-0000-0000-0000000002c1','00000000-0000-0000-0000-0000000002c2']::uuid[] loop
    begin
      perform public.publish_cycle(id);
      perform r.verdict(true, 'SEC-02', 'editor published off-domain apply link without admin, cycle ' || id);
    exception when others then perform r.verdict(false, 'SEC-02', 'publish refused for ' || id || ': ' || sqlerrm); end;
  end loop; end $$;
reset role;
-- the Worker trusts go_resolve.allowed and puts url verbatim into Location (apps/worker/src/index.ts:106)
select r.verdict((g ->> 'allowed')::boolean and (g ->> 'status') = 'published', 'SEC-02',
                 'go_resolve -> allowed=' || (g ->> 'allowed') || ', url=' || (g ->> 'url') || ' => Worker returns 302 to evil.example')
from (select public.go_resolve('00000000-0000-0000-0000-0000000002c1', null, 'ip-sec02', 'browser', false, 'web') g) x;
rollback;
