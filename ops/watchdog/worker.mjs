const INTERVAL_MS = 15 * 60 * 1000;
const STALE_AFTER_MS = 35 * 60 * 1000;
const CATALOGUE_CLOCK_SKEW_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 6000;
const JSON_LIMIT = 4096;
const STATE_KEY = 'watchdog-v1';
const PAGES = 'https://grantbase-staging.pages.dev';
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

async function alertTransition(url, alert, snapshot) {
  try {
    const webhook = new URL(url);
    if (webhook.protocol !== 'https:' || webhook.username || webhook.password || webhook.hash) {
      throw new Error('invalid webhook');
    }
  } catch {
    log('watchdog_alert_failed', { reason: 'invalid_webhook' });
    return false;
  }

  const outcome = await withResponse(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': alert.id },
    body: JSON.stringify({ source: 'grantbase-staging-watchdog', ...snapshot, event: alert.event, id: alert.id }),
  }, (response) => ({ ok: response.ok, reason: 'http_error', httpStatus: response.status }));
  if (!outcome.ok) log('watchdog_alert_failed', { reason: outcome.reason, httpStatus: outcome.httpStatus });
  return outcome.ok;
}

function transitionFor(previous, snapshot, previousRun) {
  if (previous?.status === snapshot.status || (!previous && snapshot.ok)) return null;
  return {
    id: `grantbase-staging-watchdog-${previousRun}-${snapshot.status}`,
    event: snapshot.ok ? 'recovered' : 'degraded',
  };
}

function readPendingAlert(state, snapshot) {
  const alert = state?.pendingAlert;
  const expected = snapshot.ok ? 'recovered' : 'degraded';
  const idFormat = /^grantbase-staging-watchdog-\d{1,16}-(healthy|degraded)$/;
  if (alert?.event === expected && idFormat.test(alert.id) && alert.id.endsWith(`-${snapshot.status}`)) {
    return { id: alert.id, event: alert.event };
  }
  return null;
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
  const transition = transitionFor(previous, snapshot, previousRun);
  let pendingAlert = transition ?? readPendingAlert(previousState, snapshot);
  if (pendingAlert) {
    if (!env.ALERT_WEBHOOK_URL) {
      log('watchdog_transition', { id: pendingAlert.id, alertEvent: pendingAlert.event, checkedAt: snapshot.checkedAt });
      pendingAlert = null;
    } else if (await alertTransition(env.ALERT_WEBHOOK_URL, pendingAlert, snapshot)) {
      pendingAlert = null;
    }
  }
  try {
    await env.STATE.put(STATE_KEY, JSON.stringify({ ...snapshot, scheduledAt, pendingAlert }));
  } catch {
    log('watchdog_state_write_failed');
    throw new Error('Watchdog snapshot persistence failed');
  }
}

function jsonResponse(request, payload, status, extraHeaders = {}) {
  return new Response(request.method === 'HEAD' ? null : JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders },
  });
}

async function fetchHealth(request, env) {
  if (new URL(request.url).pathname !== '/health') {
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
