// Build-time and post-deploy scripts. Pure logic is exported and tested (scripts/test); I/O is injected.
import { isOpen } from '../packages/catalogue/src/display.ts';
import type { PublicDoc } from '../packages/catalogue/src/index.ts';
import { cyclePath } from '../packages/catalogue/src/routes.ts';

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

/** Precise markers of fictional test data (invariant I14). Never generic words: "fixture" is a normal English word (a sports fixture list). */
const FIXTURE_TOKEN = /GRANTBASE-FIXTURE|\[TEST FIXTURE\]/;
/** The literal "(TEST)" tag the fixtures put on organisation / programme names (case-sensitive). */
const TEST_NAME_TAG = /\(TEST\)/;
const RESERVED_HOST = /(^|\.)(example\.(com|org|net)|example|test|invalid|localhost)$/i;
/** Fields that hold a URL (a reserved test domain is looked for ONLY in these, not in free text that merely mentions a domain). */
const URL_KEY = /(^|_)(url|href|link)$/i;

function* strings(v: unknown, path = '', key = ''): Generator<[string, string, string]> {
  if (typeof v === 'string') yield [path, v, key];
  else if (Array.isArray(v)) for (let i = 0; i < v.length; i++) yield* strings(v[i], `${path}[${i}]`, key);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) yield* strings(x, path ? `${path}.${k}` : k, k);
}
const hostOf = (u: string) => { try { return new URL(u).hostname; } catch { return null; } };

export interface CatalogueScreen {
  /** Rows that may be published. */
  rows: CatalogueRow[];
  /** Whole-build failures: fixture rows (I14), an empty or collapsed catalogue. */
  errors: string[];
  /** Rows left out of this build (reported, not fatal): one bad row never freezes every other listing. */
  excluded: { slug: string; reasons: string[] }[];
}

/** Screens the fetched catalogue. A row with an ordinary defect (bad slug, non-https link, missing hash, a repeated cycle) is EXCLUDED and
 *  reported; only fixture rows (I14) and a catalogue that is empty or collapsed fail the whole build. `<`, `</script` and `<!--` in text
 *  are not defects: every raw script context on the site goes through safeJson (packages/catalogue/src/web.ts; test in scripts/test). */
export function screenCatalogue(rows: CatalogueRow[], previousCount: number | null, opts: CatalogueOptions = {}): CatalogueScreen {
  const errors: string[] = [], excluded: CatalogueScreen['excluded'] = [], kept: CatalogueRow[] = [];
  const ids = new Set<string>();
  const now = new Date().toISOString();
  for (const r of rows) {
    const d = r.doc;
    const who = d.programme_slug;
    const bad: string[] = [];
    try { cyclePath(d); } catch { bad.push(`bad slug or cycle id on ${who}`); }
    if (!isOpen(d, now)) bad.push('not currently open');
    if (!/^https:\/\//.test(d.official_url)) bad.push(`non-https official_url on ${who}`);
    if (!/^[0-9a-f]{64}$/.test(r.snapshot_hash)) bad.push(`missing hash on ${who}`);
    // a programme may legitimately have two open cycles (recurring: biannual); only the same cycle twice is an error
    if (d.cycle_id) { if (ids.has(d.cycle_id)) bad.push(`cycle ${d.cycle_id} appears twice`); else ids.add(d.cycle_id); }
    let sawFixture = 'fixture_marker' in (d as object);
    for (const name of [d.org_name, d.programme_name]) if (typeof name === 'string' && TEST_NAME_TAG.test(name)) sawFixture = true;
    for (const [, text, key] of strings(r)) {
      if (FIXTURE_TOKEN.test(text)) sawFixture = true;
      if (URL_KEY.test(key)) { const h = /^https?:\/\//i.test(text) ? hostOf(text) : null; if (h && RESERVED_HOST.test(h)) sawFixture = true; }
    }
    if (sawFixture) errors.push(`fixture or reserved-domain test data in ${who} (invariant I14: fictional rows must never reach production)`);
    if (bad.length) excluded.push({ slug: who, reasons: bad }); else kept.push(r);
  }
  if (kept.length === 0 && !opts.allowEmpty) errors.push(rows.length === 0
    ? 'catalogue is empty; refusing to publish an empty site (set ALLOW_EMPTY_CATALOGUE=1 only if that is intended)'
    : `every one of ${rows.length} rows was excluded; refusing to publish an empty site (see the excluded list)`);
  const ratio = opts.shrinkRatio ?? 0.4, minPrev = opts.minPrevious ?? 10;
  if (!opts.allowShrink && previousCount !== null && previousCount >= minPrev && kept.length < previousCount * ratio)
    errors.push(`catalogue shrank from ${previousCount} to ${kept.length} (below ${Math.round(ratio * 100)}%); set ALLOW_SHRINK=1 to accept a deliberate drop`);
  return { rows: kept, errors, excluded };
}

/** Strict form: every problem, excluded rows included, as one error list (used by guards that want any defect to fail). The build uses screenCatalogue. */
export function checkCatalogue(rows: CatalogueRow[], previousCount: number | null, opts: CatalogueOptions = {}): string[] {
  const s = screenCatalogue(rows, previousCount, opts);
  return [...s.errors, ...s.excluded.flatMap((e) => e.reasons)];
}

export * from '../packages/catalogue/src/verify.ts';

// A deployment with no pending publications must still serve this build.
export async function verifyBuild(expected: { count: number; built_at: string }, read: () => Promise<unknown>,
  sleep: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 10_000))) {
  if (!Number.isSafeInteger(expected?.count) || expected.count < 0 || !Number.isFinite(Date.parse(expected.built_at)))
    throw new Error('Invalid build metadata');
  for (let attempt = 0; attempt < 12; attempt++) {
    if (attempt) await sleep();
    const actual = await read().catch(() => null);
    if (actual && typeof actual === 'object' && 'count' in actual && 'built_at' in actual
      && actual.count === expected.count && actual.built_at === expected.built_at) return;
  }
  throw new Error('Live catalogue metadata does not match this build');
}
