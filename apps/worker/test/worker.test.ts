import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, verifyPaystack, type Env, type Db } from '../src/index.ts';
import { buildIcs } from '../src/ics.ts';

const env: Env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'svc', TURNSTILE_SECRET: 'ts', IP_HASH_SECRET: 'ih', UNSUBSCRIBE_SECRET: 'us',
  PAYSTACK_SECRET: 'sk_test_123', EMAIL_WEBHOOK_SECRET: 'whk', SITE_ORIGIN: 'https://grantbase.ng', CONSENT_TEXT_VERSION: '2026-12-v1' };
const CY = '00000000-0000-0000-0000-0000000000c1';

function fakeDb(responses: Record<string, unknown | ((args: Record<string, unknown>) => unknown)>, calls: Array<[string, Record<string, unknown>]> = []): Db {
  return { async rpc(fn, args) { calls.push([fn, args]); const r = responses[fn]; if (r instanceof Error) throw r;
    return (typeof r === 'function' ? (r as (a: Record<string, unknown>) => unknown)(args) : r) as never; } };
}
const turnstileOk: typeof fetch = async () => new Response(JSON.stringify({ success: true }));
const turnstileNo: typeof fetch = async () => new Response(JSON.stringify({ success: false }));
const req = (path: string, init: RequestInit = {}) => new Request('https://grantbase.ng' + path, init);
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  req(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '102.89.1.1', ...headers } });

test('W-01 /go redirects a healthy published listing', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ go_resolve: { found: true, status: 'published', url: 'https://apply.example.org/f', blocklisted: false, allowed: true, risk_score: 0, published_hours_ago: 200 } }, calls);
  const r = await handle(req(`/go/${CY}?t=tok&s=email`, { headers: { 'User-Agent': 'Mozilla/5.0 Chrome/120 Mobile' } }), env, { db });
  assert.equal(r.status, 302); assert.equal(r.headers.get('Location'), 'https://apply.example.org/f');
  assert.equal(calls[0][1].p_ua_class, 'browser'); assert.equal(calls[0][1].p_token, 'tok');
  assert.ok(!String(calls[0][1].p_ip_hash).includes('102'));
});
test('W-02 /go fails closed when the database is unreachable (no Location header)', async () => {
  const r = await handle(req(`/go/${CY}`), env, { db: fakeDb({ go_resolve: new Error('timeout') }) });
  assert.equal(r.status, 200); assert.equal(r.headers.get('Location'), null);
  assert.match(await r.text(), /couldn't confirm/);
});
test('W-03 /go blocks withdrawn and off-allowlist targets; closed returns 410', async () => {
  const w = await handle(req(`/go/${CY}`), env, { db: fakeDb({ go_resolve: { found: true, status: 'withdrawn', blocklisted: true } }) });
  assert.equal(w.status, 410); assert.equal(w.headers.get('Location'), null);
  const off = await handle(req(`/go/${CY}`), env, { db: fakeDb({ go_resolve: { found: true, status: 'published', url: 'https://evil.net', allowed: false } }) });
  assert.equal(off.status, 410);
  const c = await handle(req(`/go/${CY}`), env, { db: fakeDb({ go_resolve: { found: true, status: 'closed', allowed: true } }) });
  assert.equal(c.status, 410); assert.match(await c.text(), /closed/);
});
test('W-04 link-preview and scanner hits are classified for filtering', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  await handle(req(`/go/${CY}`, { method: 'HEAD', headers: { 'User-Agent': 'WhatsApp/2.23' } }), env,
    { db: fakeDb({ go_resolve: { found: true, status: 'published', url: 'https://example.org', allowed: true } }, calls) });
  assert.equal(calls[0][1].p_ua_class, 'preview'); assert.equal(calls[0][1].p_is_head, true);
});
test('W-05 forms require Turnstile and validate input', async () => {
  const db = fakeDb({ submit_report: { status: 'received' } });
  assert.equal((await handle(post('/api/report', { cycle_id: CY, field: 'scam', turnstile: 'x' }), env, { db, fetcher: turnstileNo })).status, 403);
  assert.equal((await handle(post('/api/report', { cycle_id: 'nope', field: 'scam', turnstile: 'x' }), env, { db, fetcher: turnstileOk })).status, 422);
  assert.equal((await handle(post('/api/report', { cycle_id: CY, field: 'scam', turnstile: 'x' }), env, { db, fetcher: turnstileOk })).status, 202);
  assert.equal((await handle(req('/api/report', { method: 'POST', body: 'x'.repeat(9000) }), env, { db, fetcher: turnstileOk })).status, 400);
});
test('W-06 subscribe never reveals whether an address exists or is suppressed', async () => {
  for (const status of ['pending_confirmation', 'already_active', 'suppressed']) {
    const r = await handle(post('/api/subscribe', { email: 'a@b.co', consent: true, turnstile: 'x' }), env,
      { db: fakeDb({ subscribe_request: { status } }), fetcher: turnstileOk });
    assert.equal(r.status, 202); assert.deepEqual(await r.json(), { status: 'check_your_email' });
  }
  const noConsent = await handle(post('/api/subscribe', { email: 'a@b.co', consent: false, turnstile: 'x' }), env, { db: fakeDb({}), fetcher: turnstileOk });
  assert.equal(noConsent.status, 422);
});
test('W-07 unsubscribe: GET only shows a button (scanners cannot unsubscribe people), POST unsubscribes', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ unsubscribe: 'unsubscribed' }, calls);
  const g = await handle(req('/u/AAAAAAAAAAAAAAAAAAAAAA'), env, { db });
  assert.equal(g.status, 200); assert.equal(calls.length, 0);
  const p = await handle(req('/u/AAAAAAAAAAAAAAAAAAAAAA', { method: 'POST' }), env, { db });
  assert.equal(p.status, 200); assert.equal(calls[0][0], 'unsubscribe');
});
test('W-08 Paystack webhook: bad signature rejected, valid one recorded in naira', async () => {
  const body = JSON.stringify({ event: 'charge.success', data: { reference: 'ref1', amount: 1200000, metadata: { campaign_id: 'c' } } });
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.PAYSTACK_SECRET), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(await verifyPaystack(body, sig, env.PAYSTACK_SECRET), true);
  assert.equal(await verifyPaystack(body + ' ', sig, env.PAYSTACK_SECRET), false);
  const calls: Array<[string, Record<string, unknown>]> = [];
  const bad = await handle(req('/webhooks/paystack', { method: 'POST', body, headers: { 'x-paystack-signature': 'f'.repeat(128) } }), env, { db: fakeDb({}, calls) });
  assert.equal(bad.status, 401); assert.equal(calls.length, 0);
  const ok = await handle(req('/webhooks/paystack', { method: 'POST', body, headers: { 'x-paystack-signature': sig } }), env, { db: fakeDb({ record_payment: 'activated' }, calls) });
  assert.equal(ok.status, 200); assert.equal(calls[0][1].p_amount, 12000);
});
test('W-09 calendar feed is private, valid ICS', async () => {
  const r = await handle(req('/cal/AAAAAAAAAAAAAAAAAAAAAA.ics'), env, { db: fakeDb({ calendar_feed: [
    { title: 'Example, Scholarship', label: '2027 intake', deadline_at: '2027-02-12T22:59:00Z', deadline_tz: 'Africa/Lagos', url: 'https://grantbase.ng/p/example' }] }) });
  assert.equal(r.headers.get('Cache-Control'), 'private, no-store');
  const body = await r.text();
  assert.match(body, /BEGIN:VCALENDAR\r\n/); assert.match(body, /DTSTART:20270212T225900Z/); assert.match(body, /Example\\, Scholarship/);
  assert.ok(body.split('\r\n').every((l) => l.length <= 75));
});
test('W-10 security headers and 404', async () => {
  const r = await handle(req('/nope'), env, { db: fakeDb({}) });
  assert.equal(r.status, 404); assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.match(r.headers.get('Content-Security-Policy') ?? '', /default-src 'none'/);
});
test('W-11 ICS skips rolling items without deadlines', () => {
  const s = buildIcs([{ title: 'Rolling', label: 'single', deadline_at: null, deadline_tz: 'Africa/Lagos', url: 'https://grantbase.ng/p/r' }], 'https://grantbase.ng');
  assert.ok(!s.includes('BEGIN:VEVENT'));
});
test('W-12 email webhook: wrong key rejected; hard bounces and complaints suppress, soft bounces do not', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ record_bounce: null }, calls);
  const bad = await handle(req('/webhooks/email?key=nope', { method: 'POST', body: '{}' }), env, { db });
  assert.equal(bad.status, 401);
  const r = await handle(req('/webhooks/email?key=whk', { method: 'POST', body: JSON.stringify({ events: [
    { event: 'hard_bounce', email: 'a@b.co' }, { event: 'soft_bounce', email: 'c@d.co' }, { event: 'spam', email: 'e@f.co' }] }) }), env, { db });
  assert.deepEqual(await r.json(), { suppressed: 2 }); assert.deepEqual(calls.map((c) => c[1].p_email), ['a@b.co', 'e@f.co']);
});
