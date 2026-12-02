// G1d cycle 2: regression check of LEGITIMATE flows after 0007, end to end through the database (go_resolve) and the
// REAL Worker decision code (packages/platform decideRedirect + safeTarget). Each line prints
//   legit-ok     <id> : <flow still works>            LEGIT-BROKEN <id> : <flow refused or /go disagrees>
//   secure       <id> : <expected refusal held>        VULNERABLE   <id> : <a refusal that should exist does not>
// Run (needs the DB built by run.sh):
//   REPRO_DB=gb_g1d_repro PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres node audit/repro/security/sec44_legit_flows.mjs
import { execFileSync } from 'node:child_process';
import { decideRedirect } from '../../../packages/platform/src/index.ts';

const DB = process.env.REPRO_DB ?? 'gb_audit_g1_repro';
const E1 = '00000000-0000-0000-0000-0000000000e1', E2 = '00000000-0000-0000-0000-0000000000e2', A1 = '00000000-0000-0000-0000-0000000000a1';
const L1 = '00000000-0000-0000-0044-0000000000c1', L2 = '00000000-0000-0000-0044-0000000000c2';
const sql = `
\\set QUIET on
\\set ON_ERROR_STOP on
begin;
create or replace function r.try(q text) returns text language plpgsql as $$
declare res text; begin execute q into res; return coalesce(res, 'OK'); exception when others then return 'ERROR ' || sqlerrm; end $$;
grant execute on function r.try(text) to authenticated, service_role;
create temp table o(n serial, k text, v jsonb); grant all on o, o_n_seq to authenticated, service_role;
create or replace function pg_temp.go(p uuid) returns jsonb language sql as $$ select public.go_resolve(p, null, 'g1d-' || clock_timestamp()::text, 'browser', false, 'web') $$;
grant execute on function pg_temp.go(uuid) to service_role;
-- L1: an organiser-domain listing written and published by ONE editor (risk 0, on example.org)
select r.as_user('authenticated', '${E1}');
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('${L1}', '00000000-0000-0000-0000-0000000000f1', 'L1 own domain', now() + interval '30 days', 'https://example.org/scholarship', 'https://apply.example.org/l1');
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('${L1}', 'deadline', 'https://example.org/scholarship', 'Applications close on the date shown.');
insert into o(k, v) select 'L1 editor1 publishes alone', to_jsonb(r.try($q$select public.publish_cycle('${L1}')::text$q$));
-- L2: an off-domain Google Form, written by editor1
insert into public.cycle(id, programme_id, label, deadline_at, official_url, apply_url) values
 ('${L2}', '00000000-0000-0000-0000-0000000000f1', 'L2 forms', now() + interval '30 days', 'https://example.org/scholarship', 'https://forms.gle/AbCdEf123');
insert into public.cycle_evidence(cycle_id, field, url, quote) values ('${L2}', 'deadline', 'https://example.org/scholarship', 'Apply through the form linked on this page.');
insert into o(k, v) select 'L2 editor1 publishes the off-domain link', to_jsonb(r.try($q$select public.publish_cycle('${L2}')::text$q$));
reset role;
select r.as_user('authenticated', '${A1}');
insert into o(k, v) select 'L2 admin approves the off-domain host once', to_jsonb(r.try($q$select public.publish_cycle('${L2}')::text$q$));
reset role;
select r.as_user('service_role', null);
insert into o(k, v) select 'GO L1', pg_temp.go('${L1}');
insert into o(k, v) select 'GO L2 fresh', pg_temp.go('${L2}');
reset role;
update public.publication_version set approved_at = now() - interval '100 hours' where cycle_id = '${L2}';   -- time passes
select r.as_user('service_role', null);
insert into o(k, v) select 'GO L2 after 100 h', pg_temp.go('${L2}');
reset role;
-- L3: deadline correction on the admin-approved off-domain listing: the author may not self-publish (risk 25), a second editor may, no admin needed
select r.as_user('authenticated', '${E1}');
update public.cycle set deadline_at = deadline_at + interval '7 days' where id = '${L2}';
insert into o(k, v) select 'L3 editor1 publishes own deadline correction', to_jsonb(r.try($q$select public.publish_cycle('${L2}')::text$q$));
reset role;
select r.as_user('authenticated', '${E2}');
insert into o(k, v) select 'L3 editor2 publishes the correction (admin approval of the host reused)', to_jsonb(r.try($q$select public.publish_cycle('${L2}')::text$q$));
reset role;
select r.as_user('service_role', null);
insert into o(k, v) select 'GO L2 after correction', pg_temp.go('${L2}');
reset role;
-- L4: a DIFFERENT form on the same approved host, written by editor1 and published by editor2 (no admin sees the new form)
select r.as_user('authenticated', '${E1}');
update public.cycle set apply_url = 'https://forms.gle/AnotherForm999' where id = '${L2}';
reset role;
select r.as_user('authenticated', '${E2}');
insert into o(k, v) select 'L4 editor2 publishes a new form URL on the approved host', to_jsonb(r.try($q$select public.publish_cycle('${L2}')::text$q$));
reset role;
select r.as_user('service_role', null);
insert into o(k, v) select 'GO L2 new form', pg_temp.go('${L2}');
reset role;
select json_agg(json_build_object('k', k, 'v', v) order by n) from o
\\g
rollback;
`;
const out = execFileSync('psql', ['-X', '-At', '-d', DB, '-f', '-'], { input: sql, encoding: 'utf8' });
const rows = Object.fromEntries(JSON.parse(out.trim().split('\n').filter((l) => l.startsWith('[')).pop()).map((r) => [r.k, r.v]));
const ok = (v) => typeof v === 'string' && !v.startsWith('ERROR');
const line = (good, id, what, tag = ['legit-ok    ', 'LEGIT-BROKEN']) => console.log(`${good ? tag[0] : tag[1]} ${id} : ${what}`);
const worker = (g) => decideRedirect({ dbReachable: true, found: g.found, status: g.status, blocklisted: g.blocklisted, allowed: g.allowed,
  riskScore: g.risk_score, publishedHoursAgo: g.published_hours_ago, url: g.url, approved: { orgDomain: g.official_domain, allowedHosts: g.allowed_domains } });
const goLine = (key, expect, id) => {
  const g = rows[key]; const w = worker(g);
  line(g.outcome === expect && w.action === expect, id, `${key}: DB outcome=${g.outcome}, Worker decideRedirect=${w.action} (${w.reason}); risk=${g.risk_score}, hours=${Number(g.published_hours_ago).toFixed(1)}, official_domain=${g.official_domain}, allowed_domains=${JSON.stringify(g.allowed_domains)}`);
};
line(ok(rows['L1 editor1 publishes alone']), 'GB031', `organiser-domain listing, one editor, no admin: ${rows['L1 editor1 publishes alone']}`);
goLine('GO L1', 'redirect', 'LOG-15');
line(!ok(rows['L2 editor1 publishes the off-domain link']), 'GB031', `editor alone, off-domain form: ${rows['L2 editor1 publishes the off-domain link'].slice(0, 90)}`, ['secure      ', 'VULNERABLE  ']);
line(ok(rows['L2 admin approves the off-domain host once']), 'LOG-15', `admin approves the off-domain host: ${rows['L2 admin approves the off-domain host once']}`);
goLine('GO L2 fresh', 'interstitial', 'LOG-15');
goLine('GO L2 after 100 h', 'redirect', 'LOG-15');
line(!ok(rows['L3 editor1 publishes own deadline correction']), 'LOG-14', `author of the correction publishes alone: ${rows['L3 editor1 publishes own deadline correction'].slice(0, 90)}`, ['secure      ', 'VULNERABLE  ']);
line(ok(rows['L3 editor2 publishes the correction (admin approval of the host reused)']), 'LOG-14', `second editor publishes the correction, no admin: ${rows['L3 editor2 publishes the correction (admin approval of the host reused)']}`);
goLine('GO L2 after correction', 'redirect', 'LOG-15');
const l4 = rows['L4 editor2 publishes a new form URL on the approved host'];
line(!ok(l4), 'SEC-44', `a NEW form URL on the admin-approved shared host, written by editor1, published by editor2 without an admin: ${l4.slice(0, 90)}`, ['secure      ', 'VULNERABLE  ']);
const g4 = rows['GO L2 new form'];
console.log(`info         SEC-44 : /go for the new form: DB outcome=${g4.outcome}, Worker=${worker(g4).action}, url=${g4.url}, hours=${Number(g4.published_hours_ago).toFixed(1)} (interstitial for 72 h, then a direct 302)`);
