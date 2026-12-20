// Distribution: priority allocation (reference model of the SQL outbox_claim) and email rendering.
// The authoritative allocation runs in Postgres (outbox_claim). This pure version documents the same
// rules, is used by the dispatcher for in-memory batches, and is tested against the same scenarios.
// Spec: docs/07-notifications.md

export type Priority = 'P0' | 'P1' | 'P2' | 'P3' | 'P4';
const RANK: Record<Priority, number> = { P0: 0, P1: 1, P2: 2, P3: 3, P4: 4 };
const MARKETING = new Set<Priority>(['P3', 'P4']);

export interface QueuedMessage { id: string; member: string; priority: Priority; dedupeKey: string; createdAt: number }
export interface Quota { remainingToday: number; reservedForP0P1: number; hourlyCap?: number }
export interface AllocState { sentKeys: Set<string>; suppressed: Set<string>; unsubscribedMarketing: Set<string> }

export function allocate(queue: QueuedMessage[], quota: Quota, state: AllocState) {
  const send: QueuedMessage[] = [], defer: QueuedMessage[] = [], drop: Array<{ id: string; reason: string }> = [];
  const seen = new Set<string>();
  const sorted = [...queue].sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.createdAt - b.createdAt);
  let remaining = Math.max(0, quota.remainingToday);
  let hourly = quota.hourlyCap ?? Infinity;
  for (const m of sorted) {
    if (state.sentKeys.has(m.dedupeKey) || seen.has(m.dedupeKey)) { drop.push({ id: m.id, reason: 'duplicate' }); continue; }
    if (state.suppressed.has(m.member) && m.priority !== 'P0') { drop.push({ id: m.id, reason: 'suppressed' }); continue; }
    if (MARKETING.has(m.priority) && state.unsubscribedMarketing.has(m.member)) { drop.push({ id: m.id, reason: 'unsubscribed' }); continue; }
    const high = m.priority === 'P0' || m.priority === 'P1';
    const usable = high ? remaining : Math.max(0, remaining - quota.reservedForP0P1);
    if (usable <= 0 || hourly <= 0) { defer.push(m); continue; }
    send.push(m); seen.add(m.dedupeKey); remaining--; hourly--;
  }
  return { send, defer, drop };
}

/** Reserve sizing rule from v3 §10: 15% of the provider's daily cap, at least 40. */
export function reserveFor(dailyCap: number): number {
  return Math.min(dailyCap, Math.max(40, Math.ceil(dailyCap * 0.15)));
}

// ---------------------------------------------------------------- email rendering
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

const EMAIL_ORIGINS = ['https://grantbase.ng', 'https://grantbase-staging.pages.dev'];
export const EMAIL_TOKEN = /^[A-Za-z0-9_-]{22}$/;

export function emailSiteOrigin(value: string): string {
  const origin = value.replace(/\/$/, '');
  if (!EMAIL_ORIGINS.includes(origin)) throw new Error('Unrecognized email site origin');
  return origin;
}

/** Minimal mustache-style renderer: {{var}} is HTML-escaped, {{{var}}} is raw (only for pre-built safe fragments).
 *  Missing variables throw, so a template can never silently ship with a blank link. */
export function render(template: string, vars: Record<string, string>, html = true): string {
  return template.replace(/\{\{\{?\s*([a-z_][a-z0-9_]*)\s*\}?\}\}/gi, (m, key: string) => {
    if (!(key in vars)) throw new Error(`template variable missing: ${key}`);
    const raw = m.startsWith('{{{');
    return html && !raw ? escapeHtml(vars[key]) : vars[key];
  });
}

/** Compliance check run on every rendered marketing email (P3/P4) before sending. */
export function marketingCompliant(htmlBody: string, headers: Record<string, string>): string[] {
  const problems: string[] = [];
  const header = headers['List-Unsubscribe'];
  const [, href, origin, token] = /^<(https:\/\/([^/<>\s]+)\/u\/([^/<>\s]+))>$/.exec(header ?? '') ?? [];
  const valid = EMAIL_ORIGINS.includes(`https://${origin}`) && EMAIL_TOKEN.test(token ?? '');
  const links = Array.from(htmlBody.matchAll(/<a\s+href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi), (m) => m[1] ?? m[2]);
  if (!valid || !links.includes(href)) problems.push('no matching unsubscribe link in body');
  if (!header) problems.push('missing List-Unsubscribe header');
  else if (!valid) problems.push('invalid List-Unsubscribe header');
  if (headers['List-Unsubscribe-Post'] !== 'List-Unsubscribe=One-Click') problems.push('missing one-click unsubscribe header');
  if (!/never charge/i.test(htmlBody)) problems.push('missing "we never charge you" line');
  return problems;
}
