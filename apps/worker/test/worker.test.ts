import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, verifyPaystack, verifyTurnstile, redactRoute, type Env, type Db } from '../src/index.ts';
import { buildIcs } from '../src/ics.ts';
import { createHmac } from 'node:crypto';
import { placementSig } from '../../../packages/platform/src/index.ts';

const env: Env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'svc', TURNSTILE_SECRET: 'ts', IP_HASH_SECRET: 'ih', UNSUBSCRIBE_SECRET: 'us',
  PAYSTACK_SECRET: 'sk_test_123', EMAIL_WEBHOOK_SECRET: 'whk', SITE_ORIGIN: 'https://grantbase.ng', CONSENT_TEXT_VERSION: '2026-12-v1',
  RATE_LIMITER: { limit: async () => ({ success: true }) } };
const CAMP = '00000000-0000-0000-0000-0000000000ca';
const CY = '00000000-0000-0000-0000-0000000000c1';

function fakeDb(responses: Record<string, unknown | ((args: Record<string, unknown>) => unknown)>, calls: Array<[string, Record<string, unknown>]> = []): Db {
  return { async rpc(fn, args) { calls.push([fn, args]); const r = responses[fn]; if (r instanceof Error) throw r;
    return (typeof r === 'function' ? (r as (a: Record<string, unknown>) => unknown)(args) : r) as never; } };
}
const turnstileOk: typeof fetch = async () => new Response(JSON.stringify({ success: true, hostname: 'grantbase.ng', action: '' }));
const turnstileNo: typeof fetch = async () => new Response(JSON.stringify({ success: false }));
const req = (path: string, init: RequestInit = {}) => new Request('https://grantbase.ng' + path, init);
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  req(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '102.89.1.1', ...headers } });

test('W-01 /go redirects a healthy published listing', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ go_resolve: { found: true, status: 'published', url: 'https://apply.example.org/f', official_domain: 'example.org', allowed_domains: ['apply.example.org'], blocklisted: false, allowed: true, risk_score: 0, published_hours_ago: 200 } }, calls);
  const before = new Date().toISOString().slice(0, 10);
  const r = await handle(req(`/go/${CY}?t=tok&s=email`, { headers: { 'User-Agent': 'Mozilla/5.0 Chrome/120 Mobile', 'CF-Connecting-IP': '102.89.1.1' } }), env, { db });
  const days = new Set([before, new Date().toISOString().slice(0, 10)]);
  assert.equal(r.status, 302); assert.equal(r.headers.get('Location'), 'https://apply.example.org/f');
  assert.equal(calls[0][1].p_ua_class, 'browser'); assert.equal(calls[0][1].p_token, 'tok');
  for (const [key, value] of [['p_ip_hash', '102.89.1.1'], ['p_net', 'v4/24:102.89.1']]) {
    const expected = [...days].map(day => createHmac('sha256', env.IP_HASH_SECRET + ':' + day)
      .update(value).digest().subarray(0, 12).toString('base64url'));
    assert.ok(expected.includes(String(calls[0][1][key])), key);
  }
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
    { db: fakeDb({ go_resolve: { found: true, status: 'published', url: 'https://example.org', official_domain: 'example.org', allowed: true } }, calls) });
  assert.equal(calls[0][1].p_ua_class, 'preview'); assert.equal(calls[0][1].p_is_head, true);
});
test('W-05 forms require Turnstile and validate input', async () => {
  const db = fakeDb({ submit_report: { status: 'received' } });
  assert.equal((await handle(post('/api/report', { cycle_id: CY, field: 'scam', turnstile: 'x' }), env, { db, fetcher: turnstileNo })).status, 403);
  assert.equal((await handle(post('/api/report', { cycle_id: 'nope', field: 'scam', turnstile: 'x' }), env, { db, fetcher: turnstileOk })).status, 422);
  assert.equal((await handle(post('/api/report', { cycle_id: CY, field: 'scam', turnstile: 'x' }), env, { db, fetcher: turnstileOk })).status, 202);
  assert.equal((await handle(req('/api/report', { method: 'POST', body: 'x'.repeat(9000) }), env, { db, fetcher: turnstileOk })).status, 400);
});
test('W-05a IPv6 reports share a rate limit and reporter hash within a /64', async () => {
  const cases = [
    ['2001:db8:9:10::1', 202], ['2001:0db8:0009:0010:abcd::2', 202],
    ['2001:db8:9:11::1', 202], ['2001:db8:9:10::3', 429],
  ] as const;
  const calls: Array<[string, Record<string, unknown>]> = [];
  const counts = new Map<string, number>();
  const seen = new Set<unknown>();
  const remoteIps: FormDataEntryValue[] = [];
  const db = fakeDb({ submit_report: ({ p_reporter_hash }: Record<string, unknown>) => {
    if (seen.has(p_reporter_hash)) return { status: 'duplicate' };
    seen.add(p_reporter_hash);
    return { status: 'received' };
  } }, calls);
  const fetcher: typeof fetch = async (_url, init) => {
    const ip = (init?.body as FormData).get('remoteip');
    assert.ok(ip);
    remoteIps.push(ip);
    return Response.json({ success: true, hostname: 'grantbase.ng', action: 'report' });
  };
  const rateLimiter: Env['RATE_LIMITER'] = { limit: async ({ key }) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return { success: count <= 2 };
  } };
  const report = { cycle_id: CY, field: 'scam', turnstile: 'x' };

  for (const [ip, status] of cases) {
    const r = await handle(post('/api/report', report, { 'CF-Connecting-IP': ip }),
      { ...env, TURNSTILE_REQUIRE_ACTION: '1', RATE_LIMITER: rateLimiter }, { db, fetcher, log: () => {} });
    assert.equal(r.status, status);
    if (status === 202) assert.deepEqual(await r.json(), { status: 'received' });
  }
  assert.deepEqual(remoteIps, cases.slice(0, 3).map(([ip]) => ip));
  assert.deepEqual([...counts.values()], [3, 1]);
  assert.equal(calls.length, 3);
  const hashes = calls.map(([, args]) => args.p_reporter_hash);
  assert.equal(hashes[0], hashes[1]);
  assert.notEqual(hashes[1], hashes[2]);
  assert.ok(hashes.every((hash) => typeof hash === 'string' && /^[A-Za-z0-9_-]{16}$/.test(hash)));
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
test('production only accepts weekly digest signups', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ subscribe_request: { status: 'pending_confirmation' } }, calls);
  const signup = { email: 'a@b.co', consent: true, turnstile: 'x' };
  for (const cadence of [undefined, 'weekly']) {
    assert.equal((await handle(post('/api/subscribe', { ...signup, cadence }), env, { db, fetcher: turnstileOk })).status, 202);
  }
  assert.equal((await handle(post('/api/subscribe', { ...signup, cadence: 'daily' }), env, { db, fetcher: turnstileOk })).status, 422);
  assert.deepEqual(calls.map(([fn, args]) => [fn, args.p_text_version]), [
    ['subscribe_request', env.CONSENT_TEXT_VERSION], ['subscribe_request', env.CONSENT_TEXT_VERSION],
  ]);
});
test('W-06a a subscription request requires a valid weekly consent version before verifying the form', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  let fetches = 0;
  const fetcher: typeof fetch = async () => { fetches++; return Response.json({ success: false }); };
  for (const version of [' ', 'digest-daily-v1']) {
    const r = await handle(post('/api/subscribe', { email: 'a@b.co', consent: true, turnstile: 'x' }),
      { ...env, CONSENT_TEXT_VERSION: version }, { db: fakeDb({}, calls), fetcher });
    assert.equal(r.status, 503);
  }
  assert.equal(fetches, 0, 'Turnstile must not be called');
  assert.deepEqual(calls, []);
});
test('W-06b IPv6 subscriber requests share a /64 quota and preserve the delivery address', async () => {
  const addresses = ['2001:db8:9:10::1', '2001:0db8:0009:0010:abcd::2', '2001:db8:9:11::1'];
  const keys: string[] = [];
  const turnstileAddresses: FormDataEntryValue[] = [];
  const logs: Array<Record<string, unknown>> = [];
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ subscribe_request: { status: 'pending_confirmation' } }, calls);
  const fetcher: typeof fetch = async (url, init) => {
    const address = (init?.body as FormData).get('remoteip');
    assert.ok(address);
    turnstileAddresses.push(address);
    return turnstileOk(url, init);
  };
  const rateLimiter: Env['RATE_LIMITER'] = { limit: async ({ key }) => {
    keys.push(key);
    return { success: true };
  } };
  const email = 'Mailbox.Test+Digest@googlemail.com';

  for (const ip of addresses) {
    const r = await handle(post('/api/subscribe', { email, consent: true, turnstile: 'x' }, { 'CF-Connecting-IP': ip }),
      { ...env, RATE_LIMITER: rateLimiter }, { db, fetcher, log: (line) => { logs.push(line); } });
    assert.equal(r.status, 202);
    assert.deepEqual(await r.json(), { status: 'check_your_email' });
  }
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[1], keys[2]);
  assert.deepEqual(turnstileAddresses, addresses);
  assert.ok(calls.every(([fn, args]) => fn === 'subscribe_request' && args.p_email === email));
  const hashes = calls.map(([, args]) => args.p_ip_hash);
  assert.equal(hashes[0], hashes[1]);
  assert.notEqual(hashes[1], hashes[2]);
  assert.ok(hashes.every((hash) => typeof hash === 'string' && /^[A-Za-z0-9_-]{16}$/.test(hash)));
  const logged = JSON.stringify(logs);
  for (const privateValue of [email, ...addresses, ...keys]) assert.ok(!logged.includes(privateValue));
});
test('W-07 unsubscribe only writes on POST and supports both the confirmation button and one-click clients', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ unsubscribe: 'unsubscribed' }, calls);
  const token = 'AAAAAAAAAAAAAAAAAAAAAA';
  const path = `/u/${token}`;
  const g = await handle(req(path), env, { db });
  assert.equal(g.status, 200);
  assert.equal(g.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(g.headers.get('Cache-Control'), 'no-store');
  assert.match(await g.text(), /<form method="post"/);
  assert.deepEqual(calls, []);

  const manual = await handle(req(path, { method: 'POST' }), env, { db });
  assert.equal(manual.status, 200);
  assert.equal(manual.headers.get('Referrer-Policy'), 'no-referrer');
  const receipt = await manual.text();
  assert.match(receipt, /Unsubscribe request received/);
  assert.ok(!receipt.includes(token));
  for (const result of ['unsubscribed', 'invalid']) {
    const r = await handle(req(path, { method: 'POST', body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }) }),
      env, { db: fakeDb({ unsubscribe: result }, calls) });
    assert.equal(r.status, 200);
    assert.equal(await r.text(), receipt);
  }
  assert.deepEqual(calls, Array.from({ length: 3 }, () => ['unsubscribe', { p_token: token }]));

  for (const result of [null, new Error('database unavailable')]) {
    const r = await handle(req(path, { method: 'POST' }), env, { db: fakeDb({ unsubscribe: result }) });
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('Referrer-Policy'), 'no-referrer');
  }
});
test('W-07a digest confirmation GET is read-only and only a validated form POST consumes the token', async () => {
  const token = 'AAAAAAAAAAAAAAAAAAAAAA';
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ subscribe_confirm: () => calls.length === 1 ? 'active' : 'invalid_or_used' }, calls);
  const g = await handle(req(`/confirm?token=${token}`), env, { db });
  assert.equal(g.status, 200);
  assert.equal(g.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(g.headers.get('Cache-Control'), 'no-store');
  const form = await g.text();
  assert.match(form, /<form method="post" action="\/confirm">/);
  assert.match(form, new RegExp(`name="token" value="${token}"`));

  for (const bad of [
    req(`/confirm?token=${token}&token=${token}`), req(`/confirm?token=${token}`, { method: 'POST' }),
    post('/confirm', { token }), req('/confirm', { method: 'POST', body: new URLSearchParams({ token: 'x'.repeat(257) }) }),
  ]) assert.equal((await handle(bad, env, { db })).status, 400);
  assert.deepEqual(calls, []);

  const submit = (db: Db) => handle(req('/confirm', { method: 'POST', body: new URLSearchParams({ token }) }), env, { db });
  const confirmed = await submit(db);
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.headers.get('Referrer-Policy'), 'no-referrer');
  const receipt = await confirmed.text();
  assert.match(receipt, /You are subscribed/);
  assert.ok(!receipt.includes(token));
  assert.equal((await submit(db)).status, 410);
  assert.deepEqual(calls, Array.from({ length: 2 }, () => ['subscribe_confirm', { p_token: token }]));
  for (const result of [null, new Error('database unavailable')]) {
    assert.equal((await submit(fakeDb({ subscribe_confirm: result }))).status, 503);
  }
});
test('W-08 Paystack webhook: bad signature rejected, valid one recorded in naira', async () => {
  const body = JSON.stringify({ event: 'charge.success', data: { reference: 'ref1', amount: 1200000, currency: 'NGN', metadata: { campaign_id: CAMP } } });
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
  const bad = await handle(post('/webhooks/email', {}, { 'X-Webhook-Key': 'nope' }), env, { db });
  assert.equal(bad.status, 401);
  const r = await handle(post('/webhooks/email', { events: [
    { event: 'hard_bounce', email: 'a@b.co' }, { event: 'soft_bounce', email: 'c@d.co' }, { event: 'spam', email: 'e@f.co' }] },
    { 'X-Webhook-Key': 'whk' }), env, { db });
  assert.deepEqual(await r.json(), { suppressed: 2 }); assert.deepEqual(calls.map((c) => c[1].p_email), ['a@b.co', 'e@f.co']);
});
test('W-12a email webhook records single Brevo unsubscribes without exposing database outcomes', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const event = { event: 'unsubscribed', email: '  Person+Digest@Example.org  ', ts_event: 1_700_000_000,
    ts: 1_600_000_000, ts_epoch: 1_500_000_000_000 };
  for (const recorded of [true, false]) {
    const db = fakeDb({ record_email_unsubscribe: recorded }, calls);
    const r = await handle(post('/webhooks/email', event, { 'X-Webhook-Key': 'whk' }), env, { db });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { suppressed: 0, unsubscribed: 1 });
  }
  const expected = ['record_email_unsubscribe', { p_email: 'person+digest@example.org', p_event_at: '2023-11-14T22:13:20.000Z' }];
  assert.deepEqual(calls, [expected, expected]);
});
test('W-12b email webhook handles mixed Brevo batches and suppression aliases', async () => {
  const legacy = ['hard_bounce', 'invalid_email', 'spam', 'blocked', 'complaint'];
  const events = [null, 5, 'hard_bounce', { event: ['hard_bounce'], email: 'x@y.co' },
    { event: 'hard_bounce', email: ['x@y.co'] }, { event: 'soft_bounce', email: 'x@y.co' },
    ...legacy.map((event) => ({ event, email: 'Suppressed@example.org' })),
    { event: 'hardBounce', email: 'Suppressed@example.org' }, { event: 'invalidEmail', email: 'Suppressed@example.org' },
    { event: 'unsubscribed', email: 'example@grantbase.ng', ts: '1700000001', ts_epoch: 1_500_000_000_000 }];

  for (const body of [events, { events }]) {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const db = fakeDb({ record_bounce: null, record_email_unsubscribe: true }, calls);
    const r = await handle(post('/webhooks/email', body, { Authorization: 'Bearer whk' }), env, { db });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { suppressed: 7, unsubscribed: 1 });
    assert.deepEqual(calls, [
      ...[...legacy, 'hard_bounce', 'invalid_email'].map((reason) => ['record_bounce', { p_email: 'Suppressed@example.org', p_reason: reason }]),
      ['record_email_unsubscribe', { p_email: 'example@grantbase.ng', p_event_at: '2023-11-14T22:13:21.000Z' }],
    ]);
  }
});
test('W-12d a successful empty PostgREST bounce response does not drop a later unsubscribe', async () => {
  const requests: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const path = new URL(String(input)).pathname;
    requests.push(path);
    return path.endsWith('/record_bounce') ? new Response(null, { status: 204 }) : Response.json(true);
  };
  const r = await handle(post('/webhooks/email', [
    { event: 'hard_bounce', email: 'bounce@example.invalid' },
    { event: 'unsubscribed', email: 'leave@example.invalid', ts_event: 1_700_000_000 },
  ], { Authorization: 'Bearer whk' }), env, { fetcher });
  assert.equal(r.status, 200);
  assert.deepEqual(requests, ['/rest/v1/rpc/record_bounce', '/rest/v1/rpc/record_email_unsubscribe']);
  assert.deepEqual(await r.json(), { suppressed: 1, unsubscribed: 1 });
});
test('W-12c email webhook rejects malformed unsubscribes before writing the batch', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ record_email_unsubscribe: true, record_bounce: null }, calls);
  const validEvent = { event: 'unsubscribed', email: 'example@grantbase.ng', ts_event: 1_700_000_000 };
  const badEvents = [
    { ...validEvent, email: null }, { ...validEvent, email: ['x@y.co'] }, { ...validEvent, email: 'invalid' },
    { ...validEvent, ts_event: undefined, ts_epoch: 1_700_000_000_000 },
    { ...validEvent, ts_event: null, ts: 1_700_000_000 }, { ...validEvent, ts_event: '', ts: 1_700_000_000 },
    ...[true, 0, -1, 1.5, '1e9', '1700000000 ', 1_700_000_000_000, Math.floor(Date.now() / 1_000) + 360]
      .map((ts_event) => ({ ...validEvent, ts_event })),
  ];

  for (const event of badEvents) {
    const r = await handle(post('/webhooks/email', [validEvent, event], { Authorization: 'Bearer whk' }), env, { db, log: () => {} });
    assert.equal(r.status, 400, JSON.stringify(event));
  }
  assert.deepEqual(calls, []);
});

// ---------------------------------------------------------------------------------------------- GB-F-011 Worker re-check
const goReq = (u = '') => req(`/go/${CY}${u}`, { headers: { 'User-Agent': 'Mozilla/5.0 Chrome/120 Mobile' } });
const goRow = (over: Record<string, unknown>) => ({ found: true, status: 'published', url: 'https://apply.example.org/f', official_domain: 'example.org', allowed_domains: ['apply.example.org'], blocklisted: false, allowed: true, risk_score: 0, published_hours_ago: 500, ...over });
test('W-13 /go refuses SEC-02 URLs even when the database says allowed=true: no 302, no link rendered', async () => {
  for (const url of ['https://evil.example\\.example.org/pay-fee', 'https://example.org:x@evil.example/pay-fee', 'https://example.org@evil.example/', 'http://apply.example.org/f',
                     'javascript:alert(1)', 'https://apply.example.org:8443/f', 'https://example.org./f', 'https://evil.example.org.evil.net/']) {
    const r = await handle(goReq(), env, { db: fakeDb({ go_resolve: goRow({ url }) }) });
    assert.equal(r.status, 410, url); assert.equal(r.headers.get('Location'), null, url);
    assert.ok(!(await r.text()).includes('evil'), `${url} must not be echoed back as a link`);
  }
});
test('W-14 /go fails closed when the database does not return the approved host, and the interstitial never links an unsafe URL', async () => {
  const none = await handle(goReq(), env, { db: fakeDb({ go_resolve: goRow({ official_domain: undefined, allowed_domains: undefined }) }) });
  assert.equal(none.status, 410); assert.equal(none.headers.get('Location'), null);
  const risky = await handle(goReq(), env, { db: fakeDb({ go_resolve: goRow({ risk_score: 30, published_hours_ago: 2, url: 'https://example.org:x@evil.example/' }) }) });
  assert.equal(risky.status, 410); assert.ok(!(await risky.text()).includes('evil.example'));
  const okRisk = await handle(goReq(), env, { db: fakeDb({ go_resolve: goRow({ risk_score: 30, published_hours_ago: 2 }) }) });
  assert.equal(okRisk.status, 200); assert.match(await okRisk.text(), /https:\/\/apply\.example\.org\/f/);
});
test('W-15 /go redirects a canonical target (uppercase host normalised; explicitly allowed partner host)', async () => {
  const up = await handle(goReq(), env, { db: fakeDb({ go_resolve: goRow({ url: 'https://APPLY.Example.ORG/Form' }) }) });
  assert.equal(up.status, 302); assert.equal(up.headers.get('Location'), 'https://apply.example.org/Form');
  const partner = await handle(goReq(), env, { db: fakeDb({ go_resolve: goRow({ url: 'https://forms.partner.com/x', allowed_domains: ['forms.partner.com'] }) }) });
  assert.equal(partner.status, 302);
});

// ---------------------------------------------------------------------------------------------- GB-F-021 platform part
test('W-16 /go: prefetch is filtered; a placement id is sent only when its signature verifies (SEC-48)', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ go_resolve: goRow({}) }, calls);
  const penv: Env = { ...env, PAID_PLACEMENTS_ENABLED: 'true', PLACEMENT_SECRET: 'p-secret' };
  const ua = 'Mozilla/5.0 (Linux; Android 11; CUBOT P50) Chrome/120 Mobile Safari/537.36';
  await handle(req(`/go/${CY}`, { headers: { 'User-Agent': ua, 'Sec-Purpose': 'prefetch' } }), penv, { db });
  assert.equal(calls[0][1].p_ua_class, 'preview'); assert.equal(calls[0][1].p_placement, null);
  const sig = await placementSig('p-secret', CY, 17);
  await handle(req(`/go/${CY}?p=17.${sig}`, { headers: { 'User-Agent': ua } }), penv, { db });
  assert.equal(calls[1][1].p_ua_class, 'browser'); assert.equal(calls[1][1].p_placement, 17);
  await handle(req(`/go/${CY}?p=17`, { headers: { 'User-Agent': ua } }), penv, { db });           // unsigned
  await handle(req(`/go/${CY}?p=17.${'A'.repeat(16)}`, { headers: { 'User-Agent': ua } }), penv, { db });   // forged
  await handle(req(`/go/${CY}?p=17.${sig}`, { headers: { 'User-Agent': ua } }), { ...env, PAID_PLACEMENTS_ENABLED: 'true' }, { db });     // no PLACEMENT_SECRET configured
  await handle(req(`/go/${CY}?p=abc`), penv, { db });
  await handle(req(`/go/${CY}?p=17.${sig}`), { ...penv, PAID_PLACEMENTS_ENABLED: undefined }, { db });
  await handle(req(`/go/${CY}?p=17.${sig}`), { ...penv, PAID_PLACEMENTS_ENABLED: 'false' }, { db });
  for (const i of [2, 3, 4, 5, 6, 7]) assert.equal(calls[i][1].p_placement, null, `call ${i}`);
});
test('W-16c /go: the network key is sent; IPv6 addresses of one /64 share an ip_hash (SEC-47)', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ go_resolve: goRow({}) }, calls);
  const at = (ip: string) => handle(req(`/go/${CY}`, { headers: { 'CF-Connecting-IP': ip, 'User-Agent': 'Mozilla/5.0 Chrome/120 Mobile' } }), env, { db });
  await at('2001:db8:1:2::1'); await at('2001:db8:1:2:dead:beef:0:7'); await at('2001:db8:1:3::1'); await at('102.89.1.9');
  assert.equal(calls[0][1].p_ip_hash, calls[1][1].p_ip_hash); assert.notEqual(calls[0][1].p_ip_hash, calls[2][1].p_ip_hash);
  assert.equal(calls[0][1].p_net, calls[2][1].p_net); assert.notEqual(calls[0][1].p_net, calls[3][1].p_net);
});
test('W-16d /go: a per-IP limit skips LOGGING only; the visitor is still redirected, and a broken limiter changes nothing (SEC-47)', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ go_resolve: goRow({}) }, calls);
  const limited: Env = { ...env, GO_RATE_LIMITER: { limit: async () => ({ success: false }) } };
  const r = await handle(goReq(), limited, { db });
  assert.equal(r.status, 302); assert.equal(calls[0][1].p_ua_class, 'limited');
  const keys: string[] = [];
  const ok: Env = { ...env, GO_RATE_LIMITER: { limit: async (o) => { keys.push(o.key); return { success: true }; } } };
  assert.equal((await handle(goReq(), ok, { db })).status, 302); assert.equal(calls[1][1].p_ua_class, 'browser'); assert.match(keys[0], /^go:/);
  const broken: Env = { ...env, GO_RATE_LIMITER: { limit: async () => { throw new Error('binding'); } } };
  assert.equal((await handle(goReq(), broken, { db })).status, 302); assert.equal(calls[2][1].p_ua_class, 'browser');
  const head = await handle(req(`/go/${CY}`, { method: 'HEAD', headers: { 'User-Agent': 'Mozilla/5.0 Chrome/120' } }), limited, { db });
  assert.equal(head.status, 302);
});
test('W-16b /go: an oversized or malformed click token is not passed on (SEC-16)', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ go_resolve: goRow({}) }, calls);
  await handle(req(`/go/${CY}?t=${'A'.repeat(5000)}`), env, { db });
  await handle(req(`/go/${CY}?t=${encodeURIComponent('<script>')}`), env, { db });
  await handle(req(`/go/${CY}?t=Ab_9-xYz`), env, { db });
  assert.equal(calls[0][1].p_token, null); assert.equal(calls[1][1].p_token, null); assert.equal(calls[2][1].p_token, 'Ab_9-xYz');
});

// ---------------------------------------------------------------------------------------------- GB-F-028
test('W-17 logs never contain tokens, keys, IPs or emails (SEC-13)', async () => {
  const lines: string[] = [];
  const log = (l: Record<string, unknown>) => { lines.push(JSON.stringify(l)); };
  const T = 'AAAAAAAAAAAAAAAAAAAAAA', K = 'whk';
  const db = fakeDb({ calendar_feed: [], subscribe_confirm: 'active', unsubscribe: 'unsubscribed', record_bounce: null });
  await handle(req(`/cal/${T}.ics`), env, { db, log });
  await handle(req(`/u/${T}`, { method: 'POST' }), env, { db, log });
  await handle(req(`/confirm?token=${T}`), env, { db, log });
  await handle(req('/confirm', { method: 'POST', body: new URLSearchParams({ token: T }) }), env, { db, log });
  await handle(req(`/webhooks/email?key=${K}`, { method: 'POST', body: JSON.stringify({ event: 'hard_bounce', email: 'secret.person@b.co' }) }), env, { db, log });
  await handle(post('/api/subscribe', { email: 'secret.person@b.co', consent: true, turnstile: 'x' }), env, { db: fakeDb({ subscribe_request: {status:'pending_confirmation'} }), fetcher: turnstileOk, log });
  assert.equal(lines.length, 6);
  const all = lines.join('\n');
  for (const secret of [T, K, 'key=', 'token=', 'secret.person', '102.89.1.1']) assert.ok(!all.includes(secret), `log leaked ${secret}`);
  assert.match(all, /\/cal\/\[token\]\.ics/); assert.match(all, /\/u\/\[token\]/);
  assert.equal(redactRoute('/x/' + 'Z'.repeat(30)), '/x/[redacted]');
});
test('W-18 email webhook accepts authentication headers and rejects query keys, including with valid headers', async () => {
  const db = fakeDb({ record_bounce: null });
  const evt = JSON.stringify({ event: 'hard_bounce', email: 'a@b.co' });
  const authHeaders: HeadersInit[] = [{ 'X-Webhook-Key': 'whk' }, { Authorization: 'Bearer whk' }, { Authorization: 'bearer whk' }];
  for (const headers of authHeaders) {
    const r = await handle(req('/webhooks/email', { method: 'POST', body: evt, headers }), env, { db });
    assert.equal(r.status, 200);
  }
  for (const [path, headers] of [['/webhooks/email', {}], ['/webhooks/email?key=whk', {}], ['/webhooks/email?key=whk', { Authorization: 'Bearer whk' }],
    ['/webhooks/email', { 'X-Webhook-Key': 'nope' }]] as const) {
    assert.equal((await handle(req(path, { method: 'POST', body: evt, headers }), env, { db })).status, 401, path);
  }
  const headers = { Authorization: 'Bearer whk' };
  const noSecret = await handle(req('/webhooks/email', { method: 'POST', body: evt, headers }), { ...env, EMAIL_WEBHOOK_SECRET: '' }, { db });
  assert.equal(noSecret.status, 401);
  const dbDown = await handle(req('/webhooks/email', { method: 'POST', body: evt, headers }), env, { db: fakeDb({ record_bounce: new Error('down') }) });
  assert.equal(dbDown.status, 503);
});
test('W-18a Brevo unsubscribe requires a configured secret and returns 503 on a database error without logging details', async () => {
  const lines: Array<Record<string, unknown>> = [];
  const calls: Array<[string, Record<string, unknown>]> = [];
  const event = { event: 'unsubscribed', email: 'private@example.org', ts_event: 1_700_000_000 };
  const db = fakeDb({ record_email_unsubscribe: new Error(`failure for ${event.email}`) }, calls);
  const log = (line: Record<string, unknown>) => { lines.push(line); };
  const { EMAIL_WEBHOOK_SECRET: _, ...unset } = env;

  for (const [taskEnv, key] of [[unset, 'whk'], [{ ...env, EMAIL_WEBHOOK_SECRET: ' ' }, ' '], [env, 'wrong']] as const) {
    const r = await handle(post('/webhooks/email', event, { 'X-Webhook-Key': key }), taskEnv as Env, { db, log });
    assert.equal(r.status, 401);
  }
  assert.deepEqual(calls, []);

  const r = await handle(post('/webhooks/email', event, { Authorization: 'Bearer whk' }), env, { db, log });
  assert.equal(r.status, 503);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(await r.text(), /private@example\.org|failure for/);
  assert.deepEqual(lines.at(-1), { event: 'request', method: 'POST', route: '/webhooks/email', status: 503 });
});
async function signed(body: string): Promise<Record<string, string>> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.PAYSTACK_SECRET), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { 'x-paystack-signature': sig };
}
test('W-19 Paystack webhook: currency, reference and campaign id are validated; errors get proper status codes', async () => {
  const send = async (data: Record<string, unknown>, db: Db) => { const body = JSON.stringify({ event: 'charge.success', data }); return handle(req('/webhooks/paystack', { method: 'POST', body, headers: await signed(body) }), env, { db }); };
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db = fakeDb({ record_payment: 'recorded' }, calls);
  const good = { reference: 'GB_ref-1.2', amount: 500000, currency: 'NGN', metadata: { campaign_id: CAMP } };
  assert.equal((await send(good, db)).status, 200); assert.equal(calls.length, 1); assert.equal(calls[0][1].p_campaign, CAMP); assert.equal(calls[0][1].p_amount, 5000);
  const usd = await send({ ...good, currency: 'USD' }, db); assert.equal(usd.status, 200); assert.deepEqual(await usd.json(), { ignored: 'currency' });
  assert.equal((await send({ ...good, currency: undefined }, db)).status, 200);
  assert.equal(calls.length, 1, 'non-NGN or missing currency must not reach record_payment');
  const badCamp = await send({ ...good, metadata: { campaign_id: "x'; drop table payment;--" } }, db);
  assert.equal(badCamp.status, 200); assert.equal(calls[1][1].p_campaign, null);
  for (const d of [{ ...good, reference: 'bad ref!' }, { ...good, reference: undefined }, { ...good, amount: 'lots' }, { ...good, amount: -5 }, { ...good, amount: 0 }]) assert.equal((await send(d, db)).status, 200);
  assert.equal(calls.length, 2, 'malformed signed events are acknowledged but never recorded');
  const down = await send(good, fakeDb({ record_payment: new Error('db down') })); assert.equal(down.status, 503);   // Paystack retries; not an unhandled 500
  const bad = await handle(req('/webhooks/paystack', { method: 'POST', body: '{}', headers: { 'x-paystack-signature': 'f'.repeat(128) } }), env, { db });
  assert.equal(bad.status, 401);
  const notJson = 'not json'; assert.equal((await handle(req('/webhooks/paystack', { method: 'POST', body: notJson, headers: await signed(notJson) }), env, { db })).status, 400);
});
test('W-20 Turnstile: hostname and action are checked; an outage is 503 not 500', async () => {
  const resp = (o: Record<string, unknown>): typeof fetch => async () => new Response(JSON.stringify({ success: true, ...o }));
  assert.equal(await verifyTurnstile(env, 't', '1.1.1.1', resp({ hostname: 'grantbase.ng', action: 'report' }), 'report'), 'ok');
  assert.equal(await verifyTurnstile(env, 't', '1.1.1.1', resp({ hostname: 'GrantBase.ng' }), 'report'), 'ok');                       // no action on the widget yet: tolerated
  assert.equal(await verifyTurnstile(env, 't', '1.1.1.1', resp({ hostname: 'evil.example', action: 'report' }), 'report'), 'failed');
  assert.equal(await verifyTurnstile(env, 't', '1.1.1.1', resp({ action: 'report' }), 'report'), 'failed');                           // hostname missing
  assert.equal(await verifyTurnstile(env, 't', '1.1.1.1', resp({ hostname: 'grantbase.ng', action: 'subscribe' }), 'report'), 'failed');
  assert.equal(await verifyTurnstile({ ...env, TURNSTILE_REQUIRE_ACTION: '1' }, 't', '1.1.1.1', resp({ hostname: 'grantbase.ng' }), 'report'), 'failed');
  assert.equal(await verifyTurnstile({ ...env, TURNSTILE_HOSTNAMES: 'staging.grantbase.ng' }, 't', '1.1.1.1', resp({ hostname: 'staging.grantbase.ng' }), 'report'), 'ok');
  assert.equal(await verifyTurnstile(env, 't', '1.1.1.1', async () => { throw new Error('net'); }, 'report'), 'unavailable');
  assert.equal(await verifyTurnstile(env, 't', '1.1.1.1', async () => new Response('x', { status: 502 }), 'report'), 'unavailable');
  assert.equal(await verifyTurnstile(env, '', '1.1.1.1', resp({}), 'report'), 'failed');
  // through the route: a cross-site token and a form mismatch give 403, an outage gives 503
  const db = fakeDb({ submit_report: { status: 'received' } });
  const body = { cycle_id: CY, field: 'scam', turnstile: 'x' };
  assert.equal((await handle(post('/api/report', body), env, { db, fetcher: resp({ hostname: 'evil.example', action: 'report' }) })).status, 403);
  assert.equal((await handle(post('/api/report', body), env, { db, fetcher: resp({ hostname: 'grantbase.ng', action: 'subscribe' }) })).status, 403);
  assert.equal((await handle(post('/api/report', body), env, { db, fetcher: async () => { throw new Error('net'); } })).status, 503);
  assert.equal((await handle(post('/api/report', body), env, { db, fetcher: resp({ hostname: 'grantbase.ng', action: 'report' }) })).status, 202);
});
test('W-21 rate limiter: missing binding or a failing limiter fails closed for public forms; an explicit dev flag opts out', async () => {
  const db = fakeDb({ submit_report: { status: 'received' } });
  const body = { cycle_id: CY, field: 'scam', turnstile: 'x' };
  const noLimiter: Env = { ...env, RATE_LIMITER: undefined };
  assert.equal((await handle(post('/api/report', body), noLimiter, { db, fetcher: turnstileOk })).status, 503);
  assert.equal((await handle(post('/api/report', body), { ...noLimiter, ALLOW_NO_RATE_LIMITER: '1' }, { db, fetcher: turnstileOk })).status, 202);
  const broken: Env = { ...env, RATE_LIMITER: { limit: async () => { throw new Error('binding'); } } };
  assert.equal((await handle(post('/api/report', body), broken, { db, fetcher: turnstileOk })).status, 503);
  const limited: Env = { ...env, RATE_LIMITER: { limit: async () => ({ success: false }) } };
  assert.equal((await handle(post('/api/report', body), limited, { db, fetcher: turnstileOk })).status, 429);
  // non-form routes (calendar, unsubscribe, /go) do not depend on the limiter
  assert.equal((await handle(req('/u/AAAAAAAAAAAAAAAAAAAAAA'), noLimiter, { db })).status, 200);
});
test('W-22 an unexpected exception becomes a plain 500 with no internals', async () => {
  const boom: Db = { async rpc() { throw new Error('secret detail'); } };
  const broken = { ...env, get SITE_ORIGIN(): string { throw new Error('secret detail'); } };
  const r = await handle(req('/confirm'), broken);
  assert.equal(r.status, 500);
  assert.deepEqual(await r.json(), { error: { code: 'internal', message: 'Something went wrong. Please try again shortly.' } });
  const r2 = await handle(post('/api/enquiry', { org_name: 'o', contact_name: 'n', contact_email: 'a@b.co', product: 'other', turnstile: 'x' }), env, { db: boom, fetcher: turnstileOk });
  assert.equal(r2.status, 503); assert.ok(!(await r2.text()).includes('secret detail'));
});
