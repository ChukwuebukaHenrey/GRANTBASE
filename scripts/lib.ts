// Build-time and post-deploy scripts. Pure logic is exported and tested (scripts/test); I/O is injected.
import type { PublicDoc } from '../packages/catalogue/src/index.ts';
import { sha256Hex } from '../packages/platform/src/index.ts';

export interface Rpc { (fn: string, args: Record<string, unknown>): Promise<unknown> }
export const postgrest = (url: string, key: string, fetcher: typeof fetch = fetch) => ({
  rpc: (async (fn, args) => {
    const r = await fetcher(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    if (!r.ok) throw new Error(`${fn}: ${r.status}`); return r.json();
  }) as Rpc,
  select: async <T>(path: string): Promise<T> => {
    const r = await fetcher(`${url}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.json() as Promise<T>;
  },
  selectAll: <T>(path: string, pageSize = 1000) => selectAll<T>(fetcher, url, key, path, pageSize),
});

/** Reads every row of a PostgREST query with Range pages and an exact count. Throws if the pages do not add up to the reported total
 *  (a silently truncated catalogue would otherwise ship: the server's default max_rows is 1000). `path` must have a stable `order=`. */
export async function selectAll<T>(fetcher: typeof fetch, url: string, key: string, path: string, pageSize = 1000): Promise<T[]> {
  if (!/[?&]order=/.test(path)) throw new Error(`${path}: a stable order= is required for pagination`);
  const out: T[] = []; let total: number | null = null;
  for (let from = 0; ; from += pageSize) {
    const r = await fetcher(`${url}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `${from}-${from + pageSize - 1}`, 'Range-Unit': 'items', Prefer: 'count=exact' } });
    if (!r.ok && r.status !== 416) throw new Error(`${path}: ${r.status}`);
    const m = /\/(\d+|\*)$/.exec(r.headers.get('Content-Range') ?? '');
    if (!m || m[1] === '*') throw new Error(`${path}: server did not report an exact count`);
    const t = Number(m[1]);
    if (total !== null && t !== total) throw new Error(`${path}: row count changed while paging (${total} -> ${t}); rerun the build`);
    total = t;
    if (r.status === 416 || from >= t) break;
    const rows = (await r.json()) as T[];
    out.push(...rows);
    if (rows.length === 0 || from + pageSize >= t) break;
  }
  if (total === null || out.length !== total) throw new Error(`${path}: fetched ${out.length} rows but the server reports ${total}`);
  return out;
}

/** Row shape of v_public_cycle as fetched by the site build (anon key; RLS + view expose only approved snapshots). */
export interface CatalogueRow { doc: PublicDoc; snapshot_hash: string }

export interface CatalogueOptions {
  /** Explicitly allow a catalogue with zero rows (default: an empty catalogue fails the build). */
  allowEmpty?: boolean;
  /** Explicitly accept a large drop against the previous live count (seasonal archive wave, deliberate mass withdrawal). */
  allowShrink?: boolean;
  /** Fail when rows < previous * ratio (default 0.4), only when the previous count is at least `minPrevious` (default 10). */
  shrinkRatio?: number; minPrevious?: number;
}

/** Strings that mark fictional test data (invariant I14). Matched against every string in a row. */
const FIXTURE_TEXT = /\(TEST\)|\[TEST FIXTURE\]|GRANTBASE-FIXTURE|\bfixture\b|do-not-publish/i;
const RESERVED_HOST = /(^|\.)(example\.(com|org|net)|example|test|invalid|localhost)$/i;
/** Fields embedded in <script type="application/ld+json"> or inline data: a "<" there could end the script (GB-F-015). */
const SCRIPT_EMBEDDED = ['programme_name', 'summary', 'org_name', 'label', 'benefit', 'fee_note', 'official_url', 'apply_url'] as const;

function* strings(v: unknown, path = ''): Generator<[string, string]> {
  if (typeof v === 'string') yield [path, v];
  else if (Array.isArray(v)) for (let i = 0; i < v.length; i++) yield* strings(v[i], `${path}[${i}]`);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) yield* strings(x, path ? `${path}.${k}` : k);
}
const hostOf = (u: string) => { try { return new URL(u).hostname; } catch { return null; } };

/** Validates the fetched catalogue before a build is allowed to replace the live site (fail the build, keep the old site).
 *  Overrides are explicit options, set by the build from ALLOW_EMPTY_CATALOGUE=1 / ALLOW_SHRINK=1. */
export function checkCatalogue(rows: CatalogueRow[], previousCount: number | null, opts: CatalogueOptions = {}): string[] {
  const errs: string[] = [];
  if (rows.length === 0 && !opts.allowEmpty) errs.push('catalogue is empty; refusing to publish an empty site (set ALLOW_EMPTY_CATALOGUE=1 only if that is intended)');
  const ids = new Set<string>();
  for (const r of rows) {
    const d = r.doc;
    const who = d.programme_slug;
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.programme_slug)) errs.push(`bad slug ${d.programme_slug}`);
    if (!/^https:\/\//.test(d.official_url)) errs.push(`non-https official_url on ${who}`);
    if (!/^[0-9a-f]{64}$/.test(r.snapshot_hash)) errs.push(`missing hash on ${who}`);
    // a programme may legitimately have two open cycles (recurring: biannual); only the same cycle twice is an error
    if (d.cycle_id) { if (ids.has(d.cycle_id)) errs.push(`cycle ${d.cycle_id} appears twice`); ids.add(d.cycle_id); }
    for (const f of SCRIPT_EMBEDDED) { const v = (d as unknown as Record<string, unknown>)[f]; if (typeof v === 'string' && v.includes('<')) errs.push(`"<" in ${f} of ${who}`); }
    let sawFixture = false;
    for (const [path, text] of strings(r)) {
      if (/<\/script|<!--/i.test(text)) errs.push(`script-closing sequence in ${path} of ${who}`);
      if (FIXTURE_TEXT.test(text)) sawFixture = true;
      for (const u of text.match(/https?:\/\/[^\s"'<>]+/gi) ?? []) { const h = hostOf(u); if (h && RESERVED_HOST.test(h)) sawFixture = true; }
    }
    if ('fixture_marker' in (d as object) || /^fixture-/.test(d.programme_slug)) sawFixture = true;
    if (sawFixture) errs.push(`fixture or reserved-domain test data in ${who} (invariant I14: fictional rows must never reach production)`);
  }
  const ratio = opts.shrinkRatio ?? 0.4, minPrev = opts.minPrevious ?? 10;
  if (!opts.allowShrink && previousCount !== null && previousCount >= minPrev && rows.length < previousCount * ratio)
    errs.push(`catalogue shrank from ${previousCount} to ${rows.length} (below ${Math.round(ratio * 100)}%); set ALLOW_SHRINK=1 to accept a deliberate drop`);
  return errs;
}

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
const iso = (v: unknown) => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isNaN(t) ? null : new Date(t).toISOString(); };

export function approvedFacts(doc: Record<string, unknown>, version: number): Facts {
  return { version, name: (doc.programme_name as string) ?? null, deadline: iso(doc.deadline_at),
    official_url: doc.org_name ? ((doc.official_url as string) ?? null) : null, free: doc.fee_required === undefined ? null : !doc.fee_required };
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
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))), now = opts.now ?? Date.now;
  const pending = (await rpc('pending_versions', {})) as Array<{ version_id: number; programme_slug: string; snapshot_hash: string }>;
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
      const same = liveHash === (await factsHash(approvedFacts(doc, p.version_id)));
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
