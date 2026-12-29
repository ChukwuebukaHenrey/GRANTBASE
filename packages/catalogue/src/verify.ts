import { deadlineText } from './display.ts';
import { freeToApply, type PublicDoc } from './index.ts';
import { sha256Hex } from '../../platform/src/index.ts';

type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

/** Reads the version markers every /p/{slug} page carries: <meta name="gb-version"> and <meta name="gb-hash">. */
export function readVersionMeta(html: string): { version: number | null; hash: string | null } {
  const v = /<meta\s+name="gb-version"\s+content="(\d+)"/.exec(html);
  const h = /<meta\s+name="gb-hash"\s+content="([0-9a-f]{64})"/.exec(html);
  return { version: v ? Number(v[1]) : null, hash: h ? h[1] : null };
}

// ---------------------------------------------------------------- post-deploy verification (LOG-21)
/** The facts a reader relies on, in canonical form. Hashed from BOTH the approved snapshot and the live HTML, so the comparison
 *  proves what the page shows, not that the build saw the row (the gb-hash meta is an echo and is no longer trusted). */
export interface Facts { version: number | null; name: string | null; deadline: string | null; official_url: string | null; free: boolean | null }
const iso = (v: unknown) => { if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v; const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isNaN(t) ? null : new Date(t).toISOString(); };

export function approvedFacts(doc: Record<string, unknown>, version: number): Facts {
  return { version, name: (doc.programme_name as string) ?? null, deadline: iso(doc.deadline_at ?? doc.deadline_on),
    official_url: doc.org_name ? ((doc.official_url as string) ?? null) : null, free: freeToApply(doc) };
}
export function liveFacts(html: string): Facts {
  const meta = readVersionMeta(html);
  let ld: Record<string, unknown> | null = null;
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1]); if (j && typeof j === 'object' && !Array.isArray(j)) { ld = j as Record<string, unknown>; break; } } catch { /* malformed block: treated as absent */ }
  }
  const org = ld?.organizer as { url?: unknown } | undefined;
  return { version: meta.version, name: typeof ld?.name === 'string' ? ld.name : null, deadline: iso(ld?.endDate),
    official_url: typeof org?.url === 'string' ? org.url : null, free: typeof ld?.isAccessibleForFree === 'boolean' ? ld.isAccessibleForFree : null };
}
export const factsHash = (f: Facts) => sha256Hex(JSON.stringify([f.version, f.name, f.deadline, f.official_url, f.free]));

const decode = (s: string) => s.replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&#39;',"'")
    .replaceAll('&#x27;',"'").replaceAll('&quot;','"').replaceAll('&amp;','&').trim();

// Intake pages carry an eligibility annotation and a cost that may be
// unknown. JSON-LD alone does not distinguish the amounts of two paid fees.
function visibleFactsMatch(html: string, doc: Record<string, unknown>, gated: boolean): boolean {
  if (!('eligibility_summary' in doc)) return true;
  const text = (re: RegExp) => decode(re.exec(html)?.[1] ?? '');
  const free = freeToApply(doc);
  if (text(/<h1\b[^>]*>([^<]+)<\/h1>/) !== doc.programme_name ||
      text(/<p class="sub"[^>]*>([^<]+)<\/p>/) !== doc.label + ' · ' + doc.org_name ||
      text(/<p class="summary"[^>]*>([^<]+)<\/p>/) !== doc.summary ||
      text(/<p class="eligibility-summary"[^>]*>([^<]+)<\/p>/) !== doc.eligibility_summary ||
      text(/<p class="award"[^>]*>\s*<strong\b[^>]*>[^<]*<\/strong>([^<]+)<\/p>/) !== doc.benefit ||
      text(/<p class="cutoff"[^>]*>\s*<span\b[^>]*>[^<]*<\/span>([^<]+)<\/p>/) !== deadlineText(doc as unknown as PublicDoc) ||
      /<span class="badge"[^>]*>Free to apply<\/span>/.test(html) !== (free === true) ||
      /<span class="badge danger"[^>]*>Application fee<\/span>/.test(html) !== (free === false)) return false;
  const cost = text(/<p class="decision-cost"[^>]*>\s*<strong\b[^>]*>[^<]*<\/strong>([^<]+)<\/p>/);
  if (cost !== (doc.fee_note ?? '')) return false;
  const action = text(/<a class="btn has-icon cta"[^>]*\bhref="([^"]+)"/);
  if (gated) {
    return action === '#fee-requirements' &&
      text(/<div class="fee-review"[^>]*>[\s\S]*?<a href="([^"]+)"[^>]*data-apply-outbound/) === doc.official_url;
  }
  return action === '/go/' + doc.cycle_id + '?s=web';
}

// A stale template can serve correct JSON-LD and still omit the instructions.
// Compare the rendered step text and destinations in order, independent of
// Astro's generated scope attributes and the database hash in the head.
function guideMatches(html: string, doc: Record<string, unknown>): boolean {
  if (!doc.application_guide) return !('eligibility_summary' in doc);
  const guide = doc.application_guide as { route: string; summary: string; watchOut: string; steps?: { text: string; url: string; source: string }[] };
  if (!Array.isArray(guide.steps) || guide.steps.length < 2) return false;
  const section = /<section\b[^>]*\bid="how-to-apply"[^>]*>([\s\S]*?)<\/section>/.exec(html)?.[1] ?? '';
  const steps = [...section.matchAll(/<p class="step-text"[^>]*>([^<]+)<\/p>/g)];
  const links = [...section.matchAll(/<a class="step-source"[^>]*\bhref="([^"]+)"[^>]*>([^<]+)<\/a>/g)];
  // Staging restricts paid notices to the fee review and one verified
  // organiser link. Its source labels remain visible but aren't links.
  const gated = doc.fee_required === true && html.includes('id="fee-requirements"');
  const labels = [...section.matchAll(/<span class="step-source"[^>]*>([^<]+)<\/span>/g)];
  const route = /<p class="route"[^>]*>[\s\S]*?<\/svg>([^<]+)<\/p>/.exec(section);
  const summary = /<p class="guide-summary"[^>]*>([^<]+)<\/p>/.exec(section);
  const note = /<div class="guide-note"[^>]*>[\s\S]*?<p\b[^>]*>([^<]+)<\/p>/.exec(section);
  if (!route || !summary || !note || decode(route[1]) !== guide.route ||
      decode(summary[1]) !== guide.summary || decode(note[1]) !== guide.watchOut) return false;
  if (steps.length !== guide.steps.length || links.length !== (gated ? 0 : steps.length) ||
      labels.length !== (gated ? steps.length : 0) || !visibleFactsMatch(html, doc, gated)) return false;
  return guide.steps.every((s,i) => decode(steps[i][1]) === s.text &&
    (gated ? s.url === doc.official_url : decode(links[i][1]) === s.url) &&
    decode(gated ? labels[i][1] : links[i][2]) === 'Source · ' + s.source);
}

export interface VerifyOptions {
  /** Loads the approved snapshot document for a version (service-key read of publication_version.snapshot). */
  loadApproved: (versionId: number) => Promise<Record<string, unknown> | null>;
  timeoutMs?: number; intervalMs?: number;
  sleep?: (ms: number) => Promise<void>; now?: () => number;
}
export type VerifyResult = { version: number; slug: string; outcome: string };

/** Post-deploy verification. Polls until each pending version is served (or the timeout passes). A version that shows the right
 *  version number but different facts is a 'mismatch' (recorded in the DB); one that never goes live is 'not live' and fails the job. */
export async function verifyDeploy(rpc: Rpc, fetchPage: (slug: string) => Promise<string | null>, opts: VerifyOptions): Promise<VerifyResult[]> {
  const timeout = opts.timeoutMs ?? 600_000, interval = opts.intervalMs ?? 15_000;
  if (!Number.isFinite(timeout) || timeout < 0 || !Number.isFinite(interval) || interval <= 0)
    throw new Error('Invalid deployment verification timeout');
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))), now = opts.now ?? Date.now;
  const pending = (await rpc('pending_versions', {})) as Array<{ version_id: number; programme_slug: string; snapshot_hash: string }>;
  if (!Array.isArray(pending) || new Set(pending.map(p => p.version_id)).size !== pending.length)
    throw new Error('Malformed deployment verification queue');
  const done = new Map<number, VerifyResult>();
  const last = new Map<number, string>();
  const deadline = now() + timeout;
  for (;;) {
    for (const p of pending) {
      if (done.has(p.version_id)) continue;
      const html = await fetchPage(p.programme_slug).catch(() => null);
      const live = html ? liveFacts(html) : null;
      if (!html || !live || live.version !== p.version_id) { last.set(p.version_id, `page shows ${live?.version ?? 'nothing'}`); continue; }
      const doc = await opts.loadApproved(p.version_id);
      if (!doc) { done.set(p.version_id, { version: p.version_id, slug: p.programme_slug, outcome: 'unverifiable (approved snapshot not readable)' }); continue; }
      const liveHash = await factsHash(live);
      const same = liveHash === (await factsHash(approvedFacts(doc, p.version_id))) && guideMatches(html,doc);
      // the DB compares the hash we present with snapshot_hash: present the approved hash only when the LIVE facts matched, never the page's own claim
      const outcome = (await rpc('mark_version_live', { p_version: p.version_id, p_observed_hash: same ? p.snapshot_hash : 'live-facts:' + liveHash })) as string;
      done.set(p.version_id, { version: p.version_id, slug: p.programme_slug, outcome: same ? outcome : 'mismatch' });
    }
    if (done.size === pending.length || now() >= deadline) break;
    await sleep(interval);
  }
  return pending.map((p) => done.get(p.version_id) ?? { version: p.version_id, slug: p.programme_slug, outcome: `not live after ${Math.round(timeout / 1000)}s (${last.get(p.version_id) ?? 'never fetched'})` });
}

/** Process exit code for verify-deploy: 0 all live, 2 any mismatch, 3 any version that is not live or not verifiable. */
export function verifyExitCode(results: VerifyResult[]): number {
  if (results.some((r) => r.outcome === 'mismatch')) return 2;
  return results.every((r) => r.outcome === 'live' || r.outcome === 'superseded') ? 0 : 3;
}
