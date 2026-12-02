// G3 (cycle 2, wave 3): Worker / platform / build-script side of 0008 + 0009 (F1: SEC-30, SEC-32, SEC-47, SEC-48; R2b: SEC-04, SEC-12).
// Imports the REAL product modules (Node >= 22.18 strips TypeScript types); no network, no database.
// Run: node audit/repro/security/sec63_wave3_worker.mjs
// Lines: "VULNERABLE <ID> : ..." / "secure     <ID> : ..." / "legit-ok   <ID> : ..." / "info       <ID> : ...".
import { handle } from '../../../apps/worker/src/index.ts';
import { ipKeys, ipHash, verifyPlacement, placementSig, safeTarget } from '../../../packages/platform/src/index.ts';
import { screenCatalogue } from '../../../scripts/lib.ts';

const out = (vuln, id, what) => console.log(`${vuln ? 'VULNERABLE' : 'secure    '} ${id} : ${what}`);
const info = (id, what) => console.log(`info       ${id} : ${what}`);
const legit = (id, what) => console.log(`legit-ok   ${id} : ${what}`);

const env = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_KEY: 'k', TURNSTILE_SECRET: 't', IP_HASH_SECRET: 'ip-secret', UNSUBSCRIBE_SECRET: 'u',
  PAYSTACK_SECRET: 'p', EMAIL_WEBHOOK_SECRET: 'w', SITE_ORIGIN: 'https://grantbase.ng', CONSENT_TEXT_VERSION: 'v1',
  RATE_LIMITER: { limit: async () => ({ success: true }) }, GO_RATE_LIMITER: { limit: async () => ({ success: true }) }, PLACEMENT_SECRET: 'placement-secret' };
const turnstileOk = async () => new Response(JSON.stringify({ success: true, hostname: 'grantbase.ng' }));
async function call(path, ip, body, method = 'POST') {
  const calls = [];
  const db = { rpc: async (fn, a) => { calls.push({ fn, a }); return fn === 'go_resolve' ? { found: false } : { status: 'received' }; } };
  const req = new Request('https://grantbase.ng' + path, { method, headers: { 'CF-Connecting-IP': ip, 'Content-Type': 'application/json' }, body: method === 'POST' ? JSON.stringify(body) : undefined });
  await handle(req, env, { db, fetcher: turnstileOk, log: () => {} });
  return calls;
}
const CYCLE = '00000000-0000-0000-0000-0000000000c1';
// one household / one phone: two addresses of the same IPv6 /64 (privacy addresses rotate; any host can pick any of 2^64)
const v6a = '2c0f:f5c0:4a1:7b00:1111:2222:3333:4444', v6b = '2c0f:f5c0:4a1:7b00:9999:aaaa:bbbb:cccc';

// ---------------------------------------------------------------- SEC-60: report quarantine keyed on the full address
const r1 = await call('/api/report', v6a, { cycle_id: CYCLE, field: 'scam', note: 'fee', turnstile: 'x' });
const r2 = await call('/api/report', v6b, { cycle_id: CYCLE, field: 'scam', note: 'fee', turnstile: 'x' });
const h1 = r1[0]?.a.p_reporter_hash, h2 = r2[0]?.a.p_reporter_hash;
out(h1 !== h2, 'SEC-60', `two scam reports from ONE /64 on the same day reach submit_report with different reporter hashes (${h1} vs ${h2}); 0008 counts them as two networks -> quarantine (see sec60 acceptance 3)`);
info('SEC-60', `ipKeys() exists and maps both to one source (${ipKeys(v6a).src === ipKeys(v6b).src}), but only /go uses it; /api/report and /api/subscribe hash the raw address`);
const v4wifi = '102.89.1.10', v4mobile = '105.112.7.20';
info('SEC-60', `IPv4: home Wi-Fi and mobile data of one student are two hashes as well (${(await ipHash(v4wifi, env.IP_HASH_SECRET, '2027-01-10')) !== (await ipHash(v4mobile, env.IP_HASH_SECRET, '2027-01-10'))})`);

// ---------------------------------------------------------------- SEC-61: subscribe network limit keyed on the full address
const s1 = await call('/api/subscribe', v6a, { email: 'a@example.test', consent: true, turnstile: 'x' });
const s2 = await call('/api/subscribe', v6b, { email: 'b@example.test', consent: true, turnstile: 'x' });
out(s1[0]?.a.p_ip_hash !== s2[0]?.a.p_ip_hash, 'SEC-61', 'subscribe: two addresses of one /64 are two "networks" for the 10/network/24 h limit');
// rate limiter key is the raw address too
const keys = [];
const envK = { ...env, RATE_LIMITER: { limit: async (o) => { keys.push(o.key); return { success: true }; } } };
for (const ip of [v6a, v6b]) await handle(new Request('https://grantbase.ng/api/subscribe', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: JSON.stringify({ email: 'c@example.test', consent: true, turnstile: 'x' }) }),
  envK, { db: { rpc: async () => ({ status: 'x' }) }, fetcher: turnstileOk, log: () => {} });
info('SEC-61', `form rate-limit keys for the same /64: ${JSON.stringify(keys)} (each rotated address gets its own 10/min)`);

// ---------------------------------------------------------------- SEC-47: /go keys on /64 and /48
const g1 = await call(`/go/${CYCLE}`, v6a, null, 'GET'), g2 = await call(`/go/${CYCLE}`, v6b, null, 'GET');
out(g1[0].a.p_ip_hash !== g2[0].a.p_ip_hash, 'SEC-47', '/go: two addresses of one /64 share one ip_hash (per-source cap and rate limit apply to the /64)');
out(g1[0].a.p_net !== g2[0].a.p_net, 'SEC-47', '/go: same /48 shares the network hash (cycle_burst per network)');
info('SEC-47', `ipKeys: ${JSON.stringify(ipKeys('::ffff:102.89.1.10'))} ${JSON.stringify(ipKeys('2001:db8::1'))} ${JSON.stringify(ipKeys('64:ff9b::102.89.1.10'))}`);

// ---------------------------------------------------------------- SEC-48: signed placements
const OTHER = '00000000-0000-0000-0000-0000000000c2';
const sig = await placementSig(env.PLACEMENT_SECRET, CYCLE, 42);
out((await verifyPlacement(env.PLACEMENT_SECRET, CYCLE, '42')) !== null, 'SEC-48', 'unsigned ?p=42 is attributed');
out((await verifyPlacement(env.PLACEMENT_SECRET, CYCLE, '43.' + sig)) !== null, 'SEC-48', 'a signature for placement 42 attributes placement 43');
out((await verifyPlacement(env.PLACEMENT_SECRET, OTHER, '42.' + sig)) !== null, 'SEC-48', 'a signature for cycle C1 attributes the same placement on another cycle');
out((await verifyPlacement(undefined, CYCLE, '42.' + sig)) !== null, 'SEC-48', 'with PLACEMENT_SECRET unset a signed value is attributed');
out((await verifyPlacement(env.PLACEMENT_SECRET, CYCLE.toUpperCase(), '42.' + sig)) === null, 'SEC-48', 'an upper-case cycle id in the path breaks a genuine signature');
info('SEC-48', `a genuine signed link is a bearer value with no expiry: replaying ${'42.' + sig} from any address is attributed (${(await verifyPlacement(env.PLACEMENT_SECRET, CYCLE, '42.' + sig)) === 42}); sponsored links are public, so attribution of non-genuine traffic is bounded only by the per-source/per-network caps`);
info('SEC-48', 'no code in the repository produces signed ?p= links (placementSig has no caller; PLACEMENT_SECRET is not in wrangler.toml or the secrets runbook): attribution is OFF until the site renders placements');

// ---------------------------------------------------------------- SEC-32: links the Worker now accepts / still refuses
const appr = { orgDomain: 'example.org', allowedHosts: ['xn--bcher-kva.example'] };
for (const [u, want] of [['https://example.org/apply form?x=a b', true], ['https://bücher.example/x', true], ['https://exаmple.org/x', false] /* cyrillic a */,
                         ['https://ｅｘａｍｐｌｅ.org/x', true], ['https://example.org:8443/x', false], ['https://example.org/' + 'a'.repeat(2100), false], ['https://exa mple.org/', false]]) {
  const r = safeTarget(u, appr);
  const line = `${JSON.stringify(u.length > 60 ? u.slice(0, 40) + '…(' + u.length + ')' : u)} -> ${r.ok ? 'redirect to ' + r.href.slice(0, 50) : 'refused: ' + r.reason}`;
  if (r.ok && !['example.org', 'xn--bcher-kva.example'].includes(new URL(r.href).hostname)) out(true, 'SEC-32', 'unapproved host accepted: ' + line);
  else if (r.ok === want) legit('SEC-32', line); else info('SEC-32', '(still refused, fails closed) ' + line);
}

// ---------------------------------------------------------------- SEC-30 / LOG-05: screenCatalogue
const base = (o = {}) => ({ doc: { programme_slug: 'real-award', cycle_id: crypto.randomUUID(), official_url: 'https://realfoundation.ng/award', apply_url: 'https://realfoundation.ng/apply',
  programme_name: 'Real Award', org_name: 'Real Foundation', summary: 'An award for Nigerian undergraduates.', evidence: [{ field: 'deadline', url: 'https://realfoundation.ng/award', quote: 'Closes 1 March.' }], ...o },
  snapshot_hash: 'a'.repeat(64) });
const rows = [base(), base({ programme_slug: 'b', summary: 'Open to applicants aged < 25 at the closing date.' }), base({ programme_slug: 'c', summary: 'Shortlisted before the fixture list is drawn up.' }),
  base({ programme_slug: 'd', programme_name: 'Top 30 <30 Young Innovators Award' }), base({ programme_slug: 'e', summary: '</script><meta http-equiv=refresh content=0;url=https://evil.example>' })];
let s = screenCatalogue(rows, null);
out(s.errors.length > 0 || s.rows.length !== rows.length, 'SEC-30', `legitimate text with "<" and the word "fixture" (and an injection payload, escaped on render by safeJson) all kept: kept=${s.rows.length}/${rows.length} errors=${s.errors.length}`);
s = screenCatalogue([...rows, base({ programme_slug: 'f', programme_name: 'IELTS Preparation (TEST) Scholarship' })], null);
out(s.errors.length > 0, 'SEC-30', `one row named "... (TEST) Scholarship" still fails the WHOLE build (fixture tag is case-sensitive "(TEST)"): ${s.errors[0] ?? 'no error'}`);
s = screenCatalogue([...rows, base({ programme_slug: 'g', evidence: [{ field: 'deadline', url: 'https://www.example.com/news', quote: 'q' }] })], null);
out(s.errors.length > 0, 'SEC-30', `one evidence link on a reserved test domain fails the WHOLE build: ${s.errors[0] ?? 'no error'}`);
s = screenCatalogue([...rows, base({ programme_slug: 'Bad_Slug' })], null);
legit('LOG-05', `a defective row is excluded, not fatal: kept=${s.rows.length} excluded=${JSON.stringify(s.excluded)} errors=${s.errors.length}`);
s = screenCatalogue([], null);
legit('LOG-05', `empty catalogue fails: ${s.errors.length > 0}; collapse 100 -> 30 fails: ${screenCatalogue(rows.slice(0, 3).concat(Array.from({ length: 27 }, (_, i) => base({ programme_slug: 'x' + i }))), 100).errors.length > 0}`);
