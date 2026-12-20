import { alertEmail } from './alert-email.mjs';
import { fetchRecovery } from './recovery.mjs';

const INTERVAL_MS = 15 * 60 * 1000;
const STALE_AFTER_MS = 35 * 60 * 1000;
const CATALOGUE_CLOCK_SKEW_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 6000;
const JSON_LIMIT = 4096;
const STATE_KEY = 'watchdog-v1';
const PAGES = 'https://grantbase-staging.pages.dev';
const BREVO = 'https://api.brevo.com/v3/smtp/email';
const ALERT_LOGO_URL = `${PAGES}/email/grantbase.png`;
const ALERT_RECEIPT_TTL_SECONDS = 7 * 24 * 60 * 60;
const ALERT_WINDOW_MS = 2 * 60 * 60 * 1000;
const ALERT_ATTEMPTS_PER_WINDOW = 4;
const ALERT_MAX_ATTEMPTS = 2;
const ALERT_RETRY_WINDOW_MS = 25 * 60 * 1000;
const PROBES = {
  catalogue: `${PAGES}/catalogue-meta.json`,
  discover: `${PAGES}/discover`,
  dispatcher: 'https://gucafmihsysrqftdeico.supabase.co/functions/v1/dispatcher?uptime=1',
};
const FAILURE_REASONS = new Set([
  'timeout', 'network_error', 'redirect', 'http_error', 'invalid_content_type',
  'invalid_body', 'body_too_large', 'heartbeat_unhealthy',
  'catalogue_empty', 'catalogue_future',
]);

function log(event, details = {}) {
  console.log(JSON.stringify({ event, ...details }));
}

async function withResponse(url, init, inspect) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, redirect: 'manual', signal: controller.signal });
    try {
      return await inspect(response);
    } finally {
      if (response.body && !response.bodyUsed) await response.body.cancel();
    }
  } catch {
    return { ok: false, reason: controller.signal.aborted ? 'timeout' : 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}

async function readJson(response) {
  if (!response.body) return { reason: 'invalid_body' };
  const reader = response.body.getReader();
  const bytes = new Uint8Array(JSON_LIMIT);
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.length > JSON_LIMIT) {
        await reader.cancel();
        return { reason: 'body_too_large' };
      }
      bytes.set(value, size);
      size += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return { value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size))) };
  } catch {
    return { reason: 'invalid_body' };
  }
}

function isTimestamp(value) {
  if (typeof value !== 'string') return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

async function runProbe(name, url) {
  const expected = name === 'discover' ? 'text/html' : 'application/json';
  return withResponse(url, { cache: 'no-store', headers: { Accept: expected } }, async (response) => {
    const httpStatus = response.status;
    const fail = (reason) => ({ ok: false, httpStatus, reason });
    if (httpStatus >= 300 && httpStatus < 400) return fail('redirect');
    if (name === 'dispatcher' && httpStatus === 503) return fail('heartbeat_unhealthy');
    if (httpStatus !== 200) return fail('http_error');
    const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (contentType !== expected) return fail('invalid_content_type');
    if (name === 'discover') return response.body ? { ok: true, httpStatus } : fail('invalid_body');

    const { value, reason } = await readJson(response);
    if (reason) return fail(reason);
    if (name === 'dispatcher') {
      if (value?.ok === false) return fail('heartbeat_unhealthy');
      return value?.ok === true ? { ok: true, httpStatus } : fail('invalid_body');
    }
    if (!isCount(value?.count) || !isTimestamp(value?.built_at)) return fail('invalid_body');
    const evidence = { count: value.count, builtAt: value.built_at };
    if (evidence.count === 0) return { ...fail('catalogue_empty'), ...evidence };
    if (Date.parse(evidence.builtAt) - Date.now() > CATALOGUE_CLOCK_SKEW_MS) {
      return { ...fail('catalogue_future'), ...evidence };
    }
    return { ok: true, httpStatus, ...evidence };
  });
}

function publicSnapshot(state) {
  if (!isTimestamp(state?.checkedAt)) return null;
  const checks = {};
  for (const name of Object.keys(PROBES)) {
    const check = state.checks?.[name];
    if (!check) return null;
    const { ok, httpStatus, reason } = check;
    if (ok === true && httpStatus === 200) {
      checks[name] = { ok, httpStatus };
    } else if (ok === false && FAILURE_REASONS.has(reason)) {
      checks[name] = { ok, reason };
      if (Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599) {
        checks[name].httpStatus = httpStatus;
      }
    } else {
      return null;
    }
    if (name === 'catalogue' && (ok || reason === 'catalogue_empty' || reason === 'catalogue_future')) {
      if (!isCount(check.count) || !isTimestamp(check.builtAt) || (ok && check.count === 0)) return null;
      checks[name].count = check.count;
      checks[name].builtAt = check.builtAt;
    }
  }
  const ok = Object.values(checks).every((check) => check.ok);
  return { ok, status: ok ? 'healthy' : 'degraded', checkedAt: state.checkedAt, checks };
}

function alertProvider(env) {
  if (env.ALERT_WEBHOOK_URL) {
    try {
      const url = new URL(env.ALERT_WEBHOOK_URL);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error();
      return { name: 'webhook', url: url.href, token: env.ALERT_WEBHOOK_TOKEN };
    } catch {
      log('watchdog_alert_failed', { reason: 'invalid_webhook' });
      return null;
    }
  }
  if (!env.ALERT_BREVO_API_KEY) return null;
  const sender = env.ALERT_FROM_EMAIL ?? '';
  const recipient = env.ALERT_TO_EMAIL ?? '';
  if (!/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(sender)
    || !/^[a-z0-9.+]+@gmail\.com$/i.test(recipient)) {
    log('watchdog_alert_failed', { reason: 'invalid_mail_binding' });
    return null;
  }
  return {
    name: 'brevo',
    url: BREVO,
    apiKey: env.ALERT_BREVO_API_KEY,
    sender: { email: sender, name: env.ALERT_FROM_NAME || 'GrantBase Watchdog' },
    recipient,
    brandLogo: env.ALERT_BRAND_LOGO_URL ?? ALERT_LOGO_URL,
  };
}

async function deliveryUuid(id) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)));
  const hex = [...bytes.subarray(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const variant = ((bytes[8] & 0x3f) | 0x80).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20)}`;
}

async function signWebhook(token, body) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${body}`));
  return {
    'X-Watchdog-Timestamp': timestamp,
    'X-Watchdog-Signature': [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
  };
}

async function alertTransition(provider, alert) {
  const deliveryId = await deliveryUuid(alert.id);
  const headers = { 'Content-Type': 'application/json' };
  let body;
  if (provider.name === 'brevo') {
    headers['api-key'] = provider.apiKey;
    body = JSON.stringify({
      sender: provider.sender,
      to: [{ email: provider.recipient }],
      ...alertEmail(alert.event, alert.snapshot, provider.brandLogo, alert.incident),
      headers: { idempotencyKey: deliveryId },
      tags: ['grantbase-staging-watchdog'],
    });
  } else {
    body = JSON.stringify({
      source: 'grantbase-staging-watchdog',
      ...alert.snapshot,
      event: alert.event,
      id: alert.id,
      incident: alert.incident ?? undefined,
    });
    headers['Idempotency-Key'] = alert.id;
    if (provider.token) {
      headers['X-Watchdog-Delivery-Id'] = deliveryId;
      Object.assign(headers, await signWebhook(provider.token, body));
    }
  }

  const outcome = await withResponse(provider.url, {
    method: 'POST', headers, body,
  }, async (response) => {
    if (response.ok) return { ok: true };
    if (provider.name === 'brevo' && response.status === 400) {
      const { value } = await readJson(response);
      if (value?.code === 'duplicate_parameter') return { ok: true };
    }
    return { ok: false, reason: 'http_error', httpStatus: response.status };
  });
  if (!outcome.ok) {
    log('watchdog_alert_failed', {
      provider: provider.name, alertEvent: alert.event, reason: outcome.reason, httpStatus: outcome.httpStatus,
    });
  }
  return outcome;
}

function retryable(outcome) {
  return outcome.reason === 'timeout' || outcome.reason === 'network_error'
    || outcome.httpStatus === 408 || outcome.httpStatus === 429 || outcome.httpStatus >= 500;
}

function transitionFor(previous, snapshot, previousRun, scheduledAt, incident) {
  if (previous?.status === snapshot.status || (!previous && snapshot.ok)) return null;
  return {
    id: `grantbase-staging-watchdog-${previousRun}-${snapshot.status}`,
    event: snapshot.ok ? 'recovered' : 'degraded',
    firstAt: scheduledAt,
    attempts: 0,
    snapshot,
    incident: snapshot.ok ? incident : null,
  };
}

function degradedSnapshot(snapshot) {
  const publicState = publicSnapshot(snapshot);
  return publicState?.status === 'degraded' ? publicState : null;
}

function readPendingAlert(state, snapshot, scheduledAt) {
  const alert = state?.pendingAlert;
  const expected = snapshot.ok ? 'recovered' : 'degraded';
  const idFormat = /^grantbase-staging-watchdog-\d{1,16}-(healthy|degraded)$/;
  if (alert?.event !== expected || typeof alert.id !== 'string' || !idFormat.test(alert.id)
    || !alert.id.endsWith(`-${snapshot.status}`)) return null;
  const original = publicSnapshot(alert.snapshot);
  return {
    id: alert.id,
    event: alert.event,
    firstAt: Number.isSafeInteger(alert.firstAt) && alert.firstAt <= scheduledAt
      ? alert.firstAt : previousRunTime(state) || scheduledAt,
    attempts: isCount(alert.attempts) ? alert.attempts : 0,
    snapshot: original?.status === snapshot.status ? original : snapshot,
    incident: snapshot.ok ? degradedSnapshot(alert.incident) : null,
  };
}

async function recordReceipt(env, key, value) {
  try {
    await env.STATE.put(key, value, { expirationTtl: ALERT_RECEIPT_TTL_SECONDS });
  } catch {
    log('watchdog_alert_state_write_failed');
  }
}

async function deliverAlert(env, provider, alert, scheduledAt, attempts) {
  const receiptKey = `watchdog-alert-receipt:${alert.id}`;
  const receipt = await env.STATE.get(receiptKey);
  if (receipt) return { pending: null, delivered: receipt === 'accepted' };
  if (attempts.length >= ALERT_ATTEMPTS_PER_WINDOW || scheduledAt - alert.firstAt > ALERT_RETRY_WINDOW_MS) {
    log('watchdog_alert_suppressed', { alertEvent: alert.event });
    return { pending: null, delivered: false };
  }

  attempts.push(scheduledAt);
  const outcome = await alertTransition(provider, alert);
  if (outcome.ok) {
    await recordReceipt(env, receiptKey, 'accepted');
    log('watchdog_alert_accepted', { provider: provider.name, alertEvent: alert.event });
    return { pending: null, delivered: true };
  }
  if (retryable(outcome) && alert.attempts + 1 < ALERT_MAX_ATTEMPTS) {
    return { pending: { ...alert, attempts: alert.attempts + 1 }, delivered: false };
  }
  await recordReceipt(env, receiptKey, 'failed');
  return { pending: null, delivered: false };
}

async function runDeliveryTest(env, provider, snapshot) {
  if (!provider || !env.ALERT_TEST_ID) return;
  if (!/^[a-z0-9][a-z0-9-]{7,63}$/i.test(env.ALERT_TEST_ID)) {
    log('watchdog_alert_failed', { alertEvent: 'test', reason: 'invalid_test_id' });
    return;
  }
  const id = `grantbase-staging-watchdog-test-${env.ALERT_TEST_ID}`;
  const claimKey = `watchdog-alert-test:${id}`;
  if (await env.STATE.get(claimKey)) return;
  // Claim before the external side effect. A test never retries automatically.
  await env.STATE.put(claimKey, 'attempted');
  if ((await alertTransition(provider, { id, event: 'test', snapshot })).ok) {
    log('watchdog_alert_accepted', { provider: provider.name, alertEvent: 'test' });
  }
}

function previousRunTime(state) {
  const time = state?.scheduledAt;
  return Number.isSafeInteger(time) && time > 0 ? time : 0;
}

async function scheduled(controller, env) {
  const scheduledAt = controller.scheduledTime;
  let previousState;
  let stateReadFailed = false;
  if (env.STATE) {
    let raw;
    try {
      raw = await env.STATE.get(STATE_KEY);
    } catch {
      log('watchdog_state_read_failed');
      stateReadFailed = true;
    }
    if (raw !== null && raw !== undefined) {
      try {
        previousState = JSON.parse(raw);
      } catch {
        log('watchdog_state_invalid');
      }
    }
  }
  const previousRun = previousRunTime(previousState);
  if (previousRun >= scheduledAt) return;

  const checks = Object.fromEntries(await Promise.all(Object.entries(PROBES).map(async ([name, url]) => [
    name, await runProbe(name, url),
  ])));
  const snapshot = publicSnapshot({ checkedAt: new Date().toISOString(), checks });
  log('watchdog_check', snapshot);

  if (!env.STATE) {
    log('watchdog_state_unavailable', { reason: 'missing_binding' });
    return;
  }
  if (stateReadFailed) throw new Error('Watchdog snapshot could not read prior state');

  const previous = publicSnapshot(previousState);
  const provider = alertProvider(env);
  let undeliveredIncident = degradedSnapshot(previousState?.undeliveredIncident);
  const transition = transitionFor(previous, snapshot, previousRun, scheduledAt, undeliveredIncident);
  const alertAttempts = Array.isArray(previousState?.alertAttempts)
    ? previousState.alertAttempts.filter((time) => isCount(time) && time > scheduledAt - ALERT_WINDOW_MS && time <= scheduledAt)
      .slice(-ALERT_ATTEMPTS_PER_WINDOW)
    : [];
  let pendingAlert = transition ?? readPendingAlert(previousState, snapshot, scheduledAt);
  if (pendingAlert) {
    if (transition) {
      log('watchdog_transition', { id: pendingAlert.id, alertEvent: pendingAlert.event, checkedAt: snapshot.checkedAt });
    }
    if (!provider) {
      pendingAlert = null;
    } else {
      const alert = pendingAlert;
      if (alert.event === 'degraded') undeliveredIncident = alert.snapshot;
      try {
        const result = await deliverAlert(env, provider, alert, scheduledAt, alertAttempts);
        if (result.delivered && alert.event === 'degraded') undeliveredIncident = null;
        pendingAlert = result.pending;
      } catch {
        log('watchdog_alert_state_unavailable');
      }
    }
  }
  if (snapshot.ok) undeliveredIncident = null;
  try {
    await env.STATE.put(STATE_KEY, JSON.stringify({
      ...snapshot, scheduledAt, pendingAlert, undeliveredIncident, alertAttempts,
    }));
  } catch {
    log('watchdog_state_write_failed');
    throw new Error('Watchdog snapshot persistence failed');
  }
  try {
    await runDeliveryTest(env, provider, snapshot);
  } catch {
    log('watchdog_alert_state_unavailable', { alertEvent: 'test' });
  }
}

function jsonResponse(request, payload, status, extraHeaders = {}) {
  return new Response(request.method === 'HEAD' ? null : JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders },
  });
}

async function fetchHealth(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname === '/recovery') return fetchRecovery(request, env);
  if (pathname !== '/health') {
    return jsonResponse(request, { error: 'not_found' }, 404);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse(request, { error: 'method_not_allowed' }, 405, { Allow: 'GET, HEAD' });
  }

  let snapshot;
  try {
    snapshot = publicSnapshot(await env.STATE?.get(STATE_KEY, 'json'));
  } catch {
    // Return the same generic status as an unavailable snapshot.
  }
  if (!snapshot) return jsonResponse(request, { ok: false, status: 'unknown', checkedAt: null }, 503);

  const ageMs = Date.now() - Date.parse(snapshot.checkedAt);
  if (ageMs > STALE_AFTER_MS || ageMs < -INTERVAL_MS) {
    return jsonResponse(request, { ...snapshot, ok: false, status: 'stale', lastStatus: snapshot.status }, 503);
  }
  return jsonResponse(request, snapshot, snapshot.ok ? 200 : 503);
}

export default { scheduled, fetch: fetchHealth };
