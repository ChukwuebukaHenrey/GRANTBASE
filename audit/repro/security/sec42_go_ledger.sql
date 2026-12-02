-- SEC-47 / SEC-48 (G1d, cycle 2): the /go click ledger rules added by 0007 (GB-F-021, LOG-16, SEC-16).
-- Expected secure (docs/02 "Click ledger"; commercial DEFINITIONS; invariant 12, sponsor reports never over-claim):
--   * no single outside party can stop a listing's real clicks from being recorded, or decide which clicks are counted;
--   * a click is attributed to a sponsor placement only when it came through that placement;
--   * the redirect itself is never blocked by the ledger rules.
-- Run inside BEGIN ... ROLLBACK against the run.sh baseline (C1 published on example.org):
--   psql -X -q -d <repro db> -f audit/repro/security/sec42_go_ledger.sql 2>&1 | sed -n 's/^.*NOTICE:  //p'
-- /go has no rate limit in the Worker (apps/worker/src/index.ts, GET|HEAD /go) and ip_hash is an HMAC of the full client
-- IP for the day, so every IPv6 address in a /64 is a distinct ip_hash.
\set QUIET on
begin;
-- ------------------------------------------------------------------ privileges
select r.as_user('anon', null);
do $$ begin perform public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'x', 'browser', false, 'web');
  perform r.verdict(true, 'SEC-16', 'anon can call go_resolve (6 args)');
exception when others then perform r.verdict(false, 'SEC-16', 'anon go_resolve (6 args) refused: ' || sqlerrm); end $$;
reset role;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
do $$ begin perform public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'x', 'browser', false, 'web', 1::bigint);
  perform r.verdict(true, 'SEC-16', 'authenticated can call go_resolve (7 args)');
exception when others then perform r.verdict(false, 'SEC-16', 'editor go_resolve (7 args) refused: ' || sqlerrm); end $$;
reset role;

-- ------------------------------------------------------------------ SEC-48 placement attribution needs no proof
-- admin sells a placement on C1 (active campaign); attacker links to /go/C1?p=<id> (sequential bigint) from anywhere
select set_config('request.jwt.claims', '', false);
insert into public.campaign(id, org_id, product, price_ngn, status) values ('00000000-0000-0000-0042-0000000000ca', '00000000-0000-0000-0000-00000000000a', 'featured', 50000, 'active');
insert into public.placement(id, campaign_id, cycle_id, slot, starts_at, ends_at) values
 (4201, '00000000-0000-0000-0042-0000000000ca', '00000000-0000-0000-0000-0000000000c1', 'home_featured', now() - interval '1 day', now() + interval '6 days');
select r.as_user('service_role', null);
do $$ declare i int; begin
  for i in 1..25 loop    -- 25 different "people" (rotating IPv6 addresses), organic traffic re-labelled with ?p=4201
    perform public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'forged-' || i, 'browser', false, 'whatsapp', 4201::bigint);
  end loop;
  perform public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'wrong-cycle', 'browser', false, 'web', 999999::bigint);
end $$;
reset role;
select r.verdict(count(*) filter (where placement_id = 4201 and not is_filtered) > 0, 'SEC-48',
       count(*) filter (where placement_id = 4201 and not is_filtered) || ' unfiltered clicks attributed to placement 4201 from links the attacker made up (no signature binds ?p to the sponsored slot)')
  from public.click where cycle_id = '00000000-0000-0000-0000-0000000000c1';
select r.verdict(exists (select 1 from public.click where ip_hash = 'wrong-cycle' and placement_id is not null), 'SEC-48',
       'a placement id that is not active on this cycle is stored as NULL');

-- ------------------------------------------------------------------ SEC-47a cycle_burst: an outsider decides which clicks count
-- C1's trailing 60 s now holds 25 unfiltered clicks. Five more from new addresses, then a genuine visitor.
select r.as_user('service_role', null);
do $$ declare i int; begin
  for i in 1..5 loop perform public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'atk-' || i, 'browser', false, 'web'); end loop;
end $$;
create temp table g1d_real as select public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'genuine-student', 'browser', false, 'web') as r;
reset role;
select r.verdict(c.is_filtered and c.filter_reason = 'cycle_burst', 'SEC-47',
       format('genuine visitor after 30 attacker clicks in the same minute: outcome=%s, recorded is_filtered=%s reason=%s; attacker clicks counted as human: %s',
              (select r ->> 'outcome' from g1d_real), c.is_filtered, c.filter_reason,
              (select count(*) from public.click where cycle_id = c.cycle_id and not is_filtered and (ip_hash like 'atk-%' or ip_hash like 'forged-%'))))
  from public.click c where c.cycle_id = '00000000-0000-0000-0000-0000000000c1' and c.ip_hash = 'genuine-student';

-- ------------------------------------------------------------------ SEC-47b daily cap: one address silences a listing for the Lagos day
-- 10,000 HEAD requests from ONE address (all filtered as 'head'/'burst', i.e. obviously not people) exhaust go_click:<cycle>.
select r.as_user('service_role', null);
do $$ declare i int; t0 timestamptz := clock_timestamp(); begin
  for i in 1..10000 loop perform public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'one-attacker', 'browser', true, 'web'); end loop;
  raise notice 'info        SEC-47 : 10,000 HEAD calls took % s in the database', round(extract(epoch from clock_timestamp() - t0)::numeric, 1);
end $$;
create temp table g1d_cap as select public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'genuine-student-2', 'browser', false, 'web') as r;
reset role;
select r.verdict(((select r from g1d_cap) ->> 'logged')::boolean is false, 'SEC-47',
       format('after 10,000 HEAD requests from one ip_hash, a genuine click: outcome=%s logged=%s; rows stored for C1 today: %s (head-filtered: %s)',
              (select r ->> 'outcome' from g1d_cap), (select r ->> 'logged' from g1d_cap),
              (select count(*) from public.click where cycle_id = '00000000-0000-0000-0000-0000000000c1'),
              (select count(*) from public.click where cycle_id = '00000000-0000-0000-0000-0000000000c1' and filter_reason = 'head')));
select r.verdict(((select r from g1d_cap) ->> 'outcome') <> 'redirect', 'SEC-47', 'the redirect itself is unaffected by the cap (outcome ' || ((select r from g1d_cap) ->> 'outcome') || ')');
rollback;
