// Team G2 business-logic audit: catalogue, /go, emails, sponsor metrics and build-script repro tests. NOT wired into CI.
// Run: node --test audit/repro/logic/pipeline.repro.test.ts
// Expectations come from docs/02, 05, 07, 09, README and the founder invariants. A failing LOG-nn test = CONFIRMED finding.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { countdownLabel } from '../../../packages/catalogue/src/index.ts';
import { classifyUserAgent, decideRedirect, ipHash } from '../../../packages/platform/src/index.ts';
import { buildReport } from '../../../packages/commercial/src/index.ts';
import { buildEmail } from '../../../packages/distribution/src/emails.ts';
import { checkCatalogue, verifyDeploy, type CatalogueRow } from '../../../scripts/lib.ts';
import { handle } from '../../../apps/worker/src/index.ts';

const ROOT = new URL('../../../', import.meta.url).pathname;
const H = 'a'.repeat(64);
const row = (slug: string, status: 'published' | 'closed' = 'published'): CatalogueRow =>
  ({ snapshot_hash: H, doc: { programme_slug: slug, official_url: 'https://x.org', status } as never });

// ------------------------------------------------------------------ LOG-04 countdowns are frozen at build time
// Spec 05 global rule "Dates: ... Countdown badge beside it". A badge that says "2 days left" on the day the deadline
// passes is an invented fact. Builds run only on publish/withdraw/quarantine/expiry (deploy.yml, db/cron.sql); there is no
// daily rebuild and no client script reads data-countdown.
test('LOG-04 the countdown shown on the page must match the visitor\'s day, not the build day', () => {
  const deadline = '2027-02-12T22:59:00Z';                                   // Fri 12 Feb 23:59 WAT
  const builtAt = '2027-02-10T09:00:00Z', viewedAt = '2027-02-12T09:00:00Z';
  const baked = countdownLabel(deadline, builtAt);                           // what the static HTML contains
  const truth = countdownLabel(deadline, viewedAt);
  const clientRefresh = walk(join(ROOT, 'apps/site/src')).some((f) => /dataset\.countdown|\[data-countdown\]|getAttribute\('data-countdown'\)/.test(readFileSync(f, 'utf8')));
  assert.ok(baked === truth || clientRefresh, `OBSERVED page says "${baked}" on ${viewedAt.slice(0, 10)}; truth "${truth}"; client refresh script present: ${clientRefresh}`);
});
function walk(d: string): string[] { return readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; }); }

// ------------------------------------------------------------------ LOG-05 checkCatalogue: false failures freeze the site; false success ships an empty one
test('LOG-05a a programme with two open cycles (recurring: "biannual" is a valid value) must not stop every site build', () => {
  const errs = checkCatalogue([row('nnpc-scholarship'), row('nnpc-scholarship'), ...Array.from({ length: 30 }, (_, i) => row('p' + i))], 32);
  assert.deepEqual(errs, [], `OBSERVED build refused: ${errs.join('; ')} (publish_cycle allowed both; withdrawals/expiries stop reaching the site)`);
});
test('LOG-05b a real seasonal drop (many cycles archived 30 days after a shared deadline) must not freeze the site forever', () => {
  const errs = checkCatalogue(Array.from({ length: 19 }, (_, i) => row('p' + i)), 40);
  assert.deepEqual(errs, [], `OBSERVED ${errs.join('; ')}; prev count comes from the live site, which never updates while builds fail -> no recovery without a manual override (none exists)`);
});
test('LOG-05c spec S1: an empty catalogue must fail the build ("the old site stays")', () => {
  const errs = checkCatalogue([], null);   // e.g. wrong key / RLS returns [] AND catalogue-meta.json fetch failed (swallowed)
  assert.ok(errs.length > 0, 'OBSERVED checkCatalogue([], null) -> [] : an empty site would be deployed');
  assert.ok(checkCatalogue([], 19).length > 0, 'OBSERVED checkCatalogue([], 19) -> [] : collapse from 19 to 0 is accepted');
});

// ------------------------------------------------------------------ LOG-21 post-deploy verification is circular and can report success while wrong
test('LOG-21a a page whose body is stale but whose head echoes the DB hash must not be marked live', async () => {
  // gb-hash is copied from row.snapshot_hash by [slug].astro; nothing re-derives it from the rendered content.
  const rpc = async (fn: string, a: Record<string, unknown>) => fn === 'pending_versions'
    ? [{ version_id: 7, programme_slug: 'a', snapshot_hash: H }] : (a.p_observed_hash === H ? 'live' : 'mismatch');
  const stale = `<meta name="gb-version" content="7"><meta name="gb-hash" content="${H}"><h1>OLD DEADLINE 1 Jan</h1>`;
  const r = await verifyDeploy(rpc, async () => stale);
  assert.notEqual(r[0].outcome, 'live', 'OBSERVED "live": the check proves the build saw the row, not that the page shows it');
});
test('LOG-21b a version that never reaches the live site must make verify-deploy fail, not exit 0', async () => {
  const rpc = async (fn: string) => (fn === 'pending_versions' ? [{ version_id: 9, programme_slug: 'b', snapshot_hash: H }] : 'live');
  const r = await verifyDeploy(rpc, async () => null);
  const exitsNonZero = r.some((x) => x.outcome === 'mismatch');   // scripts/verify-deploy.ts exits 2 only on 'mismatch'
  assert.ok(exitsNonZero, `OBSERVED outcome "${r[0].outcome}" -> process exits 0 forever (withdrawn cycles' last version also stays pending forever)`);
});

// ------------------------------------------------------------------ LOG-16 click metrics
test('LOG-16a a real Android phone (CUBOT brand) is a human, not a bot', () => {
  const ua = 'Mozilla/5.0 (Linux; Android 11; CUBOT P50) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
  assert.equal(classifyUserAgent(ua), 'browser', `OBSERVED ${classifyUserAgent(ua)} (/bot/i matches "CUBOT")`);
});
test('LOG-16b sponsor report days must be Lagos days (spec: all dates WAT)', () => {
  const r = buildReport([{ token: 't', channel: 'email', is_filtered: false, at: '2026-12-01T23:30:00Z' }]);   // 00:30 WAT on 2 Dec
  assert.deepEqual(Object.keys(r.by_day), ['2026-12-02'], `OBSERVED bucket ${Object.keys(r.by_day)}`);
});
test('LOG-16c the click ledger can attribute a click to a paid placement (click.placement_id is written somewhere)', () => {
  const sql = readFileSync(join(ROOT, 'db/migrations/0003_functions.sql'), 'utf8');
  const worker = readFileSync(join(ROOT, 'apps/worker/src/index.ts'), 'utf8');
  const writes = /insert into public\.click\([^)]*placement_id/.test(sql) || /placement/.test(worker);
  assert.ok(writes, 'OBSERVED go_resolve never sets placement_id and /go takes no placement parameter: paid and organic clicks are indistinguishable');
});

// ------------------------------------------------------------------ LOG-11 reminder copy claims a time that is not true
// Spec 07: deadline_reminder dedupe rem:{member}:{cycle}:{days}; days_phrase is the planned offset, not the real time left.
const cycleCtx = (o: Record<string, unknown>) => async () => ({ programme_name: 'Example Scholarship', label: '2027 intake', page_url: 'https://grantbase.ng/p/x', go_url: 'https://grantbase.ng/go/x', ...o });
test('LOG-11 a reminder planned late (saved 5 h before the deadline) must not say "Closes in 7 days"', async () => {
  const now = new Date('2027-02-12T17:59:00Z');
  const m = await buildEmail({ id: 1, channel: 'email', priority: 'P1', recipient: 'a@b.co', template: 'deadline_reminder', payload: { cycle_id: 'c', days: 7 } },
    { origin: 'https://grantbase.ng', unsubscribeSecret: 's', now, loadCycle: cycleCtx({ deadline_at: '2027-02-12T22:59:00Z', status: 'published' }) });
  assert.doesNotMatch(m.subject, /Closes in 7 days/, `OBSERVED subject "${m.subject}" while the deadline is 5 hours away (see sql/10_reminders.sql for how two such rows are planned at once)`);
});

// ------------------------------------------------------------------ LOG-20 a correction email for a cycle withdrawn before dispatch invents "Rolling"
test('LOG-20 a cycle_corrected email must never state "Rolling (no fixed deadline)" for a dated cycle', async () => {
  // email_context() for a non-public cycle returns only name/label/status/page_url (no deadline_at)
  const m = await buildEmail({ id: 2, channel: 'email', priority: 'P1', recipient: 'a@b.co', template: 'cycle_corrected', payload: { cycle_id: 'c' } },
    { origin: 'https://grantbase.ng', unsubscribeSecret: 's', loadCycle: async () => ({ programme_name: 'Example', label: '2027 intake', status: 'withdrawn', page_url: 'https://grantbase.ng/p/x' }) });
  assert.doesNotMatch(m.text, /Rolling \(no fixed deadline\)/, 'OBSERVED "Deadline now: Rolling (no fixed deadline)" sent for a withdrawn, dated cycle');
});

// ------------------------------------------------------------------ LOG-13 "two independent reporters" is one person on two days
test('LOG-13a the reporter identity used for quarantine must be stable for one person across days', async () => {
  const a = await ipHash('102.89.1.1', 'secret', '2027-01-10'), b = await ipHash('102.89.1.1', 'secret', '2027-01-11');
  assert.equal(a, b, 'OBSERVED same IP -> two different reporter_hash values on consecutive days -> counted as 2 independent reporters (sql/30_quarantine.sql shows the quarantine)');
});

// ------------------------------------------------------------------ LOG-19 Paystack: currency ignored
test('LOG-19 a non-NGN Paystack charge must not be recorded as naira', async () => {
  const env = { PAYSTACK_SECRET: 'sk', SUPABASE_URL: 'x', SUPABASE_SERVICE_KEY: 'x', TURNSTILE_SECRET: 'x', IP_HASH_SECRET: 'x', UNSUBSCRIBE_SECRET: 'x', EMAIL_WEBHOOK_SECRET: 'x', SITE_ORIGIN: 'https://grantbase.ng', CONSENT_TEXT_VERSION: 'v' };
  const body = JSON.stringify({ event: 'charge.success', data: { reference: 'r1', amount: 50000, currency: 'USD', metadata: { campaign_id: 'c' } } });
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('sk'), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const calls: Array<Record<string, unknown>> = [];
  await handle(new Request('https://w/webhooks/paystack', { method: 'POST', body, headers: { 'x-paystack-signature': sig } }), env,
    { db: { rpc: async (_f: string, a: Record<string, unknown>) => { calls.push(a); return 'recorded'; } } as never });
  assert.ok(!('p_amount' in calls[0]) || calls[0].p_currency === 'USD', `OBSERVED record_payment(p_amount=${calls[0].p_amount}) with no currency: US$500 is stored as ₦500`);
});

// ------------------------------------------------------------------ SOUND
test('SOUND /go never redirects a withdrawn, quarantined, blocklisted, closed, unknown or unreachable listing', () => {
  const base = { dbReachable: true, found: true, allowed: true, status: 'published', riskScore: 0, publishedHoursAgo: 500 };
  for (const s of [{ ...base, blocklisted: true }, { ...base, status: 'withdrawn' }, { ...base, status: 'quarantined' }, { ...base, status: 'closed' },
    { ...base, status: 'archived' }, { ...base, status: 'in_review' }, { ...base, found: false }, { ...base, allowed: false }, { dbReachable: false }])
    assert.notEqual(decideRedirect(s).action, 'redirect', JSON.stringify(s));
  assert.equal(decideRedirect({ ...base, riskScore: 20, publishedHoursAgo: 10 }).action, 'interstitial');
});
test('SOUND countdown uses Lagos calendar days across the UTC midnight boundary', () => {
  // 23:30 UTC on 11 Feb is 00:30 WAT on 12 Feb: a deadline at 23:59 WAT on 12 Feb "closes today"
  assert.equal(countdownLabel('2027-02-12T22:59:00Z', '2027-02-11T23:30:00Z'), 'Closes today');
  assert.equal(countdownLabel('2027-02-12T22:59:00Z', '2027-02-12T22:59:00Z'), 'Closed');
});
