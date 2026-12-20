import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './worker.mjs';

const start = new Date('2026-12-20T10:00:00.000Z').getTime();
const minute = 60000;
const cron = '*/15 * * * *';
const healthUrl = 'https://watchdog.example/health';
const webhookUrl = 'https://webhook.example/alert';
const catalogue = 'https://grantbase-staging.pages.dev/catalogue-meta.json';
const discover = 'https://grantbase-staging.pages.dev/discover';
const dispatcher = 'https://gucafmihsysrqftdeico.supabase.co/functions/v1/dispatcher?uptime=1';

function fixture(t, options = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const records = new Map();
  const requests = [];
  const logs = [];
  const handlers = {
    [catalogue]: () => Response.json({ count: 42, built_at: '2026-12-20T09:00:00.000Z' }),
    [discover]: () => new Response('<html>Discover opportunities</html>', { headers: { 'Content-Type': 'text/html' } }),
    [dispatcher]: () => Response.json({ ok: true }),
    [webhookUrl]: () => new Response(null, { status: 204 }),
  };
  t.mock.method(console, 'log', (message) => logs.push(JSON.parse(message)));
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, init });
    assert.ok(handlers[url], 'fetch target must be an allowed fixed probe or the configured webhook');
    assert.equal(init.redirect, 'manual');
    assert.ok(init.signal instanceof AbortSignal);
    return handlers[url](init);
  });
  const env = {
    STATE: {
      get: async (key, type) => type === 'json' ? JSON.parse(records.get(key) ?? 'null') : records.get(key) ?? null,
      put: async (key, value) => records.set(key, value),
    },
    ...options,
  };
  return {
    env, records, requests, logs, handlers,
    async run(minutes = 0) {
      const scheduledTime = start + minutes * minute;
      t.mock.timers.setTime(scheduledTime);
      await worker.scheduled({ scheduledTime, cron }, env);
    },
    health(method = 'GET', url = healthUrl) {
      return worker.fetch(new Request(url, { method }), env);
    },
  };
}

test('reports the saved result without running probes from any public route', async (t) => {
  const f = fixture(t);
  const initial = await f.health();
  assert.equal(initial.status, 503);
  assert.deepEqual(await initial.json(), { ok: false, status: 'unknown', checkedAt: null });
  assert.equal(f.requests.length, 0);

  await f.run();
  assert.deepEqual(f.requests.map(({ url }) => url).sort(), [catalogue, discover, dispatcher].sort());
  assert.ok(f.requests.every(({ init }) => init.cache === 'no-store'));
  const health = await f.health();
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await health.json(), {
    ok: true, status: 'healthy', checkedAt: new Date(start).toISOString(),
    checks: {
      catalogue: { ok: true, httpStatus: 200, count: 42, builtAt: '2026-12-20T09:00:00.000Z' },
      discover: { ok: true, httpStatus: 200 },
      dispatcher: { ok: true, httpStatus: 200 },
    },
  });
  const head = await f.health('HEAD');
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await f.health('POST')).status, 405);
  assert.equal((await f.health('GET', `${healthUrl}/trigger`)).status, 404);

  await f.run();
  assert.equal(f.requests.length, 3, 'duplicate scheduled time and all public methods are read-only');
});

test('sends one degraded alert and one recovery alert, without upstream data', async (t) => {
  const f = fixture(t, { ALERT_WEBHOOK_URL: webhookUrl });
  await f.run();
  f.handlers[dispatcher] = () => Response.json({ ok: false, internal: 'private' }, { status: 503 });
  await f.run(15);
  const degraded = await f.health();
  assert.equal(degraded.status, 503);
  assert.deepEqual((await degraded.json()).checks.dispatcher, {
    ok: false, reason: 'heartbeat_unhealthy', httpStatus: 503,
  });
  await f.run(30);
  f.handlers[dispatcher] = () => Response.json({ ok: true });
  await f.run(45);
  await f.run(60);
  const recovered = await f.health();
  assert.equal(recovered.status, 200);

  const alerts = f.requests.filter(({ url }) => url === webhookUrl);
  const payloads = alerts.map(({ init }) => JSON.parse(init.body));
  assert.deepEqual(payloads.map(({ event }) => event), ['degraded', 'recovered']);
  assert.ok(alerts.every(({ init }, index) => init.method === 'POST' && init.headers['Idempotency-Key'] === payloads[index].id));
  assert.ok(alerts.every(({ init }) => !init.body.includes('private') && !init.body.includes('https://')));
});

test('rejects redirects, bounds JSON, and logs a transition when no webhook is configured', async (t) => {
  const f = fixture(t);
  f.handlers[catalogue] = () => Response.json({ count: 1, built_at: '2026-12-20T09:00:00.000Z', oversized: 'x'.repeat(4096) });
  f.handlers[discover] = () => Response.redirect('https://redirect.example/');
  f.handlers[dispatcher] = () => Response.json({ ok: false });
  await f.run();
  const health = await f.health();
  assert.equal(health.status, 503);
  const { checks } = await health.json();
  assert.deepEqual(Object.values(checks).map(({ reason }) => reason), [
    'body_too_large', 'redirect', 'heartbeat_unhealthy',
  ]);
  assert.equal(f.requests.length, 3);
  await f.run(15);
  assert.deepEqual(f.logs.filter(({ event }) => event === 'watchdog_transition').length, 1);
});

test('marks a once-healthy snapshot stale after missed checks and keeps the last evidence', async (t) => {
  const f = fixture(t);
  await f.run();
  t.mock.timers.setTime(start + 36 * minute);
  const health = await f.health();
  assert.equal(health.status, 503);
  const body = await health.json();
  assert.equal(body.ok, false);
  assert.equal(body.status, 'stale');
  assert.equal(body.lastStatus, 'healthy');
  assert.equal(body.checkedAt, new Date(start).toISOString());
  assert.equal(body.checks.catalogue.count, 42);
  assert.equal(f.requests.length, 3);
});

test('degrades an empty or future catalogue and accepts an older valid on-demand build', async (t) => {
  const f = fixture(t);
  f.handlers[catalogue] = () => Response.json({ count: 0, built_at: new Date().toISOString() });
  await f.run();
  const empty = await f.health();
  assert.equal(empty.status, 503);
  assert.equal((await empty.json()).checks.catalogue.reason, 'catalogue_empty');

  f.handlers[catalogue] = () => Response.json({ count: 42, built_at: new Date(Date.now() + 6 * minute).toISOString() });
  await f.run(15);
  const future = await f.health();
  assert.equal(future.status, 503);
  assert.equal((await future.json()).checks.catalogue.reason, 'catalogue_future');

  f.handlers[catalogue] = () => Response.json({ count: 42, built_at: '2026-12-15T09:00:00.000Z' });
  await f.run(30);
  assert.equal((await f.health()).status, 200);
});

test('retries a failed webhook with the same idempotency key', async (t) => {
  const f = fixture(t, { ALERT_WEBHOOK_URL: webhookUrl });
  f.handlers[dispatcher] = () => Response.json({ ok: false }, { status: 503 });
  f.handlers[webhookUrl] = () => new Response(null, { status: 500 });
  await f.run();
  f.handlers[webhookUrl] = () => new Response(null, { status: 204 });
  await f.run(15);
  await f.run(30);
  const alerts = f.requests.filter(({ url }) => url === webhookUrl);
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].init.headers['Idempotency-Key'], alerts[1].init.headers['Idempotency-Key']);
});

test('continues checking when storage is unbound while reporting unavailable evidence', async (t) => {
  const f = fixture(t, { STATE: undefined });
  await f.run();
  assert.equal(f.requests.length, 3);
  assert.equal(f.logs.find(({ event }) => event === 'watchdog_check').status, 'healthy');
  const health = await f.health();
  assert.equal(health.status, 503);
  assert.equal((await health.json()).status, 'unknown');
});
