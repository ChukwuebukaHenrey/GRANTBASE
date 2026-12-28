// Grantbase edge Worker (Cloudflare Workers). The only server-side code on the request path.
// Holds the Supabase service key; the browser never calls service functions directly (SQL test T16a).
// Routes and contracts: docs/03-api.md and openapi.yaml. Topology: docs/01-runtime.md.
import { decideRedirect, classifyRequest, safeTarget, ipHash, ipKeys, verifyPlacement, randomToken, sha256Hex, unsubscribeToken } from '../../../packages/platform/src/index.ts';
import { pages } from './pages.ts';
import { buildIcs } from './ics.ts';
import { runSourceCollector, type SourceCollectorEnv } from './source-collector.ts';

export interface Env extends SourceCollectorEnv {
  SUPABASE_SERVICE_KEY: string;     // secret; set with `wrangler secret put`
  TURNSTILE_SECRET: string;
  IP_HASH_SECRET: string;
  UNSUBSCRIBE_SECRET: string;       // shared with the dispatcher
  PAYSTACK_SECRET: string;
  EMAIL_WEBHOOK_SECRET: string;     // provider token supplied in Authorization or X-Webhook-Key
  SITE_ORIGIN: string;              // e.g. https://grantbase.ng
  CONSENT_TEXT_VERSION: string;     // e.g. 2026-12-v1
  RATE_LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };   // Workers rate-limit binding (approximate)
  GO_RATE_LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };   // per-IP limit on /go CLICK LOGGING only (SEC-47); never blocks a redirect
  PAID_PLACEMENTS_ENABLED?: string;
  PLACEMENT_SECRET?: string;        // signs sponsor placement ids in ?p=<id>.<sig> (SEC-48); unset: every ?p= is ignored for attribution
  ALLOW_NO_RATE_LIMITER?: string;   // "1" only in local/dev: without the binding public form POSTs are refused (fail closed)
  TURNSTILE_HOSTNAMES?: string;     // extra comma-separated hostnames a Turnstile token may be minted on (default: the SITE_ORIGIN host)
  TURNSTILE_REQUIRE_ACTION?: string; // "1" once the site widgets set data-action: tokens without the expected action are then refused
}

export interface Db { rpc<R = unknown>(fn: string, args: Record<string, unknown>): Promise<R> }

export class DbError extends Error {}

export function supabaseDb(env: Env, fetcher: typeof fetch = fetch): Db {
  return {
    async rpc<R>(fn: string, args: Record<string, unknown>): Promise<R> {
      const res = await fetcher(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) throw new DbError(`rpc ${fn} failed: ${res.status}`);
      // PostgREST answers void RPCs such as record_bounce with no JSON body.
      if (res.status === 204) return null as R;
      return (await res.json()) as R;
    },
  };
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'",
};
const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...SECURITY_HEADERS, ...extra } });
const html = (status: number, body: string, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...extra } });
const emailPage = (status: number, body: string) => html(status, body, { 'Referrer-Policy': 'no-referrer' });
const err = (status: number, code: string, message: string) => json(status, { error: { code, message } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,24}$/;
const PAYSTACK_REF = /^[A-Za-z0-9._=-]{1,100}$/;
const EMAIL_LINK_TOKEN = /^[A-Za-z0-9_-]{22}$/;
const STAGING_ORIGIN = 'https://grantbase-staging.pages.dev';
const USAGE_PAGES = new Set([
  'home', 'discover', 'listing', 'saved', 'tracker', 'calendar', 'notifications', 'preferences',
  'submit', 'subscribe', 'advertise', 'verification', 'advertising_policy', 'privacy', 'terms',
]);
const DAILY_DIGEST_CONSENT_VERSION = 'digest-daily-v1';
const EMAIL_SUPPRESSION_REASONS = new Map([
  ['hard_bounce', 'hard_bounce'], ['hardBounce', 'hard_bounce'],
  ['invalid_email', 'invalid_email'], ['invalidEmail', 'invalid_email'],
  ['spam', 'spam'], ['blocked', 'blocked'], ['complaint', 'complaint'],
]);
const today = () => new Date().toISOString().slice(0, 10);

/** The Turnstile `action` each public form must be minted with (set as data-action on the widget). */
export const TURNSTILE_ACTIONS: Record<string, string> = { '/api/report': 'report', '/api/submit': 'submit', '/api/subscribe': 'subscribe', '/api/enquiry': 'enquiry' };

/** 'ok' | 'failed' (token invalid, wrong hostname or action) | 'unavailable' (siteverify unreachable: retryable, not the visitor's fault). */
export async function verifyTurnstile(env: Env, token: unknown, ip: string, fetcher: typeof fetch, action?: string): Promise<'ok' | 'failed' | 'unavailable'> {
  if (typeof token !== 'string' || !token || token.length > 2048) return 'failed';
  const body = new FormData();
  body.set('secret', env.TURNSTILE_SECRET); body.set('response', token); body.set('remoteip', ip);
  let res: { success?: boolean; hostname?: string; action?: string };
  try {
    const r = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(3000) });
    if (!r.ok) return 'unavailable';
    res = (await r.json()) as typeof res;
  } catch { return 'unavailable'; }
  if (!res || typeof res.success !== 'boolean') return 'unavailable';
  if (res.success !== true) return 'failed';
  // a token minted on another site that shares the sitekey, or for another form, is refused
  const hosts = new Set([new URL(env.SITE_ORIGIN).hostname.toLowerCase(), ...(env.TURNSTILE_HOSTNAMES ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)]);
  if (typeof res.hostname !== 'string' || !hosts.has(res.hostname.toLowerCase())) return 'failed';
  if (action) {
    if (res.action) { if (res.action !== action) return 'failed'; }
    else if (env.TURNSTILE_REQUIRE_ACTION === '1') return 'failed';
  }
  return 'ok';
}

/** 'ok' | 'limited' | 'unavailable'. A missing or failing limiter fails CLOSED for public form POSTs (set ALLOW_NO_RATE_LIMITER=1 in dev only).
 *  The limiter is approximate abuse control (ADR-13), but an absent binding means a misconfigured deploy and must be loud, not silent. */
async function rateCheck(env: Env, key: string): Promise<'ok' | 'limited' | 'unavailable'> {
  if (!env.RATE_LIMITER) return env.ALLOW_NO_RATE_LIMITER === '1' ? 'ok' : 'unavailable';
  try { return (await env.RATE_LIMITER.limit({ key })).success ? 'ok' : 'limited'; } catch { return 'unavailable'; }
}

/** Route label for logs: bearer tokens in paths and secrets in query strings are replaced, never logged (SEC-13). */
export function redactRoute(pathname: string): string {
  return pathname
    .replace(/^\/u\/[^/]+$/, '/u/[token]')
    .replace(/^\/cal\/[^/]+\.ics$/, '/cal/[token].ics')
    .replace(/^\/go\/[^/]+$/, '/go/[cycle]')
    .replace(/[A-Za-z0-9_-]{20,}/g, '[redacted]');
}

const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

async function readText(req: Request, maxBytes: number): Promise<string | null> {
  if (!req.body || Number(req.headers.get('Content-Length')) > maxBytes) return null;
  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal:true });
  let bytes = 0, text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, {stream:true});
    }
    return text + decoder.decode();
  } catch { return null; }
  finally { reader.releaseLock(); }
}

async function readJson(req: Request, maxBytes = 8_192): Promise<unknown> {
  const text = await readText(req, maxBytes);
  try { return text === null ? null : JSON.parse(text); } catch { return null; }
}

async function recordUsage(req: Request, url: URL, ip: string, env: Env, db: Db): Promise<Response> {
  if (url.href !== `${url.origin}${url.pathname}`) return err(400, 'invalid_url', 'Send usage events to /api/usage without a query string.');
  const fetchSite = req.headers.get('Sec-Fetch-Site');
  if (url.origin !== env.SITE_ORIGIN || req.headers.get('Origin') !== env.SITE_ORIGIN ||
      (fetchSite !== null && fetchSite !== 'same-origin')) {
    return err(403, 'invalid_origin', 'Usage events must come from this site.');
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('Content-Type') ?? '')) {
    return err(415, 'unsupported_media_type', 'Send usage events as JSON.');
  }
  const noContent = () => new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, 'Cache-Control': 'no-store' } });
  if (req.headers.get('DNT') === '1' || req.headers.get('Sec-GPC') === '1' ||
      classifyRequest(req.headers.get('User-Agent'), req.headers) !== 'browser') return noContent();

  const body = await readJson(req, 512);
  if (!isJsonObject(body)) return err(400, 'invalid_body', 'Send a valid usage event.');
  const { event, page, cycle } = body;
  const cycleId = typeof cycle === 'string' && UUID.test(cycle) ? cycle : null;
  const listingEvent = event === 'apply' || event === 'wa_drop_view' ||
    event === 'wa_deadline_view' || event === 'wa_roundup_view';
  if (Object.keys(body).some(key => key !== 'event' && key !== 'page' && key !== 'cycle') ||
      typeof page !== 'string' || !USAGE_PAGES.has(page) ||
      (page === 'listing' ? cycleId === null : Object.hasOwn(body, 'cycle')) ||
      (event !== 'view' && !(listingEvent && page === 'listing') &&
        !((event === 'search' || event === 'empty_search') && page === 'discover'))) {
    return err(422, 'validation', 'Send a supported usage event.');
  }

  const unavailable = () => err(503, 'unavailable', 'Usage events are temporarily unavailable.');
  if (!env.RATE_LIMITER || !env.IP_HASH_SECRET?.trim() || !env.SUPABASE_URL?.trim() || !env.SUPABASE_SERVICE_KEY?.trim()) return unavailable();
  try {
    // Only the limiter sees this short-lived key. The database receives the event dimensions below.
    const source = await ipHash(`usage:${ipKeys(ip).src}`, env.IP_HASH_SECRET, today());
    const { success } = await env.RATE_LIMITER.limit({ key: `usage:${source}` });
    if (success === false) return json(429, { error: { code: 'rate_limited' } }, { 'Retry-After': '60' });
    if (success !== true) return unavailable();
    const counted = await db.rpc<boolean>('record_usage', { p_event: event, p_page: page, p_cycle: cycleId });
    if (counted === true) return noContent();
    if (counted === false) return err(422, 'validation', 'This usage event could not be counted.');
    return unavailable();
  } catch { return unavailable(); }
}

// A suggestion is only a lead. Verify the shape here, leave ownership checks to the editor.
function listingUrl(value: string) {
  if (!/^https:\/\/[^/\\?#]/.test(value) || /[\\\s]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.hostname.includes('.') && !url.username && !url.password && !url.port;
  } catch { return false; }
}
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim().length > 0 && v.length <= max ? v.trim() : null);
const optStr = (v: unknown, max: number) => (v == null || v === '' ? '' : typeof v === 'string' && v.length <= max ? v.trim() : null);

function emailEventTime(event: Record<string, unknown>, now: number): string | null {
  // Brevo sends the event time in seconds. ts_epoch describes the message time.
  const value = Object.hasOwn(event, 'ts_event') ? event.ts_event : event.ts;
  const seconds = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds <= 0 || seconds * 1_000 > now + 300_000) return null;
  return new Date(seconds * 1_000).toISOString();
}

export type Logger = (line: Record<string, unknown>) => void;
const defaultLog: Logger = (line) => console.log(JSON.stringify(line));

/** Entry point. Logs one redacted line per request: method, route label and status only. Never the query string, a token, an IP or an email. */
export async function handle(req: Request, env: Env, deps: { db?: Db; fetcher?: typeof fetch; log?: Logger } = {}): Promise<Response> {
  const log = deps.log ?? defaultLog;
  let res: Response;
  try { res = await handleRoute(req, env, deps); }
  catch { res = err(500, 'internal', 'Something went wrong. Please try again shortly.'); }
  try { log({ event: 'request', method: req.method, route: redactRoute(new URL(req.url).pathname), status: res.status }); } catch { /* logging must never break a response */ }
  return res;
}

async function handleRoute(req: Request, env: Env, deps: { db?: Db; fetcher?: typeof fetch }): Promise<Response> {
  const fetcher = deps.fetcher ?? fetch;
  const db = deps.db ?? supabaseDb(env, fetcher);
  const url = new URL(req.url);
  const ip = req.headers.get('CF-Connecting-IP') ?? '0.0.0.0';
  const path = url.pathname;
  const staging = env.SITE_ORIGIN === STAGING_ORIGIN;

  if (req.method === 'POST' && path === '/api/usage') return recordUsage(req, url, ip, env, db);

  // ------------------------------------------------------------------ GET|HEAD /go/{cycle}
  const go = /^\/go\/([0-9a-f-]{36})$/i.exec(path);
  if (go && (req.method === 'GET' || req.method === 'HEAD')) {
    const cycleId = go[1];
    if (!UUID.test(cycleId)) return html(404, pages.notFound());
    const ua = classifyRequest(req.headers.get('User-Agent'), req.headers);
    // SEC-16: a click token is short base64url or nothing (go_resolve applies the same rule; an 8,000-character token is dropped)
    const rawToken = url.searchParams.get('t');
    const token = rawToken !== null && /^[A-Za-z0-9_-]{1,64}$/.test(rawToken) ? rawToken : null;
    const channel = (url.searchParams.get('s') ?? 'web').slice(0, 20);
    // optional sponsor placement (?p=<id>.<sig>): attributed only when the signature verifies (SEC-48); otherwise treated as absent
    const placement = env.PAID_PLACEMENTS_ENABLED === 'true' ? await verifyPlacement(env.PLACEMENT_SECRET, cycleId, url.searchParams.get('p')) : null;
    type GoRow = { found: boolean; slug?: string; status?: string; url?: string; blocklisted?: boolean; allowed?: boolean; risk_score?: number; published_hours_ago?: number;
                   official_domain?: string | null; allowed_domains?: string[] | null };
    let state: Partial<GoRow> & { dbReachable: boolean };
    try {
      // SEC-47: the click ledger is keyed on the visitor's address (IPv6: its /64) and network (IPv4 /24, IPv6 /48). A per-address Workers
      // rate limit decides only whether this request may be LOGGED ('limited' = resolve and redirect, store nothing). The redirect is never blocked.
      const keys = ipKeys(ip);
      let uaClass: string = ua;
      if (env.GO_RATE_LIMITER) { try { if (!(await env.GO_RATE_LIMITER.limit({ key: `go:${keys.src}` })).success) uaClass = 'limited'; } catch { /* limiter down: the database caps still apply */ } }
      const args: Record<string, unknown> = {
        p_cycle: cycleId, p_token: token, p_ip_hash: await ipHash(keys.src, env.IP_HASH_SECRET, today()),
        p_ua_class: uaClass, p_is_head: req.method === 'HEAD', p_channel: channel,
        p_placement: placement, p_net: await ipHash(keys.net, env.IP_HASH_SECRET, today()),
      };
      const r = await db.rpc<GoRow>('go_resolve', args);
      state = { dbReachable: true, ...r };
    } catch {
      state = { dbReachable: false };
    }
    const d = decideRedirect({ dbReachable: state.dbReachable, found: state.found, status: state.status, blocklisted: state.blocklisted,
      allowed: state.allowed, riskScore: state.risk_score, publishedHoursAgo: state.published_hours_ago,
      // GB-F-011: the Worker re-parses the target itself against the approved host(s) the database returns (official_domain, allowed_domains)
      url: state.url, approved: { orgDomain: state.official_domain, allowedHosts: state.allowed_domains } });
    const listing = state.slug && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(state.slug) ? `${env.SITE_ORIGIN}/p/${state.slug}/${cycleId}` : `${env.SITE_ORIGIN}/browse`;
    switch (d.action) {
      case 'redirect': {
        const t = safeTarget(state.url, { orgDomain: state.official_domain, allowedHosts: state.allowed_domains });
        if (!t.ok) return html(410, pages.blocked('destination failed the safety check'));   // unreachable: decideRedirect already refused; defence in depth
        return new Response(null, { status: 302, headers: { Location: t.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
      }
      case 'interstitial': return html(200, pages.interstitial(state.url ?? null, d.reason, listing));
      case 'closed': return html(410, pages.closed(listing));
      case 'not_found': return html(404, pages.notFound());
      default: return html(410, pages.blocked(d.reason));
    }
  }

  // ------------------------------------------------------------------ public forms (Turnstile + rate limit)
  if (req.method === 'POST' && ['/api/report', '/api/submit', '/api/subscribe', '/api/enquiry'].includes(path)) {
    const needsHash = path === '/api/report' || path === '/api/subscribe';
    // Reports and subscriptions group IPv6 addresses within each /64. Turnstile still sees the client address.
    const formSource = needsHash ? ipKeys(ip).src : ip;
    const rate = await rateCheck(env, `${path}:${formSource}`);
    if (rate === 'limited') return json(429,
      {error:{code:'rate_limited', message:'Too many requests. Try again in a minute.'}}, {'Retry-After':'60'});
    if (rate === 'unavailable' || !env.TURNSTILE_SECRET?.trim() || (needsHash && !env.IP_HASH_SECRET?.trim()) ||
        (path === '/api/subscribe' && (!env.UNSUBSCRIBE_SECRET?.trim() || !env.CONSENT_TEXT_VERSION?.trim() ||
          env.CONSENT_TEXT_VERSION.trim() === DAILY_DIGEST_CONSENT_VERSION))) {
      return err(503, 'unavailable', 'This form is temporarily unavailable. Please try again shortly.');
    }
    if (path === '/api/subscribe' && staging) {
      const enabled = await db.rpc<boolean>('staging_digest_enabled', {}).catch(() => false);
      if (enabled !== true) return err(503, 'unavailable', 'Digest subscriptions are paused on staging.');
    }
    const body = await readJson(req);
    if (!isJsonObject(body)) return err(400, 'invalid_body', 'Please shorten your answers and try again.');
    const ts = await verifyTurnstile(env, body.turnstile, ip, fetcher, TURNSTILE_ACTIONS[path]);
    if (ts === 'unavailable') return err(503, 'unavailable', 'The verification check is unavailable right now. Please try again shortly.');
    if (ts !== 'ok') return err(403, 'challenge_failed', 'Please complete the verification check.');
    try {
      if (path === '/api/report') {
        const cycle = str(body.cycle_id, 36), field = str(body.field, 20), note = optStr(body.note, 1000);
        if (!cycle || !UUID.test(cycle) || !field || !['deadline', 'link', 'eligibility', 'scam', 'other'].includes(field) || note === null)
          return err(422, 'validation', 'Select a problem and limit the details to 1,000 characters.');
        const r = await db.rpc<{ status: string }>('submit_report', { p_cycle: cycle, p_field: field, p_note: note,
          p_reporter_hash: await ipHash(formSource, env.IP_HASH_SECRET, today()) });
        if (r?.status === 'unknown_cycle') return json(404, {status:'not_found'});
        if (r?.status !== 'received' && r?.status !== 'duplicate') throw new DbError('Invalid report receipt');
        return json(202, {status:'received'});
      }
      if (path === '/api/submit') {
        const kind = body.kind === undefined ? 'public' : str(body.kind, 20), org = str(body.org_name, 160), official = str(body.official_url, 500),
          email = str(body.contact_email, 254), title = str(body.title, 200), deadline = optStr(body.deadline_text, 100), notes = optStr(body.notes, 2000);
        if (!kind || !['organiser', 'ambassador', 'public'].includes(kind) || !org || !official || !listingUrl(official) || !email || !EMAIL.test(email) || !title || deadline === null || notes === null)
          return err(422, 'validation', 'Check the organisation, opportunity name and email. Use a complete HTTPS link to the official website.');
        const id = await db.rpc<number>('submit_listing', { p_kind: kind, p_org_name: org, p_official_url: official, p_contact_email: email,
          p_title: title, p_deadline_text: deadline, p_notes: notes });
        if (!Number.isSafeInteger(id) || id < 1) throw new DbError('Invalid submission receipt');
        return json(202, { reference: `S-${id}` });
      }
      if (path === '/api/subscribe') {
        const email = str(body.email, 254);
        if (!email || !EMAIL.test(email) || body.consent !== true) return err(422, 'validation', 'A valid email and ticked consent are required.');
        const cadence = body.cadence === undefined ? 'weekly' : body.cadence;
        if (cadence !== 'weekly' && (!staging || cadence !== 'daily')) {
          return err(422, 'validation', staging ? 'Choose a weekly or daily digest.' : 'Choose the weekly digest.');
        }
        const r = await db.rpc<{ status: string }>('subscribe_request', { p_email: email, p_purposes: ['digest_email'],
          p_text_version: cadence === 'daily' ? DAILY_DIGEST_CONSENT_VERSION : env.CONSENT_TEXT_VERSION,
          p_ip_hash: await ipHash(formSource, env.IP_HASH_SECRET, today()),
          p_confirm_token: randomToken(), p_unsubscribe_token: await unsubscribeToken(email, env.UNSUBSCRIBE_SECRET) });
        // identical response for every outcome: never reveal whether an address is subscribed or suppressed
        if (!['pending_confirmation', 'already_active', 'suppressed'].includes(r?.status)) throw new DbError('Invalid subscription receipt');
        return json(202, { status: 'check_your_email' });
      }
      // /api/enquiry
      const org = str(body.org_name, 160), name = str(body.contact_name, 120), email = str(body.contact_email, 254),
        product = str(body.product, 40), message = optStr(body.message, 2000);
      if (!org || !name || !email || !EMAIL.test(email) || !product || !['featured_event', 'sponsored_listing', 'newsletter_slot', 'board', 'other'].includes(product) || message === null)
        return err(422, 'validation', 'Enter the organisation, your name and a valid work email, then choose a placement.');
      const id = await db.rpc<number>('submit_enquiry', { p_org_name: org, p_contact_name: name, p_contact_email: email, p_product: product, p_message: message });
      if (!Number.isSafeInteger(id) || id < 1) throw new DbError('Invalid enquiry receipt');
      return json(202, { reference: `E-${id}` });
    } catch {
      return err(503, 'unavailable', 'We could not save that right now. Please try again shortly.');
    }
  }

  // ------------------------------------------------------------------ email confirmation and unsubscribe
  if (path === '/confirm' && (req.method === 'GET' || req.method === 'POST')) {
    let params = url.searchParams;
    if (req.method === 'POST') {
      const type = req.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
      const body = type === 'application/x-www-form-urlencoded' ? await readText(req, 256) : null;
      params = new URLSearchParams(body ?? '');
    }
    const tokens = params.getAll('token');
    if (tokens.length !== 1 || !EMAIL_LINK_TOKEN.test(tokens[0])) {
      return emailPage(400, pages.message('That link is not valid.', 'Request a new confirmation email from the subscribe form.'));
    }
    const [token] = tokens;
    // Security scanners open confirmation links. Only an explicit form submission grants consent.
    if (req.method === 'GET') return emailPage(200, pages.subscriptionConfirm(token, staging ? 'digest' : 'weekly digest'));
    try {
      const r = await db.rpc<string>('subscribe_confirm', { p_token: token });
      if (r === 'active') return emailPage(200, pages.message('You are subscribed.', staging
        ? 'You will receive the digest at the frequency you chose. Grantbase never charges you.'
        : 'The weekly digest arrives on Thursdays. Grantbase never charges you.'));
      if (r === 'invalid_or_used') return emailPage(410, pages.message('This link has already been used or has expired.', 'If you are not receiving emails, subscribe again.'));
      throw new DbError('Invalid confirmation receipt');
    } catch { return emailPage(503, pages.message('Something went wrong.', 'Please try again shortly.')); }
  }
  const unsub = /^\/u\/([A-Za-z0-9_-]{22})$/.exec(path);
  if (unsub && (req.method === 'GET' || req.method === 'POST')) {
    // GET shows a confirm button (link scanners must not unsubscribe people); POST performs it (RFC 8058 one-click).
    const digest = staging ? 'digest' : 'weekly digest';
    if (req.method === 'GET') return emailPage(200, pages.unsubscribeConfirm(path, digest));
    try {
      const r = await db.rpc<string>('unsubscribe', { p_token: unsub[1] });
      if (r !== 'unsubscribed' && r !== 'invalid') throw new DbError('Invalid unsubscribe receipt');
    } catch { return emailPage(503, pages.message('Something went wrong.', 'Please try again shortly.')); }
    return emailPage(200, pages.message('Unsubscribe request received', `The ${digest} will stop for any subscription linked to this request.`));
  }

  // ------------------------------------------------------------------ calendar feed
  const cal = /^\/cal\/([A-Za-z0-9_-]{22})\.ics$/.exec(path);
  if (cal && req.method === 'GET') {
    try {
      const rows = await db.rpc<Array<{ title: string; label: string; deadline_at: string | null; deadline_tz: string; url: string }>>('calendar_feed', { p_token: cal[1] });
      return new Response(buildIcs(rows, env.SITE_ORIGIN), { status: 200, headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, no-store' } });
    } catch { return new Response('temporarily unavailable', { status: 503 }); }
  }

  // ------------------------------------------------------------------ Paystack webhook
  if (req.method === 'POST' && path === '/webhooks/paystack') {
    const raw = await req.text();
    if (raw.length > 64_000) return err(413, 'invalid_body', 'Body too large.');
    const sig = req.headers.get('x-paystack-signature') ?? '';
    if (!(await verifyPaystack(raw, sig, env.PAYSTACK_SECRET))) return err(401, 'bad_signature', 'Signature check failed.');
    let evt: { event?: string; data?: { reference?: unknown; amount?: unknown; currency?: unknown; metadata?: { campaign_id?: unknown } } };
    try { evt = JSON.parse(raw); } catch { return err(400, 'invalid_body', 'Not JSON.'); }
    if (!evt || typeof evt !== 'object' || evt.event !== 'charge.success') return json(200, { ignored: true });
    const d = evt.data;
    const reference = typeof d?.reference === 'string' && PAYSTACK_REF.test(d.reference) ? d.reference : null;
    if (!reference) return json(200, { ignored: 'reference' });                    // signed but malformed: acknowledge, do not retry forever
    if (d?.currency !== 'NGN') return json(200, { ignored: 'currency' });          // amounts are treated as naira; never activate on another currency (LOG-19)
    const kobo = d.amount;
    if (typeof kobo !== 'number' || !Number.isFinite(kobo) || kobo <= 0) return json(200, { ignored: 'amount' });
    // an unknown or malformed campaign id still records the payment (evidence of money received) but cannot activate anything
    const cid = d.metadata?.campaign_id;
    const campaign = typeof cid === 'string' && UUID.test(cid) ? cid : null;
    try {
      await db.rpc('record_payment', { p_reference: reference, p_campaign: campaign, p_amount: Math.floor(kobo / 100), p_raw: evt });   // Paystack amounts are in kobo
    } catch { return err(503, 'unavailable', 'Could not record the payment right now.'); }   // transient: Paystack retries; recording is idempotent
    return json(200, { ok: true, campaign: campaign !== null });
  }

  // ------------------------------------------------------------------ email provider events (bounces, complaints, unsubscribes)
  if (req.method === 'POST' && path === '/webhooks/email') {
    // Provider secrets belong in headers so they stay out of request URLs (SEC-13).
    const bearer = /^Bearer (\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1];
    const presented = req.headers.get('X-Webhook-Key') ?? bearer ?? '';
    const secret = env.EMAIL_WEBHOOK_SECRET ?? '';
    if (url.searchParams.has('key') || !secret.trim() || !timingSafeEqual(presented, secret)) return err(401, 'bad_key', 'Unknown caller.');
    const body = await readJson(req, 64_000);
    if (!isJsonObject(body) && !Array.isArray(body)) return err(400, 'invalid_body', 'Expected an event object or array.');
    const events: unknown[] = Array.isArray(body) ? body : Array.isArray(body.events) ? body.events : [body];
    const records: Array<{ email: string; eventAt: string } | { email: string; reason: string }> = [];
    const now = Date.now();

    for (const event of events) {
      if (!isJsonObject(event) || typeof event.event !== 'string') continue;
      if (event.event === 'unsubscribed') {
        const email = str(event.email, 254)?.toLowerCase();
        const eventAt = emailEventTime(event, now);
        if (!email || !EMAIL.test(email) || !eventAt) return err(400, 'invalid_event', 'Expected a valid unsubscribe email and event timestamp.');
        records.push({ email, eventAt });
        continue;
      }

      // Hard bounces, spam complaints and invalid addresses suppress all but P0 confirmations.
      const reason = EMAIL_SUPPRESSION_REASONS.get(event.event);
      if (reason && typeof event.email === 'string' && EMAIL.test(event.email)) records.push({ email: event.email, reason });
    }

    let suppressed = 0, unsubscribed = 0;
    try {
      for (const record of records) {
        if ('eventAt' in record) {
          await db.rpc<boolean>('record_email_unsubscribe', { p_email: record.email, p_event_at: record.eventAt });
          unsubscribed++;
        } else {
          await db.rpc('record_bounce', { p_email: record.email, p_reason: record.reason });
          suppressed++;
        }
      }
    } catch {
      // Both operations are idempotent when Brevo retries the batch.
      return err(503, 'unavailable', 'Could not record the event right now.');
    }
    return json(200, unsubscribed ? { suppressed, unsubscribed } : { suppressed });
  }

  return html(404, pages.notFound());
}

/** Constant-time string comparison (avoids leaking the secret through response timing). */
export function timingSafeEqual(a: string, b: string): boolean {
  if (!b) return false;
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i % x.length] ?? 0) ^ (y[i % y.length] ?? 0);
  return diff === 0;
}

/** Paystack signs the raw body with HMAC-SHA512 using the secret key (header x-paystack-signature, hex). */
export async function verifyPaystack(raw: string, signatureHex: string, secret: string): Promise<boolean> {
  if (!/^[0-9a-f]{128}$/i.test(signatureHex)) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['verify']);
  const sig = new Uint8Array(signatureHex.match(/../g)!.map((h) => parseInt(h, 16)));
  return crypto.subtle.verify('HMAC', key, sig, new TextEncoder().encode(raw));   // constant-time comparison
}

export default {
  fetch: (req: Request, env: Env) => handle(req, env),
  scheduled: async (_event: unknown, env: Env) => {
    const { SUPABASE_URL, SUPABASE_ANON_KEY, SOURCE_COLLECTOR_EMAIL, SOURCE_COLLECTOR_PASSWORD, SOURCE_FEED_URLS } = env;
    await runSourceCollector({ SUPABASE_URL, SUPABASE_ANON_KEY, SOURCE_COLLECTOR_EMAIL, SOURCE_COLLECTOR_PASSWORD, SOURCE_FEED_URLS });
  },
};
export { sha256Hex };
