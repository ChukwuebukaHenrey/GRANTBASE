// Grantbase edge Worker (Cloudflare Workers). The only server-side code on the request path.
// Holds the Supabase service key; the browser never calls service functions directly (SQL test T16a).
// Routes and contracts: docs/03-api.md and openapi.yaml. Topology: docs/01-runtime.md.
import { decideRedirect, classifyUserAgent, ipHash, randomToken, sha256Hex, unsubscribeToken } from '../../../packages/platform/src/index.ts';
import { pages } from './pages.ts';
import { buildIcs } from './ics.ts';

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_KEY: string;     // secret; set with `wrangler secret put`
  TURNSTILE_SECRET: string;
  IP_HASH_SECRET: string;
  UNSUBSCRIBE_SECRET: string;       // shared with the dispatcher
  PAYSTACK_SECRET: string;
  EMAIL_WEBHOOK_SECRET: string;     // shared secret in the provider's webhook URL (?key=)
  SITE_ORIGIN: string;              // e.g. https://grantbase.ng
  CONSENT_TEXT_VERSION: string;     // e.g. 2026-12-v1
  RATE_LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };   // Workers rate-limit binding (approximate)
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
const err = (status: number, code: string, message: string) => json(status, { error: { code, message } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,24}$/;
const today = () => new Date().toISOString().slice(0, 10);

async function verifyTurnstile(env: Env, token: unknown, ip: string, fetcher: typeof fetch): Promise<boolean> {
  if (typeof token !== 'string' || !token) return false;
  const body = new FormData();
  body.set('secret', env.TURNSTILE_SECRET); body.set('response', token); body.set('remoteip', ip);
  const r = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  return r.ok && ((await r.json()) as { success?: boolean }).success === true;
}

async function rateLimited(env: Env, key: string): Promise<boolean> {
  if (!env.RATE_LIMITER) return false;                     // approximate abuse control only (ADR-13): never billing or security
  return !(await env.RATE_LIMITER.limit({ key })).success;
}

async function readJson(req: Request, maxBytes = 8_192): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (text.length > maxBytes) return null;
  try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null; } catch { return null; }
}
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim().length > 0 && v.length <= max ? v.trim() : null);
const optStr = (v: unknown, max: number) => (v == null || v === '' ? '' : typeof v === 'string' && v.length <= max ? v.trim() : null);

export async function handle(req: Request, env: Env, deps: { db?: Db; fetcher?: typeof fetch } = {}): Promise<Response> {
  const fetcher = deps.fetcher ?? fetch;
  const db = deps.db ?? supabaseDb(env, fetcher);
  const url = new URL(req.url);
  const ip = req.headers.get('CF-Connecting-IP') ?? '0.0.0.0';
  const path = url.pathname;

  // ------------------------------------------------------------------ GET|HEAD /go/{cycle}
  const go = /^\/go\/([0-9a-f-]{36})$/i.exec(path);
  if (go && (req.method === 'GET' || req.method === 'HEAD')) {
    const cycleId = go[1];
    if (!UUID.test(cycleId)) return html(404, pages.notFound());
    const ua = classifyUserAgent(req.headers.get('User-Agent'));
    const token = url.searchParams.get('t');
    const channel = (url.searchParams.get('s') ?? 'web').slice(0, 20);
    let state: { dbReachable: boolean; slug?: string; found?: boolean; status?: string; url?: string; blocklisted?: boolean; allowed?: boolean; risk_score?: number; published_hours_ago?: number };
    try {
      const r = await db.rpc<{ found: boolean; slug?: string; status?: string; url?: string; blocklisted?: boolean; allowed?: boolean; risk_score?: number; published_hours_ago?: number }>('go_resolve', {
        p_cycle: cycleId, p_token: token, p_ip_hash: await ipHash(ip, env.IP_HASH_SECRET, today()),
        p_ua_class: ua, p_is_head: req.method === 'HEAD', p_channel: channel,
      });
      state = { dbReachable: true, ...r };
    } catch {
      state = { dbReachable: false };
    }
    const d = decideRedirect({ dbReachable: state.dbReachable, found: state.found, status: state.status, blocklisted: state.blocklisted,
      allowed: state.allowed, riskScore: state.risk_score, publishedHoursAgo: state.published_hours_ago });
    const listing = state.slug && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(state.slug) ? `${env.SITE_ORIGIN}/p/${state.slug}` : `${env.SITE_ORIGIN}/browse`;
    switch (d.action) {
      case 'redirect': return new Response(null, { status: 302, headers: { Location: state.url as string, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
      case 'interstitial': return html(200, pages.interstitial(state.url ?? null, d.reason, listing));
      case 'closed': return html(410, pages.closed(listing));
      case 'not_found': return html(404, pages.notFound());
      default: return html(410, pages.blocked(d.reason));
    }
  }

  // ------------------------------------------------------------------ public forms (Turnstile + rate limit)
  if (req.method === 'POST' && ['/api/report', '/api/submit', '/api/subscribe', '/api/enquiry'].includes(path)) {
    if (await rateLimited(env, `${path}:${ip}`)) return err(429, 'rate_limited', 'Too many requests. Try again in a minute.');
    const body = await readJson(req);
    if (!body) return err(400, 'invalid_body', 'Send a JSON object under 8 KB.');
    if (!(await verifyTurnstile(env, body.turnstile, ip, fetcher))) return err(403, 'challenge_failed', 'Please complete the verification check.');
    try {
      if (path === '/api/report') {
        const cycle = str(body.cycle_id, 36), field = str(body.field, 20), note = optStr(body.note, 1000);
        if (!cycle || !UUID.test(cycle) || !field || !['deadline', 'link', 'eligibility', 'scam', 'other'].includes(field) || note === null)
          return err(422, 'validation', 'cycle_id (uuid), field (deadline|link|eligibility|scam|other) and an optional note (≤1000 chars) are required.');
        const r = await db.rpc<{ status: string }>('submit_report', { p_cycle: cycle, p_field: field, p_note: note,
          p_reporter_hash: await ipHash(ip, env.IP_HASH_SECRET, today()) });
        return json(r.status === 'unknown_cycle' ? 404 : 202, { status: r.status === 'unknown_cycle' ? 'not_found' : 'received' });
      }
      if (path === '/api/submit') {
        const kind = str(body.kind, 20) ?? 'public', org = str(body.org_name, 160), official = str(body.official_url, 500),
          email = str(body.contact_email, 254), title = str(body.title, 200), deadline = optStr(body.deadline_text, 100), notes = optStr(body.notes, 2000);
        if (!['organiser', 'ambassador', 'public'].includes(kind) || !org || !official || !/^https:\/\//.test(official) || !email || !EMAIL.test(email) || !title || deadline === null || notes === null)
          return err(422, 'validation', 'org_name, title, an https official_url and a valid contact_email are required.');
        const id = await db.rpc<number>('submit_listing', { p_kind: kind, p_org_name: org, p_official_url: official, p_contact_email: email,
          p_title: title, p_deadline_text: deadline, p_notes: notes });
        return json(202, { reference: `S-${id}` });
      }
      if (path === '/api/subscribe') {
        const email = str(body.email, 254);
        if (!email || !EMAIL.test(email) || body.consent !== true) return err(422, 'validation', 'A valid email and ticked consent are required.');
        const r = await db.rpc<{ status: string }>('subscribe_request', { p_email: email, p_purposes: ['digest_email'],
          p_text_version: env.CONSENT_TEXT_VERSION, p_ip_hash: await ipHash(ip, env.IP_HASH_SECRET, today()),
          p_confirm_token: randomToken(), p_unsubscribe_token: await unsubscribeToken(email, env.UNSUBSCRIBE_SECRET) });
        // identical response for every outcome: never reveal whether an address is subscribed or suppressed
        void r; return json(202, { status: 'check_your_email' });
      }
      // /api/enquiry
      const org = str(body.org_name, 160), name = str(body.contact_name, 120), email = str(body.contact_email, 254),
        product = str(body.product, 40), message = optStr(body.message, 2000);
      if (!org || !name || !email || !EMAIL.test(email) || !product || !['featured_event', 'sponsored_listing', 'newsletter_slot', 'board', 'other'].includes(product) || message === null)
        return err(422, 'validation', 'org_name, contact_name, contact_email and product are required.');
      const id = await db.rpc<number>('submit_enquiry', { p_org_name: org, p_contact_name: name, p_contact_email: email, p_product: product, p_message: message });
      return json(202, { reference: `E-${id}` });
    } catch {
      return err(503, 'unavailable', 'We could not save that right now. Please try again shortly.');
    }
  }

  // ------------------------------------------------------------------ email confirmation and unsubscribe
  if (req.method === 'GET' && path === '/confirm') {
    const t = url.searchParams.get('token') ?? '';
    if (!/^[A-Za-z0-9_-]{22}$/.test(t)) return html(400, pages.message('That link is not valid.', 'Request a new confirmation email from the subscribe form.'));
    try {
      const r = await db.rpc<string>('subscribe_confirm', { p_token: t });
      return r === 'active' ? html(200, pages.message('You are subscribed.', 'The weekly digest arrives on Thursdays. Grantbase never charges you.'))
                            : html(410, pages.message('This link has already been used or has expired.', 'If you are not receiving emails, subscribe again.'));
    } catch { return html(503, pages.message('Something went wrong.', 'Please try again shortly.')); }
  }
  const unsub = /^\/u\/([A-Za-z0-9_-]{22})$/.exec(path);
  if (unsub && (req.method === 'GET' || req.method === 'POST')) {
    // GET shows a confirm button (link scanners must not unsubscribe people); POST performs it (RFC 8058 one-click).
    if (req.method === 'GET') return html(200, pages.unsubscribeConfirm(path));
    try { await db.rpc<string>('unsubscribe', { p_token: unsub[1] }); } catch { return html(503, pages.message('Something went wrong.', 'Please try again shortly.')); }
    return html(200, pages.message('You have been unsubscribed.', 'You will not receive the digest any more.'));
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
    const sig = req.headers.get('x-paystack-signature') ?? '';
    if (!(await verifyPaystack(raw, sig, env.PAYSTACK_SECRET))) return err(401, 'bad_signature', 'Signature check failed.');
    let evt: { event?: string; data?: { reference?: string; amount?: number; metadata?: { campaign_id?: string } } };
    try { evt = JSON.parse(raw); } catch { return err(400, 'invalid_body', 'Not JSON.'); }
    if (evt.event !== 'charge.success' || !evt.data?.reference) return json(200, { ignored: true });
    const campaign = evt.data.metadata?.campaign_id ?? null;
    await db.rpc('record_payment', { p_reference: evt.data.reference, p_campaign: campaign,
      p_amount: Math.floor((evt.data.amount ?? 0) / 100), p_raw: evt });    // Paystack amounts are in kobo
    return json(200, { ok: true });
  }

  // ------------------------------------------------------------------ email provider events (bounces, complaints)
  if (req.method === 'POST' && path === '/webhooks/email') {
    if (!timingSafeEqual(url.searchParams.get('key') ?? '', env.EMAIL_WEBHOOK_SECRET)) return err(401, 'bad_key', 'Unknown caller.');
    const body = await readJson(req, 64_000);
    if (!body) return err(400, 'invalid_body', 'Not JSON.');
    const events = Array.isArray((body as { events?: unknown }).events) ? (body as { events: unknown[] }).events : [body];
    let n = 0;
    for (const e of events as Array<{ event?: string; email?: string }>) {
      // hard bounces, spam complaints and invalid addresses suppress the address for everything except P0 confirmations
      if (e.email && EMAIL.test(e.email) && ['hard_bounce', 'spam', 'invalid_email', 'blocked', 'complaint'].includes(String(e.event))) {
        await db.rpc('record_bounce', { p_email: e.email, p_reason: String(e.event) }); n++;
      }
    }
    return json(200, { suppressed: n });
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

export default { fetch: (req: Request, env: Env) => handle(req, env) };
export { sha256Hex };
