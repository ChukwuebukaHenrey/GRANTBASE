// Cycle-2 verification of R4's corrections (SEC-02 Worker side, SEC-13, SEC-14, SEC-15, SEC-16 Worker side, SEC-17, SEC-08 gate)
// plus new findings SEC-30..32. Imports the REAL product modules (Node >= 22.18 strips TypeScript types natively); no network.
// Run: node audit/repro/security/sec30_r4_cycle2.mjs
// Line format: "secure     <ID> : ..." (expected-secure behaviour held)  /  "VULNERABLE <ID> : ..." (insecure or regressed)
import { safeTarget, decideRedirect, normaliseHost } from '../../../packages/platform/src/index.ts';
import { handle, redactRoute, verifyTurnstile, timingSafeEqual } from '../../../apps/worker/src/index.ts';
import { authorise, constantTimeEqual } from '../../../supabase/functions/dispatcher/auth.ts';
import { checkCatalogue } from '../../../scripts/lib.ts';

const out = (vuln, id, what) => console.log(`${vuln ? 'VULNERABLE' : 'secure    '} ${id} : ${what}`);
const approved = { orgDomain: 'example.org', allowedHosts: ['partner-portal.com'] };
const browserHost = (u) => { try { return new URL(u).hostname; } catch { return '(invalid)'; } };
const reallyApproved = (u) => { const h = browserHost(u).replace(/\.$/, ''); return h === 'example.org' || h.endsWith('.example.org') || h === 'partner-portal.com'; };

// ---------------------------------------------------------------- SEC-02 (Worker): safeTarget bypass attempts
const attacks = [
  'https://evil.example\\.example.org/x', 'https://example.org:x@evil.example/x', 'https://example.org@evil.example/x',
  'https://evil.example%2E.example.org/x', 'https://evil%2eexample.org/x', 'https://evil.example\t.example.org/x', 'https://evil.example\n.example.org/x',
  'https://EVIL.example/x', 'https://evil.example。example.org/x', 'https://evil.example．example.org/x', 'https://evil­example.org/x',
  'https://ex​ample.org.evil.example/x', 'https://exаmple.org/x' /* cyrillic a */, 'https://xn--exmple-4nf.org/x',
  'https://2130706433/x', 'https://0x7f.0.0.1/x', 'https://127.1/x', 'https://[::1]/x', 'https://[::ffff:7f00:1]/x',
  'https://evilexample.org/x', 'https://example.org.evil.example/x', 'https://example.org./x', 'https://example.org:443/x',
  'https://' + 'a'.repeat(63) + '.' + 'b'.repeat(63) + '.evil.example/x', 'https://' + ('a'.repeat(60) + '.').repeat(40) + 'example.org/x',
  'http://example.org/x', 'javascript:alert(1)//https://example.org', 'data:text/html,https://example.org', '//evil.example/x',
  'https://example.org#@evil.example', 'https://example.org?@evil.example', 'https:\\\\evil.example', 'https:/evil.example', 'HTTPS://evil.example/',
  ' https://evil.example/', 'https://partner-portal.com.evil.example/', 'https://sub.partner-portal.com/'];
let bypass = 0;
for (const u of attacks) {
  const r = safeTarget(u, approved);
  if (r.ok && !reallyApproved(r.href)) { bypass++; out(true, 'SEC-02', `safeTarget accepted ${JSON.stringify(u)} -> browser host ${browserHost(r.href)}`); }
}
out(bypass > 0, 'SEC-02', `safeTarget: ${attacks.length - bypass}/${attacks.length} attack strings refused or resolve to an approved host (Location uses t.href)`);
// the redirect decision now depends on safeTarget; a 'published' state with an evil URL and allowed=true (the old DB answer) is blocked
const d = decideRedirect({ dbReachable: true, found: true, status: 'published', allowed: true, url: 'https://evil.example\\.example.org/', approved });
out(d.action === 'redirect', 'SEC-02', `decideRedirect(DB allowed=true, url with backslash) -> ${d.action}`);
const noHosts = decideRedirect({ dbReachable: true, found: true, status: 'published', allowed: true, url: 'https://apply.example.org/form' });
out(noHosts.action === 'redirect', 'SEC-02', `without DB-returned hosts (R1 go_resolve not landed) /go -> ${noHosts.action} (EXPECTED fail-closed, GB-F-037; not a finding)`);

// regressions: legitimate official links that must still redirect
const legit = ['https://example.org', 'https://example.org/apply?x=1&y=2#top', 'https://apply.example.org/form', 'https://EXAMPLE.ORG/Apply',
  'https://partner-portal.com/grantbase', 'https://example.org/path/with%20encoded%20space', 'https://example.org/a;b,c~d!e*f(g)h'];
for (const u of legit) { const r = safeTarget(u, approved); if (!r.ok) out(true, 'SEC-32', `legitimate link refused: ${JSON.stringify(u)} (${r.reason})`); }
const legitRefused = [['https://example.org/My Form.pdf', 'raw space in path (browsers accept; DB check allows)'],
  ['https://bücher.example.org/', 'IDN written in Unicode (punycode form passes)'], ['https://example.org/' + 'q'.repeat(2100), 'URL longer than 2048 chars'],
  ['https://example.org:8443/apply', 'explicit non-default port']];
for (const [u, why] of legitRefused) { const r = safeTarget(u, approved); out(!r.ok, 'SEC-32', `${r.ok ? 'accepted' : 'refused'} plausible official link: ${why}`); }
console.log(`note       SEC-02 : normaliseHost('org') = ${normaliseHost('org')}: a single-label orgDomain would allow *.org; safe only while official_domain keeps its DB regex (requires a dot)`);

// ---------------------------------------------------------------- SEC-13: redaction of logged routes
const tok = 'AbCdEfGhIjKlMnOpQrStUv';   // 22 chars, same shape as real tokens
for (const p of [`/u/${tok}`, `/cal/${tok}.ics`, `/u/${tok}/`, `/cal/${tok}.ics/x`, `/go/00000000-0000-0000-0000-0000000000c1`, `/confirm`, `/webhooks/email`]) {
  const r = redactRoute(p);
  out(r.includes(tok), 'SEC-13', `redactRoute(${p}) -> ${r}`);
}
const logged = [];
const env = { SUPABASE_URL: 'https://db.invalid', SUPABASE_SERVICE_KEY: 'k', TURNSTILE_SECRET: 's', IP_HASH_SECRET: 'i', UNSUBSCRIBE_SECRET: 'u',
  PAYSTACK_SECRET: 'p', EMAIL_WEBHOOK_SECRET: 'webhook-secret-value-1234567890', SITE_ORIGIN: 'https://grantbase.ng', CONSENT_TEXT_VERSION: 'v' };
const db = { rpc: async (fn) => (fn === 'calendar_feed' ? [] : fn === 'subscribe_confirm' ? 'active' : 'ok') };
for (const u of [`https://grantbase.ng/confirm?token=${tok}`, `https://grantbase.ng/cal/${tok}.ics`, `https://grantbase.ng/u/${tok}`]) {
  await handle(new Request(u), env, { db, log: (l) => logged.push(JSON.stringify(l)) });
}
await handle(new Request(`https://grantbase.ng/webhooks/email?key=${env.EMAIL_WEBHOOK_SECRET}`, { method: 'POST', body: '{}' }), env, { db, log: (l) => logged.push(JSON.stringify(l)) });
out(logged.some((l) => l.includes(tok) || l.includes(env.EMAIL_WEBHOOK_SECRET)), 'SEC-13', `Worker log lines carry no token/secret: ${logged.join(' | ')}`);
const viaQuery = await handle(new Request(`https://grantbase.ng/webhooks/email?key=${env.EMAIL_WEBHOOK_SECRET}`, { method: 'POST', body: '{}' }), env, { db, log: () => {} });
out(viaQuery.status === 200, 'SEC-13', `legacy ?key= webhook form still accepted (status ${viaQuery.status}); the secret stays in zone-level request logs/analytics if the provider is configured that way`);

// ---------------------------------------------------------------- SEC-14: dispatcher authorisation
const S = 'x'.repeat(40);
const cases = [[`Bearer ${S}`, S, true], ['Bearer undefined', undefined, false], ['Bearer ', '', false], [`Bearer ${S}`, 'short', false],
  [`Bearer ${S}x`, S, false], [`bearer ${S}`, S, false], [`Bearer ${S}\n`, S, false], [null, S, false], [`Bearer ${S.slice(0, 39)}`, S, false]];
let bad = 0; for (const [h, s, want] of cases) if (authorise(h, s).ok !== want) { bad++; out(true, 'SEC-14', `authorise(${JSON.stringify(h)}, ${JSON.stringify(s)}) = ${!want}`); }
out(bad > 0, 'SEC-14', `dispatcher authorise(): ${cases.length - bad}/${cases.length} cases correct (unset/weak secret -> 500, wrong -> 403)`);
out(!(constantTimeEqual('', '') === true && constantTimeEqual('a', '') === false && constantTimeEqual('ab', 'abc') === false && timingSafeEqual('', '') === false),
    'SEC-14', 'constant-time comparators: correct results on empty/prefix inputs; Worker timingSafeEqual refuses an empty secret');
// timing: same work for early vs late mismatch (coarse check, 200k iterations)
const t = (a, b) => { const s = process.hrtime.bigint(); for (let i = 0; i < 200000; i++) constantTimeEqual(a, b); return Number(process.hrtime.bigint() - s); };
const early = t('y' + S.slice(1), S), late = t(S.slice(0, 39) + 'y', S);
out(Math.abs(early - late) / Math.max(early, late) > 0.25, 'SEC-14', `timing early-vs-late mismatch differ by ${Math.round(100 * Math.abs(early - late) / Math.max(early, late))}% (no data-dependent branch in the loop)`);

// ---------------------------------------------------------------- SEC-15: Paystack
const { createHmac } = await import('node:crypto');
const pay = async (data) => {
  const raw = JSON.stringify({ event: 'charge.success', data });
  const calls = []; const r = await handle(new Request('https://grantbase.ng/webhooks/paystack', { method: 'POST', body: raw,
    headers: { 'x-paystack-signature': createHmac('sha512', env.PAYSTACK_SECRET).update(raw).digest('hex') } }), env,
    { db: { rpc: async (fn, a) => { calls.push([fn, a]); return 'recorded'; } }, log: () => {} });
  return { status: r.status, body: await r.json(), calls };
};
const cid = '00000000-0000-0000-0000-0000000000d1';
const usd = await pay({ reference: 'ref-usd', amount: 5000000, currency: 'USD', metadata: { campaign_id: cid } });
out(usd.calls.length > 0, 'SEC-15', `USD charge -> ${JSON.stringify(usd.body)} (no record_payment call)`);
const badCid = await pay({ reference: 'ref-bad', amount: 5000000, currency: 'NGN', metadata: { campaign_id: "x'; drop" } });
out(badCid.status !== 200 || badCid.calls[0]?.[1].p_campaign !== null, 'SEC-15', `malformed campaign id -> status ${badCid.status}, p_campaign=${badCid.calls[0]?.[1].p_campaign}`);
const neg = await pay({ reference: 'ref-neg', amount: -100, currency: 'NGN', metadata: { campaign_id: cid } });
out(neg.calls.length > 0, 'SEC-15', `negative amount -> ${JSON.stringify(neg.body)}`);
const badRef = await pay({ reference: '../../x\n', amount: 100, currency: 'NGN' });
out(badRef.calls.length > 0, 'SEC-15', `malformed reference -> ${JSON.stringify(badRef.body)}`);
const forged = await handle(new Request('https://grantbase.ng/webhooks/paystack', { method: 'POST', body: '{"event":"charge.success"}', headers: { 'x-paystack-signature': 'a'.repeat(128) } }), env, { db, log: () => {} });
out(forged.status !== 401, 'SEC-15', `forged signature -> ${forged.status}`);

// ---------------------------------------------------------------- SEC-16 (Worker): click token bounds
let sentToken;
await handle(new Request(`https://grantbase.ng/go/00000000-0000-0000-0000-0000000000c1?t=${'A'.repeat(5000)}`, { headers: { 'User-Agent': 'Mozilla/5.0' } }), env,
  { db: { rpc: async (fn, a) => { sentToken = a.p_token; return { found: true, status: 'published' }; } }, log: () => {} });
out(typeof sentToken === 'string' && sentToken.length > 22, 'SEC-16', `/go forwards a ${sentToken?.length}-char attacker token to go_resolve (claimed fix "click token bounds" not present in the Worker)`);

// ---------------------------------------------------------------- SEC-17: Turnstile + rate limiter
const ts = async (resp, action) => verifyTurnstile(env, 'tok', '1.2.3.4', async () => new Response(JSON.stringify(resp)), action);
out(await ts({ success: true, hostname: 'evil.example' }, 'subscribe') === 'ok', 'SEC-17', 'token minted on another hostname refused');
out(await ts({ success: true, hostname: 'GRANTBASE.NG', action: 'report' }, 'subscribe') === 'ok', 'SEC-17', 'token minted for another form (action) refused');
out(await ts({ success: true, hostname: 'grantbase.ng' }, 'subscribe') === 'ok', 'SEC-17', 'token WITHOUT an action is accepted while TURNSTILE_REQUIRE_ACTION is unset (widgets have no data-action yet: GB-F-038, partial)');
const down = await verifyTurnstile(env, 'tok', '1.2.3.4', async () => { throw new Error('net'); }, 'subscribe');
out(down !== 'unavailable', 'SEC-17', `siteverify outage -> ${down} (503 to the visitor, no unhandled 500)`);
const noLimiter = await handle(new Request('https://grantbase.ng/api/subscribe', { method: 'POST', body: '{}' }), env, { db, log: () => {} });
out(noLimiter.status !== 503, 'SEC-17', `missing RATE_LIMITER binding -> ${noLimiter.status} (fail closed)`);

// ---------------------------------------------------------------- SEC-08 gate (build-time catalogue check) + SEC-30 regression
const doc = (over) => ({ doc: { programme_slug: 'real-scholarship', cycle_id: 'c-' + Math.random(), official_url: 'https://unilag.edu.ng/s', status: 'published',
  programme_name: 'Real Scholarship', summary: 'A real summary that is long enough to be valid for the catalogue checks.', org_name: 'UNILAG', ...over },
  snapshot_hash: 'a'.repeat(64) });
const inj = [['summary </script><meta refresh>', doc({ summary: 'ok </script><meta http-equiv=refresh content=0;url=https://evil.unilag.edu.ng.attacker.net/pay>' })],
  ['eligibility.rule </SCRIPT >', doc({ eligibility: { rule: { note: '</SCRIPT ><img src=x onerror=alert(1)>' } } })],
  ['org_name with <b>', doc({ org_name: 'A <b>bold</b> org' })], ['evidence quote <!--<script>', doc({ evidence: [{ quote: '<!--<script>', url: 'https://unilag.edu.ng/q' }] })]];
for (const [label, r] of inj) out(checkCatalogue([r], null).length === 0, 'SEC-08', `build-time catalogue gate rejects ${label}`);
const legitText = [doc({ summary: 'Open to students with a CGPA of 3.5 or above and aged < 25 at the closing date. Fully funded.' }),
  doc({ summary: 'The Lagos inter-varsity football league: register your team before the fixture list is drawn up for the season.' }),
  doc({ fee_note: 'N2,000 for <18s, N5,000 for adults' }), doc({ programme_name: 'Top 30 <30 Young Innovators Award' })];
for (const r of legitText) { const e = checkCatalogue([r], null); out(e.length > 0, 'SEC-30', `legitimate text fails the WHOLE build: ${e.join('; ').slice(0, 110)}`); }
