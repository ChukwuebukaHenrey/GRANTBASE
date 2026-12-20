import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import worker from './worker.mjs';

const start = new Date('2026-12-20T10:00:00.000Z').getTime();
const minute = 60000;
const cron = '*/15 * * * *';
const healthUrl = 'https://watchdog.example/health';
const webhookUrl = 'https://webhook.example/alert';
const brevoUrl = 'https://api.brevo.com/v3/smtp/email';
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
    [brevoUrl]: () => Response.json({ messageId: 'provider-message-id' }, { status: 201 }),
  };
  t.mock.method(console, 'log', (message) => logs.push(JSON.parse(message)));
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, init });
    assert.ok(handlers[url], 'fetch target must be a fixed API or probe or the configured webhook');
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
  assert.equal(alerts[0].init.body, alerts[1].init.body);
});

test('signs relay requests and summarizes undelivered degradation after recovery', async (t) => {
  const token = 'synthetic-relay-secret';
  const f = fixture(t, { ALERT_WEBHOOK_URL: webhookUrl, ALERT_WEBHOOK_TOKEN: token });
  f.handlers[dispatcher] = () => Response.json({ ok: false, private: 'upstream-body' }, { status: 503 });
  f.handlers[webhookUrl] = () => Response.json({ private: 'relay-body' }, { status: 503 });
  await f.run();
  await f.run(15);
  await f.run(30);
  f.handlers[dispatcher] = () => Response.json({ ok: true });
  f.handlers[webhookUrl] = () => new Response(null, { status: 204 });
  await f.run(45);
  await f.run(60);

  const alerts = f.requests.filter(({ url }) => url === webhookUrl);
  assert.deepEqual(alerts.map(({ init }) => JSON.parse(init.body).event), ['degraded', 'degraded', 'recovered']);
  for (const { init } of alerts) {
    const timestamp = init.headers['X-Watchdog-Timestamp'];
    assert.equal(init.headers['X-Watchdog-Signature'], createHmac('sha256', token).update(`${timestamp}.${init.body}`).digest('hex'));
    assert.match(init.headers['X-Watchdog-Delivery-Id'], /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  }
  assert.equal(alerts[0].init.headers['X-Watchdog-Delivery-Id'], alerts[1].init.headers['X-Watchdog-Delivery-Id']);
  assert.deepEqual(JSON.parse(alerts[2].init.body).incident.checks.dispatcher, {
    ok: false, reason: 'heartbeat_unhealthy', httpStatus: 503,
  });
  const diagnostics = JSON.stringify([f.logs, await (await f.health()).json(), ...alerts.map(({ init }) => init.body)]);
  for (const privateValue of [token, 'relay-body', 'upstream-body']) assert.ok(!diagnostics.includes(privateValue));
  assert.ok(!('incident' in await (await f.health()).json()));
});

test('queues a fixed-recipient branded email through Brevo and suppresses provider duplicates', async (t) => {
  const f = fixture(t, {
    ALERT_BREVO_API_KEY: 'synthetic-provider-key',
    ALERT_FROM_EMAIL: 'sender@example.org',
    ALERT_TO_EMAIL: 'operator@gmail.com',
  });
  f.handlers[dispatcher] = () => Response.json({ ok: false }, { status: 503 });
  f.handlers[brevoUrl] = () => new Response(null, { status: 429 });
  await f.run();
  f.handlers[brevoUrl] = () => Response.json({ code: 'duplicate_parameter' }, { status: 400 });
  await f.run(15);
  await f.run(30);
  const alerts = f.requests.filter(({ url }) => url === brevoUrl);
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].init.body, alerts[1].init.body);
  const { init } = alerts[0];
  assert.equal(init.headers['api-key'], 'synthetic-provider-key');
  const message = JSON.parse(init.body);
  assert.deepEqual(message.to, [{ email: 'operator@gmail.com' }]);
  assert.deepEqual(message.sender, { email: 'sender@example.org', name: 'GrantBase Watchdog' });
  assert.match(message.htmlContent, /https:\/\/grantbase-staging\.pages\.dev\/email\/grantbase\.png/);
  assert.match(message.textContent, /Scheduled jobs · Dispatcher heartbeat is unhealthy/);
  assert.equal(f.logs.filter(({ event }) => event === 'watchdog_alert_accepted').length, 1);
});

test('a successful receipt prevents a second delivery after snapshot persistence fails', async (t) => {
  const f = fixture(t, { ALERT_WEBHOOK_URL: webhookUrl });
  f.handlers[dispatcher] = () => Response.json({ ok: false }, { status: 503 });
  const put = f.env.STATE.put;
  f.env.STATE.put = async (key, value) => {
    if (key === 'watchdog-v1') throw new Error('synthetic storage failure');
    return put(key, value);
  };
  await assert.rejects(f.run(), /snapshot persistence failed/);
  f.env.STATE.put = put;
  await f.run(15);
  assert.equal(f.requests.filter(({ url }) => url === webhookUrl).length, 1);
  assert.equal((await f.health()).status, 503);
});

test('rate limits alert attempts when checks change repeatedly', async (t) => {
  const f = fixture(t, { ALERT_WEBHOOK_URL: webhookUrl });
  for (let i = 0; i < 8; i++) {
    f.handlers[dispatcher] = () => Response.json({ ok: i % 2 === 1 });
    await f.run(i * 15);
  }
  assert.equal(f.requests.filter(({ url }) => url === webhookUrl).length, 4);
  assert.equal(f.logs.filter(({ event }) => event === 'watchdog_alert_suppressed').length, 4);
  assert.equal((await f.health()).status, 200);
});

test('exercises signed relay once per test binding through cron only', async (t) => {
  const f = fixture(t, {
    ALERT_WEBHOOK_URL: webhookUrl,
    ALERT_WEBHOOK_TOKEN: 'synthetic-relay-secret',
    ALERT_TEST_ID: 'test-december-20',
  });
  const response = await f.health('POST', 'https://watchdog.example/alert-test');
  assert.equal(response.status, 404);
  assert.equal(f.requests.length, 0);
  await f.run();
  await f.run(15);
  const alerts = f.requests.filter(({ url }) => url === webhookUrl);
  assert.equal(alerts.length, 1);
  const { init } = alerts[0];
  assert.ok(init.headers['X-Watchdog-Signature']);
  assert.equal(JSON.parse(init.body).event, 'test');
  assert.equal((await f.health()).status, 200);
  assert.ok(!(await (await f.health()).text()).includes('test-december-20'));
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
