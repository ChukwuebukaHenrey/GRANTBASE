// SEC-02 / SEC-20 cycle 2 (G1d): hostile URLs against the LIVE database functions of migration 0007, compared with
// the WHATWG URL parser (Node's URL, the algorithm browsers use). Unlike sec02_host_parse.mjs and sec20_source_hosts.mjs
// (which re-implement the pre-0007 regex in JS), this script asks Postgres: app.canonical_host, app.valid_https_url,
// app.host_allowed, app.browser_host, app.is_secondary_url, the GB042 link trigger and the GB037 evidence guard.
//
// EXPECTED SECURE (the invariant): whenever the DB stores or allows a link, the browser goes to the same host the DB
// checked. Concretely, for every input:
//   * valid_https_url(u)            => new URL(u).hostname === canonical_host(u)
//   * valid_https_url(u) && host_allowed(u, 'example.org') => browser host is example.org or a subdomain of it
//   * the GB042 trigger accepts u as editor1          => valid_https_url(u)
//   * browser host is (a subdomain of) the registered aggregator => GB037 or GB042 refuses the evidence row
// Inputs the DB refuses although a browser would accept them are printed as "fails closed" (false negatives only).
//
// Run (needs the DB built by run.sh, i.e. 00_fixtures.sql loaded):
//   REPRO_DB=gb_g1d_repro PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres node audit/repro/security/sec40_host_live.mjs
import { execFileSync } from 'node:child_process';

const DB = process.env.REPRO_DB ?? 'gb_audit_g1_repro';
const verdict = (vuln, id, what) => console.log(`${vuln ? 'VULNERABLE ' : 'secure     '} ${id} : ${what}`);
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

const inputs = [
  // controls
  'https://example.org/x', 'https://apply.example.org/form', 'https://scholarsagg.example/x',
  // cycle-1 repro strings
  'https://evil.example\\.example.org/x', 'https://example.org:x@evil.example/x', 'https://example.org@evil.example/x',
  'https://example.org:443/x', 'https://example.org./x', 'https://EXAMPLE.org/x', 'HTTPS://example.org/x',
  // scheme confusion
  'https:/evil.example/x', 'https:\\\\evil.example/x', 'https:evil.example/x', 'https:///evil.example/x', ' https://example.org/x',
  'https://example.org\\@evil.example/x', 'https://example.org;@evil.example/x', 'https://example.org#@evil.example/x',
  'https://example.org?@evil.example/x', 'https://evil.example/\\@example.org',
  // whitespace and control characters
  'https://exam\nple.org/x', 'https://example.org\t/x', '\thttps://evil.example/x', 'https://evil.example\r\n.example.org/x',
  'https://example.org/ x', /* NUL: Postgres text cannot hold it, refused before any check */ 'https://evil.example\u000b.example.org/x',
  // percent-encoding
  'https://example%2Eorg/x', 'https://evil.example%2f.example.org/x', 'https://example.org%40evil.example/x',
  'https://ex%61mple.org/x', 'https://evil.example%5C.example.org/x', 'https://evil.example%252e.example.org/x',
  // IP literals
  'https://127.0.0.1/x', 'https://2130706433/x', 'https://0x7f.1/x', 'https://127.1/x', 'https://[::1]/x',
  'https://[::ffff:7f00:1]/x', 'https://example.0x7f/x', 'https://example.org.0x7f/x', 'https://1.2.3.4.example.org/x',
  // punycode and Unicode
  'https://xn--exmple-cua.org/x', 'https://XN--EXMPLE-CUA.org/x', 'https://Xn--exmple-cua.org/x', 'https://xn--80ak6aa92e.com/x',
  'https://xn--e.example.org/x', 'https://exаmple.org/x' /* Cyrillic a */, 'https://example．org/x' /* fullwidth dot */,
  'https://example。org/x' /* ideographic dot */, 'https://exa​mple.org/x' /* zero-width space */,
  'https://exa­mple.org/x' /* soft hyphen */, 'https://İexample.org/x' /* dotted capital I */,
  'https://Kexample.org/x' /* Kelvin sign */, 'https://ſcholarsagg.example/x' /* long s */,
  // label and length limits
  `https://${'a'.repeat(63)}.example.org/x`, `https://${'a'.repeat(64)}.example.org/x`,
  `https://${Array(70).fill('abcd').join('.')}.example.org/x`, `https://example.org/${'p'.repeat(2100)}`,
  'https://-example.org/x', 'https://example-.org/x', 'https://a_b.example.org/x', 'https://example.org:/x',
  'https://notexample.org/x', 'https://example.org.evil.example/x', 'https://example.org-evil.example/x',
  // aggregator (GB037) variants
  'https://SCHOLARSAGG.example/x', 'https://scholarsagg.example./x', 'https://www.scholarsagg.example/x',
  'https://blog.scholarsagg.example/x', 'https://example.org:x@scholarsagg.example/x',
  'https://scholarsagg.example\\.example.org/x', 'https://scholarsagg.example:443/x',
];

const sql = `
\\set QUIET on
\\set ON_ERROR_STOP on
begin;
-- an aggregator registered by an editor, as in sec20
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
insert into public.source(id, name, url, kind) values ('00000000-0000-0000-0040-000000000001', 'Scholars Agg', 'https://scholarsagg.example/', 'aggregator');
reset role;
create temp table hin(i int, u text);
insert into hin values ${inputs.map((u, i) => `(${i}, convert_from(decode('${b64(u)}', 'base64'), 'UTF8'))`).join(',\n')};
create temp table hout(i int, trig text, ev text);
grant all on hin, hout to authenticated;
select r.as_user('authenticated', '00000000-0000-0000-0000-0000000000e1');
do $$ declare x record; t text; e text; begin
  for x in select * from hin order by i loop
    begin update public.cycle set apply_url = x.u where id = '00000000-0000-0000-0000-0000000000c1'; t := 'accepted';
    exception when others then t := left(sqlerrm, 6); end;
    begin insert into public.cycle_evidence(cycle_id, field, url, quote) values ('00000000-0000-0000-0000-0000000000c1', 'deadline', x.u, 'q'); e := 'accepted';
    exception when others then e := left(sqlerrm, 6); end;
    insert into hout values (x.i, t, e);
  end loop; end $$;
reset role;
select json_agg(json_build_object('i', h.i, 'canon', app.canonical_host(h.u), 'valid', app.valid_https_url(h.u),
       'allowed', app.host_allowed(h.u, 'example.org', '{}'), 'bhost', app.browser_host(h.u), 'secondary', app.is_secondary_url(h.u),
       'trig', o.trig, 'ev', o.ev) order by h.i)
  from hin h join hout o using (i)
\\g
rollback;
`;
const out = execFileSync('psql', ['-X', '-At', '-d', DB, '-f', '-'], { input: sql, encoding: 'utf8', maxBuffer: 1 << 26 });
const rows = JSON.parse(out.trim().split('\n').filter((l) => l.startsWith('[')).pop());

const browserHost = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.hostname : `(${x.protocol})`; } catch { return null; } };
const under = (h, d) => h === d || (h ?? '').endsWith('.' + d);
let bad = 0, failsClosed = 0;
for (const r of rows) {
  const u = inputs[r.i];
  const bh = browserHost(u);
  const show = JSON.stringify(u.length > 90 ? u.slice(0, 60) + `…(${u.length} chars)` : u);
  const problems = [];
  if (r.valid && bh === null) {   // no browser can open it: the Worker's safeTarget re-parse blocks it (availability, not a bypass)
    verdict(false, 'SEC-40 avail', `${show}: stored as ${r.canon} although no browser can parse it (invalid punycode); /go fails closed (410), see SEC-32`);
    continue;
  }
  if (r.valid && bh !== r.canon) problems.push(`valid_https_url=true but browser host ${bh} != canonical ${r.canon}`);
  if (r.valid && r.allowed && !under(bh, 'example.org')) problems.push(`host_allowed(example.org)=true but browser goes to ${bh}`);
  if (r.trig === 'accepted' && !r.valid) problems.push('GB042 trigger accepted a link valid_https_url rejects');
  if (under(bh, 'scholarsagg.example') && r.ev === 'accepted') problems.push(`aggregator evidence accepted (browser host ${bh})`);
  if (problems.length) { bad++; verdict(true, 'SEC-40', `${show}: ${problems.join('; ')}`); continue; }
  const note = r.valid ? `stored as ${r.canon}` : bh && !String(bh).startsWith('(') ? `refused; browser host ${bh} (fails closed)` : `refused; browser: ${bh ?? 'invalid URL'}`;
  if (!r.valid && bh && !String(bh).startsWith('(')) failsClosed++;
  verdict(false, 'SEC-40', `${show}: canonical=${r.canon} valid=${r.valid} allowed(example.org)=${r.allowed} GB042=${r.trig} evidence=${r.ev} -> ${note}`);
}
// Defence in depth: canonical_host lowercases BEFORE checking the character set, so a non-ASCII host can come back as an
// ASCII host the browser does not visit. valid_https_url and GB042 still refuse these (the as-written host must equal it).
for (const r of rows) {
  const u = inputs[r.i];
  if (r.canon && /[^\x00-\x7f]/.test(u) && !r.valid && browserHost(u) !== r.canon) {
    verdict(false, 'SEC-40 note', `canonical_host(${JSON.stringify(u)}) = ${r.canon} but browser host = ${browserHost(u)}; harmless only because every caller that allows also requires valid_https_url (host_allowed alone would say true for ${r.canon})`);
  }
}
console.log(`summary: ${rows.length} inputs, ${bad} where the DB and the browser disagree on an allowed link, ${failsClosed} refused that a browser would open (false negatives)`);
