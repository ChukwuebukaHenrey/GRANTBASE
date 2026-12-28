import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, type Env } from '../src/index.ts';
import { onRequest } from '../src/staging-pages.ts';

const origin = 'https://grantbase.ng';
const stagingOrigin = 'https://grantbase-staging.pages.dev';
const view = { event: 'view', page: 'home' };
const cycle = '00000000-0000-0000-0000-000000000011';
const browser = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/145.0.0.0 Safari/537.36';
const ip = '192.0.2.4';

function request(body: unknown = view, options: { site?: string; query?: string; headers?: Record<string, string | null>; raw?: string } = {}) {
  const site = options.site ?? origin;
  const headers = new Headers({ Origin: site, 'User-Agent': browser, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors',
    'Content-Type': 'application/json', 'CF-Connecting-IP': ip, Referer: `${site}/browse?q=private` });
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (value === null) headers.delete(name);
    else headers.set(name, value);
  }
  return new Request(`${site}/api/usage${options.query ?? ''}`, { method: 'POST', headers, body: options.raw ?? JSON.stringify(body) });
}

function setup(site = origin) {
  const calls: { url: string; args: unknown; authorization: string | null }[] = [];
  const keys: string[] = [];
  const logs: Record<string, unknown>[] = [];
  const replies: { db: unknown; rate: boolean | Error } = { db: true, rate: true };
  const env: Env = {
    SITE_ORIGIN: site, SUPABASE_URL: 'https://db.fixture.invalid', SUPABASE_SERVICE_KEY: 'test-service-key',
    IP_HASH_SECRET: 'test-hash-secret', TURNSTILE_SECRET: '', UNSUBSCRIBE_SECRET: '', PAYSTACK_SECRET: '',
    EMAIL_WEBHOOK_SECRET: '', CONSENT_TEXT_VERSION: '',
    RATE_LIMITER: { async limit({ key }) {
      keys.push(key);
      if (replies.rate instanceof Error) throw replies.rate;
      return { success: replies.rate };
    } },
    GO_RATE_LIMITER: { async limit() { assert.fail('usage must use RATE_LIMITER'); } },
  };
  const fetcher: typeof fetch = async (input, init) => {
    const rpc = new Request(input, init);
    calls.push({ url: rpc.url, args: await rpc.json(), authorization: rpc.headers.get('Authorization') });
    if (replies.db instanceof Error) return new Response(null, { status: 502 });
    return Response.json(replies.db);
  };
  const worker = (req: Request) => handle(req, env, { fetcher, log: entry => logs.push(entry) });
  return { calls, keys, logs, env, replies, worker, send: (body?: unknown) => worker(request(body, { site })) };
}

test('usage passes only the permitted dimensions to the service RPC and never adds them to request logs', async () => {
  const { send, calls, keys, logs } = setup();
  const pages = ['home', 'discover', 'listing', 'saved', 'tracker', 'calendar', 'notifications', 'preferences',
    'submit', 'subscribe', 'advertise', 'verification', 'advertising_policy', 'privacy', 'terms'];
  const events = [...pages.map(page => ({ event: 'view', page, ...(page === 'listing' ? { cycle } : {}) })),
    { event: 'wa_drop_view', page: 'listing', cycle }, { event: 'wa_deadline_view', page: 'listing', cycle },
    { event: 'wa_roundup_view', page: 'listing', cycle },
    { event: 'apply', page: 'listing', cycle }, { event: 'search', page: 'discover' }, { event: 'empty_search', page: 'discover' }];
  for (const event of events) {
    const response = await send(event);
    assert.equal(response.status, 204);
    assert.equal(await response.text(), '');
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  }
  assert.deepEqual(calls, events.map(event => ({
    url: 'https://db.fixture.invalid/rest/v1/rpc/record_usage',
    args: { p_event: event.event, p_page: event.page, p_cycle: event.cycle ?? null },
    authorization: 'Bearer test-service-key',
  })));
  assert.equal(keys.length, events.length);
  assert.match(keys[0], /^usage:[A-Za-z0-9_-]{16}$/);
  assert.equal(keys.every(key => key === keys[0]), true);
  assert.deepEqual(logs, events.map(() => ({ event: 'request', method: 'POST', route: '/api/usage', status: 204 })));
});

test('usage requires a same-origin JSON POST without a query string', async () => {
  const { worker, calls, keys } = setup();
  for (const [req, expected] of [
    [new Request(`${origin}/api/usage`), 404],
    [new Request(`${origin}/api/usage`, { method: 'OPTIONS' }), 404],
    [request(view, { query: '?' }), 400],
    [request(view, { query: '?q=private' }), 400],
    [request(view, { headers: { Origin: null } }), 403],
    [request(view, { headers: { Origin: 'null' } }), 403],
    [request(view, { headers: { Origin: `${origin}/` } }), 403],
    [request(view, { headers: { Origin: `${origin}:443` } }), 403],
    [request(view, { headers: { Origin: 'https://grantbase.ng.example.invalid' } }), 403],
    [request(view, { headers: { 'Sec-Fetch-Site': 'same-site' } }), 403],
    [request(view, { site: stagingOrigin, headers: { Origin: origin } }), 403],
    [request(view, { headers: { 'Content-Type': 'text/plain' } }), 415],
    [request(view, { headers: { 'Content-Type': null } }), 415],
  ] as const) {
    const response = await worker(req);
    assert.equal(response.status, expected);
    assert.equal(response.headers.has('Access-Control-Allow-Origin'), false);
  }
  assert.deepEqual(keys, []);
  assert.deepEqual(calls, []);
  assert.equal((await worker(request(view, { headers: { 'Sec-Fetch-Site': null, 'Content-Type': 'application/json; charset=utf-8' } }))).status, 204);
});

test('usage rejects invalid JSON, oversized bodies and fields outside the event schema', async () => {
  const { worker, send, calls, keys } = setup();
  for (const raw of ['{', '', `${JSON.stringify(view)}${' '.repeat(512)}`]) {
    assert.equal((await worker(request(view, { raw }))).status, 400);
  }
  assert.equal((await send([view])).status, 400);
  for (const body of [
    { ...view, referrer: 'private' }, { ...view, query: 'private' }, { ...view, user_agent: browser },
    { ...view, cf_ip: ip }, { ...view, cycle: null }, { ...view, cycle }, { ...view, page: 'listing' },
    { event: 'apply', page: 'listing', cycle: 'unknown' }, { event: 'apply', page: 'discover' },
    { event: 'search', page: 'home' }, { event: 'empty_search', page: 'listing', cycle },
    { event: 'search', page: 'discover', cycle }, { event: 'VIEW', page: 'home' }, { event: 'view', page: '/browse?private' },
    { event: 'wa_drop_view', page: 'home' }, { event: 'wa_deadline_view', page: 'discover' },
    { event: 'wa_roundup_view', page: 'listing' }, { event: 'wa_unknown_view', page: 'listing', cycle },
    { event: 'wa_drop_view', page: 'listing', cycle, utm_content: 'd0d0d0d0d0' },
    { event: { type: 'view' }, page: 'home' }, JSON.parse('{"event":"view","page":"home","__proto__":{}}'),
  ]) {
    assert.equal((await send(body)).status, 422);
  }
  assert.deepEqual(keys, []);
  assert.deepEqual(calls, []);
});

test('usage skips privacy signals, crawlers, scanners and browser previews before any counting', async () => {
  const { worker, keys, calls } = setup();
  const skipped: Record<string, string | null>[] = [
    { DNT: '1' }, { 'Sec-GPC': '1' }, { 'User-Agent': null }, { 'User-Agent': 'Googlebot/2.1' },
    { 'User-Agent': 'Slackbot-LinkExpanding 1.0' }, { 'User-Agent': 'Proofpoint URL Defense' },
    { 'Sec-Purpose': 'prefetch;prerender' }, { 'X-Purpose': 'preview' },
  ];
  for (const headers of skipped) assert.equal((await worker(request(view, { headers }))).status, 204);
  assert.equal((await worker(request({ event: 'wa_drop_view', page: 'listing', cycle }, { headers: { 'Sec-GPC': '1' } }))).status, 204);
  assert.deepEqual(keys, []);
  assert.deepEqual(calls, []);
  assert.equal((await worker(request(view, { headers: { DNT: '0', 'Sec-GPC': '0' } }))).status, 204);
  assert.equal(calls.length, 1);
});

test('usage fails closed under missing settings, rate limiting and invalid RPC receipts', async () => {
  const { send, replies, env, calls, keys } = setup();
  const limiter = env.RATE_LIMITER;
  env.RATE_LIMITER = undefined;
  env.ALLOW_NO_RATE_LIMITER = '1';
  assert.equal((await send()).status, 503);
  env.RATE_LIMITER = limiter;
  env.IP_HASH_SECRET = '';
  assert.equal((await send()).status, 503);
  env.IP_HASH_SECRET = 'test-hash-secret';
  env.SUPABASE_SERVICE_KEY = '';
  assert.equal((await send()).status, 503);
  env.SUPABASE_SERVICE_KEY = 'test-service-key';
  assert.deepEqual(keys, []);
  replies.rate = new Error('limiter unavailable');
  assert.equal((await send()).status, 503);
  replies.rate = false;
  const limited = await send();
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Retry-After'), '60');
  assert.deepEqual(calls, []);
  replies.rate = true;
  replies.db = false;
  assert.equal((await send({ event: 'view', page: 'listing', cycle })).status, 422);
  for (const invalid of [null, 'true', { counted: true }, new Error('database unavailable')]) {
    replies.db = invalid;
    assert.equal((await send()).status, 503);
  }
});

test('the staging Pages proxy relays usage to the staging Worker and fails closed without it', async () => {
  const { worker, calls } = setup(stagingOrigin);
  const env = { STAGING_EDGE: { fetch: worker } };
  assert.equal((await onRequest({ request: request(view, { site: stagingOrigin }), env })).status, 204);
  assert.equal((await onRequest({ request: request(view, { site: stagingOrigin, headers: { Origin: origin } }), env })).status, 403);
  assert.equal((await onRequest({ request: request(view, { site: stagingOrigin, query: '?private' }), env })).status, 400);
  assert.equal((await onRequest({ request: request(view, { site: stagingOrigin, headers: { 'Sec-GPC': '1' } }), env })).status, 204);
  assert.equal((await onRequest({ request: new Request(`${stagingOrigin}/api/usage`), env })).status, 405);
  assert.equal((await onRequest({ request: request(), env })).status, 404);
  assert.equal((await onRequest({ request: request(view, { site: stagingOrigin }), env: {} })).status, 503);
  const unexpected = { STAGING_EDGE: { fetch: async () => new Response('other service') } };
  assert.equal((await onRequest({ request: request(view, { site: stagingOrigin }), env: unexpected })).status, 503);
  assert.equal(calls.length, 1);
});
