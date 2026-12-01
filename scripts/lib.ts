// Build-time and post-deploy scripts. Pure logic is exported and tested (scripts/test); I/O is injected.
import type { PublicDoc } from '../packages/catalogue/src/index.ts';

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
});

/** Row shape of v_public_cycle as fetched by the site build (anon key; RLS + view expose only approved snapshots). */
export interface CatalogueRow { doc: PublicDoc; snapshot_hash: string }

/** Validates the fetched catalogue before a build is allowed to replace the live site (fail the build, keep the old site). */
export function checkCatalogue(rows: CatalogueRow[], previousCount: number | null): string[] {
  const errs: string[] = [];
  const slugs = new Set<string>();
  for (const r of rows) {
    const d = r.doc;
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.programme_slug)) errs.push(`bad slug ${d.programme_slug}`);
    if (!/^https:\/\//.test(d.official_url)) errs.push(`non-https official_url on ${d.programme_slug}`);
    if (!/^[0-9a-f]{64}$/.test(r.snapshot_hash)) errs.push(`missing hash on ${d.programme_slug}`);
    if (d.status === 'published') {
      if (slugs.has(d.programme_slug)) errs.push(`two published cycles share slug ${d.programme_slug}`);
      slugs.add(d.programme_slug);
    }
  }
  // a catalogue that suddenly shrinks by more than half is far more likely a query/RLS fault than real
  if (previousCount !== null && previousCount >= 20 && rows.length < previousCount / 2) errs.push(`catalogue shrank from ${previousCount} to ${rows.length}`);
  return errs;
}

/** Reads the version markers every /p/{slug} page carries: <meta name="gb-version"> and <meta name="gb-hash">. */
export function readVersionMeta(html: string): { version: number | null; hash: string | null } {
  const v = /<meta\s+name="gb-version"\s+content="(\d+)"/.exec(html);
  const h = /<meta\s+name="gb-hash"\s+content="([0-9a-f]{64})"/.exec(html);
  return { version: v ? Number(v[1]) : null, hash: h ? h[1] : null };
}

/** Post-deploy verification: for each pending version, fetch the live page and report what it shows. */
export async function verifyDeploy(rpc: Rpc, fetchPage: (slug: string) => Promise<string | null>) {
  const pending = (await rpc('pending_versions', {})) as Array<{ version_id: number; programme_slug: string; snapshot_hash: string }>;
  const results: Array<{ version: number; slug: string; outcome: string }> = [];
  for (const p of pending) {
    const html = await fetchPage(p.programme_slug);
    const meta = html ? readVersionMeta(html) : { version: null, hash: null };
    if (meta.version !== p.version_id) { results.push({ version: p.version_id, slug: p.programme_slug, outcome: `not yet live (page shows ${meta.version ?? 'nothing'})` }); continue; }
    const outcome = (await rpc('mark_version_live', { p_version: p.version_id, p_observed_hash: meta.hash ?? '' })) as string;
    results.push({ version: p.version_id, slug: p.programme_slug, outcome });
  }
  return results;
}
