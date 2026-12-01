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
const SCANNER = /(safelinks|barracuda|mimecast|proofpoint|symantec|forcepoint|trendmicro|microsoft office|outlook-ios-linkscanner|google-safety|bitdefender)/i;
const PREVIEW = /(whatsapp|telegrambot|facebookexternalhit|twitterbot|slackbot|linkedinbot|discordbot|skypeuripreview|applebot)/i;
const BOT = /(bot|crawler|spider|curl|wget|python-requests|httpclient|headless|phantom|go-http-client)/i;

/** Coarse user-agent class used to filter non-human clicks (v3 §9). Order matters: previews look like bots. */
export function classifyUserAgent(ua: string | null | undefined): UaClass {
  const s = ua ?? '';
  if (!s) return 'bot';
  if (SCANNER.test(s)) return 'scanner';
  if (PREVIEW.test(s)) return 'preview';
  if (BOT.test(s)) return 'bot';
  return 'browser';
}

// ---------------------------------------------------------------- /go decision (ADR-14), fail closed
export interface GoState {
  dbReachable: boolean; found?: boolean; status?: string; blocklisted?: boolean; allowed?: boolean;
  riskScore?: number; publishedHoursAgo?: number;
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
  if ((s.riskScore ?? 0) >= 20 && (s.publishedHoursAgo ?? 999) < 72) return { action: 'interstitial', reason: 'recently published, elevated risk' };
  return { action: 'redirect', reason: 'ok' };
}
