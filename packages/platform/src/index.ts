// Edge/platform helpers: click tokens, provenance IDs, privacy-preserving hashes, user-agent classes,
// and the /go redirect decision. Uses Web Crypto (available in Cloudflare Workers and Node 20+).
// Spec: docs/01-runtime.md, docs/03-api.md (/go), v3 §7.4 and §9.

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** 128-bit random token, base64url (22 chars). Used for click tokens, calendar tokens, confirm/unsubscribe tokens. */
export function randomToken(): string {
  const b = new Uint8Array(16); crypto.getRandomValues(b); return b64url(b);
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function hmac(key: string, msg: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}

/** Daily-rotating pseudonymous IP hash: same visitor/day links, nothing links across days or to the raw IP. */
export async function ipHash(ip: string, dailySecret: string, isoDate: string): Promise<string> {
  return b64url((await hmac(dailySecret + ':' + isoDate, ip)).slice(0, 12));
}

/** The parts of a client address the click ledger keys on, before hashing: `src` is the address (IPv6: its /64, because one
 *  subscriber holds a whole /64 and can rotate inside it), `net` is the wider network (IPv4 /24, IPv6 /48). SEC-47. */
export function ipKeys(ip: string): { src: string; net: string } {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) return { src: ip, net: `v4/24:${v4[1]}.${v4[2]}.${v4[3]}` };
  if (ip.includes(':')) {
    const v4tail = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);          // ::ffff:1.2.3.4 style: treat as the IPv4 address
    if (v4tail && /^::ffff:$/i.test(v4tail[1])) return ipKeys(v4tail[2]);
    const [head, tail = ''] = ip.toLowerCase().split('::');
    const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
    const groups = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
    if (groups.length === 8 && groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) {
      const g = groups.map((x) => x.padStart(4, '0'));
      return { src: `v6/64:${g.slice(0, 4).join(':')}`, net: `v6/48:${g.slice(0, 3).join(':')}` };
    }
  }
  return { src: `raw:${ip.slice(0, 64)}`, net: 'raw' };
}

/** Signature that binds a sponsor placement id to its cycle (SEC-48). Sponsored links carry `?p=<id>.<sig>`; the Worker attributes
 *  clicks to a placement only when the signature verifies. */
export async function placementSig(secret: string, cycleId: string, placementId: number | string): Promise<string> {
  return b64url((await hmac(secret, `placement:${cycleId.toLowerCase()}:${placementId}`)).slice(0, 12));
}
/** Parses and verifies a `p` query value. Returns the placement id, or null for anything unsigned, malformed or forged. */
export async function verifyPlacement(secret: string | undefined, cycleId: string, p: string | null): Promise<number | null> {
  const m = /^([0-9]{1,12})\.([A-Za-z0-9_-]{16})$/.exec(p ?? '');
  if (!m || !secret) return null;
  const want = await placementSig(secret, cycleId, m[1]);
  let diff = want.length ^ m[2].length;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (m[2].charCodeAt(i) || 0);
  return diff === 0 ? Number(m[1]) : null;
}

/** For links typed by editors (SEC-32): percent-encodes raw spaces in the path and query and converts a Unicode host to punycode, so a
 *  genuine official link passes the plain-https rules. Everything else stays strict: returns null (refuse) for non-https, userinfo, a
 *  port, backslashes, control characters, IP literals, and hosts that are not plain names after conversion. */
export function canonicalLink(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!/^https:\/\//i.test(t) || /[\\\u0000-\u0008\u000a-\u001f\u007f-\u009f]/.test(t) || t.includes('\t')) return null;
  const m = /^https:\/\/([^/?#]*)(.*)$/is.exec(t);
  if (!m || m[1].includes('@') || m[1].includes(':') || m[1].includes('%') || m[1].includes(' ')) return null;
  let u: URL;
  try { u = new URL('https://' + m[1] + m[2].replace(/ /g, '%20')); } catch { return null; }
  if (u.username || u.password || u.port !== '' || normaliseHost(u.hostname) !== u.hostname || !u.hostname.includes('.') || /^[0-9.]+$/.test(u.hostname)) return null;
  return u.href.length > 2000 ? null : u.href;
}

/** Provenance ID for API clients (ADR-16): lets a republished dataset be attributed to a key without fake records. */
export async function provenanceRef(clientId: string, cycleId: string, secret: string): Promise<string> {
  return 'gb_' + b64url((await hmac(secret, clientId + ':' + cycleId)).slice(0, 9));
}

/** Deterministic unsubscribe token for an email list address (22 chars). The Worker passes it to subscribe_request
 *  (which stores only its hash); the dispatcher recomputes it at send time to build the /u/{token} link.
 *  Rotating UNSUBSCRIBE_SECRET breaks old links: the /u page then falls back to the "enter your email" form. */
export async function unsubscribeToken(email: string, secret: string): Promise<string> {
  return b64url((await hmac(secret, 'unsub:' + email.trim().toLowerCase())).slice(0, 16));
}

export type UaClass = 'browser' | 'bot' | 'scanner' | 'preview';
const SCANNER = /(safelinks|barracuda|mimecast|proofpoint|symantec|forcepoint|trendmicro|microsoft office|outlook-ios-linkscanner|google-safety|bitdefender|zscaler|urlscan|netcraft|sophos|trustwave|paloalto)/i;
const PREVIEW = /(whatsapp|telegrambot|facebookexternalhit|twitterbot|slackbot|linkedinbot|discordbot|skypeuripreview|applebot)/i;
// "bot" counts only as a word-ish token (Googlebot, bingbot/2.0, AhrefsBot, "bot;" ...), never inside a brand or model name.
const BOT = /(?:\bbot\b|bot(?=\s*[\/;)+\-]|\s*$)|crawler|spider|curl\/|\bcurl\b|wget|python-requests|python-urllib|httpclient|headless|phantom|go-http-client|okhttp-bot|libwww|java\/\d)/i;

/** Phone makers whose names or models legitimately contain "bot" (CUBOT, ...). Matched only inside the Android device segment. */
const ANDROID_DEVICE = /\((Linux;\s*(?:U;\s*)?Android\s[\d.]+;)\s*([^)]*)\)/i;
/** Removes the Android device/model segment ("CUBOT P50 Build/...") so a brand name cannot be read as a crawler token. */
function withoutDeviceModel(ua: string): string {
  return ua.replace(ANDROID_DEVICE, '($1 device)');
}

/** Coarse user-agent class used to filter non-human clicks (v3 §9). Order matters: previews look like bots.
 *  Honest limit: scanners that present a real browser user agent cannot be told apart and count as browsers. */
export function classifyUserAgent(ua: string | null | undefined): UaClass {
  const s = ua ?? '';
  if (!s.trim()) return 'bot';
  if (SCANNER.test(s)) return 'scanner';
  if (PREVIEW.test(s)) return 'preview';
  if (BOT.test(withoutDeviceModel(s))) return 'bot';
  return 'browser';
}

/** Like classifyUserAgent, but also treats browser prefetch/prerender requests as non-human (they are not a person clicking).
 *  Returns 'preview' for prefetch so the existing go_resolve ua_class vocabulary is unchanged. */
export function classifyRequest(ua: string | null | undefined, headers?: { get(name: string): string | null }): UaClass {
  const base = classifyUserAgent(ua);
  if (base !== 'browser' || !headers) return base;
  const purpose = `${headers.get('Sec-Purpose') ?? ''} ${headers.get('Purpose') ?? ''} ${headers.get('X-Purpose') ?? ''} ${headers.get('X-Moz') ?? ''}`.toLowerCase();
  if (/prefetch|prerender|preview/.test(purpose)) return 'preview';
  return base;
}

// ---------------------------------------------------------------- redirect target safety (GB-F-011, SEC-02)
export interface ApprovedHosts {
  /** The organisation's own domain: the target host may equal it or its www. twin. Other subdomains are NOT trusted (SEC-44). */
  orgDomain?: string | null;
  /** Hosts explicitly trusted for this listing (exact match only): the organisation's admin-listed subdomains and the host of an
   *  admin-approved link. Returned by go_resolve as allowed_domains. */
  allowedHosts?: readonly string[] | null;
}
export type SafeTarget = { ok: true; href: string; host: string } | { ok: false; reason: string };

/** Normalise a configured domain: trim, lowercase, strip ONE trailing dot. Returns null for anything that is not a plain ASCII hostname. */
export function normaliseHost(h: unknown): string | null {
  if (typeof h !== 'string') return null;
  const s = h.trim().toLowerCase().replace(/\.$/, '');
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(s) ? s : null;
}

/**
 * Independent re-check of a redirect target, using the WHATWG URL parser that browsers use (not the database's regex).
 * Refuses unless: scheme https, no userinfo, no port, no backslash/whitespace/control characters, no percent-escapes or
 * trailing dot in the host, the parsed host equals the host as written (no parser differential, no IDN rewriting),
 * and that host is the approved organisation domain (or its www. twin) or an explicitly allowed host. A subdomain of the domain is
 * trusted only when it is in allowedHosts (SEC-44).
 */
export function safeTarget(input: unknown, approved: ApprovedHosts): SafeTarget {
  if (typeof input !== 'string' || input.length === 0 || input.length > 2048) return { ok: false, reason: 'missing or oversized url' };
  const raw = input.replace(/ /g, '%20');   // SEC-32: a raw space in a path or query is encoded as a browser does; one in the host leaves a '%' there and is refused below
  if (/[\\\s\u0000-\u001f\u007f-\u009f]/.test(raw)) return { ok: false, reason: 'backslash, whitespace or control character in url' };
  const m = /^https:\/\/([^/?#]*)/.exec(raw);
  if (!m) return { ok: false, reason: 'not an https url' };
  const authority = m[1];
  if (authority.includes('@')) return { ok: false, reason: 'userinfo in url' };
  if (authority.includes(':')) return { ok: false, reason: 'port or ipv6 host in url' };
  if (authority.includes('%')) return { ok: false, reason: 'percent-escape in host' };
  if (authority.endsWith('.') || authority === '') return { ok: false, reason: 'empty host or trailing dot' };
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, reason: 'unparseable url' }; }
  if (u.protocol !== 'https:') return { ok: false, reason: 'not an https url' };
  if (u.username || u.password) return { ok: false, reason: 'userinfo in url' };
  if (u.port !== '') return { ok: false, reason: 'non-default port' };
  const host = u.hostname;
  // SEC-32: a Unicode host is accepted only as the punycode the parser produces, and still only when that punycode host is approved;
  // any other difference between the host as written and the parsed host is a parser differential and is refused
  const unicodeHost = /[^\u0000-\u007f]/.test(authority);
  if (!unicodeHost && host !== authority.toLowerCase()) return { ok: false, reason: 'host changes when parsed (non-canonical)' };
  if (normaliseHost(host) !== host) return { ok: false, reason: 'host is not a plain ascii hostname' };
  const org = normaliseHost(approved.orgDomain ?? null);
  const allowed = (approved.allowedHosts ?? []).map(normaliseHost).filter((h): h is string => h !== null);
  const ok = (org !== null && (host === org || host === 'www.' + org || 'www.' + host === org)) || allowed.includes(host);
  if (!ok) return { ok: false, reason: 'host is not the approved host' };
  return { ok: true, href: u.href, host };
}

// ---------------------------------------------------------------- /go decision (ADR-14), fail closed
export interface GoState {
  dbReachable: boolean; found?: boolean; status?: string; blocklisted?: boolean; allowed?: boolean;
  riskScore?: number; publishedHoursAgo?: number;
  /** The approved target and the hosts it must match, as returned by the database (latest approved snapshot). */
  url?: string | null; approved?: ApprovedHosts;
}
export type GoAction = 'redirect' | 'interstitial' | 'blocked' | 'closed' | 'not_found';

export function decideRedirect(s: GoState): { action: GoAction; reason: string } {
  if (s.blocklisted) return { action: 'blocked', reason: 'listing withdrawn or unsafe' };
  if (!s.dbReachable) return { action: 'interstitial', reason: 'status could not be verified right now' };
  if (s.found === false) return { action: 'not_found', reason: 'unknown listing' };
  if (s.allowed === false) return { action: 'blocked', reason: 'destination not on allowlist' };
  if (s.status === 'withdrawn' || s.status === 'quarantined') return { action: 'blocked', reason: `listing ${s.status}` };
  if (s.status === 'closed' || s.status === 'archived') return { action: 'closed', reason: 'applications closed' };
  if (s.status !== 'published') return { action: 'blocked', reason: 'listing not published' };
  // independent re-parse (GB-F-011): the redirect, and the link shown on an interstitial, must pass safeTarget; otherwise fail closed
  const t = safeTarget(s.url, s.approved ?? {});
  if (!t.ok) return { action: 'blocked', reason: `destination failed the safety check (${t.reason})` };
  if ((s.riskScore ?? 0) >= 20 && (s.publishedHoursAgo ?? 999) < 72) return { action: 'interstitial', reason: 'recently published, elevated risk' };
  return { action: 'redirect', reason: 'ok' };
}
