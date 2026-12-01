-- SEC-16  GET /go/{id} is unauthenticated, not rate limited, and every request INSERTs a click row; the `t` token is
-- stored verbatim with no length or format check (apps/worker/src/index.ts:90-97 passes url.searchParams.get('t')).
-- Clicks feed sponsor reports, and the burst filter is per ip_hash per 10 s only.
-- EXPECTED SECURE: token validated (22-char base64url or null), clicks capped/sampled per ip_hash, storage bounded.
-- OBSERVED: below.
begin;
select r.verdict(length(token) = 8000, 'SEC-16', 'go_resolve stored an 8000-char attacker-chosen click token')
  from (select public.go_resolve('00000000-0000-0000-0000-0000000000c1', repeat('A', 8000), 'iph-x', 'browser', false, 'web')) g,
       lateral (select token from public.click order by id desc limit 1) c;
do $$ begin for i in 1..200 loop
  perform public.go_resolve('00000000-0000-0000-0000-0000000000c1', null, 'rotating-ip-' || i, 'browser', false, 'web'); end loop; end $$;
select r.verdict(count(*) = 200, 'SEC-16', count(*) || ' unfiltered "human" clicks recorded from 200 rotating IP hashes in one burst (counts toward sponsor reports)')
  from public.click where ip_hash like 'rotating-ip-%' and not is_filtered;
rollback;
