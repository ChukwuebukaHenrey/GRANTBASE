// Post-deploy: confirm each newly approved version is what the live site actually serves, then mark it live.
// The LIVE page is fetched and its facts (deadline, name, official URL, fee) are compared with the approved snapshot read from the database;
// the gb-hash meta tag is not trusted. Polls until VERIFY_TIMEOUT_MS (default 10 min).
// Exit codes: 0 all live; 2 mismatch (served facts differ); 3 a version never went live or could not be verified.
// Usage: SUPABASE_URL=... SUPABASE_SERVICE_KEY=... SITE_ORIGIN=https://grantbase.ng node scripts/verify-deploy.ts
import { readFileSync } from 'node:fs';
import { postgrest, verifyDeploy, verifyBuild, verifyExitCode } from './lib.ts';

const { SUPABASE_URL, SUPABASE_SERVICE_KEY, SITE_ORIGIN } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY || !SITE_ORIGIN || !SITE_ORIGIN.startsWith('https://') || new URL(SITE_ORIGIN).origin !== SITE_ORIGIN)
  throw new Error('Expected Supabase credentials and an HTTPS site origin');
const origin = SITE_ORIGIN;
const db = postgrest(SUPABASE_URL, SUPABASE_SERVICE_KEY, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000), redirect: 'error' }));
const expected = JSON.parse(readFileSync('apps/site/dist/catalogue-meta.json', 'utf8'));
await verifyBuild(expected, async () => {
  const res = await fetch(origin + '/catalogue-meta.json?v=' + Date.now(), { cache:'no-store', redirect:'error', signal:AbortSignal.timeout(5000) });
  return res.ok ? res.json() : null;
});
const results = await verifyDeploy(db.rpc, async (slug) => {
  const r = await fetch(`${origin}/p/${slug}?v=${Date.now()}`, { redirect:'error', signal:AbortSignal.timeout(10000), headers: { 'Cache-Control': 'no-cache' } });
  return r.ok ? r.text() : null;
}, {
  staging: origin === 'https://grantbase-staging.pages.dev',
  timeoutMs: Number(process.env.VERIFY_TIMEOUT_MS ?? 600_000), intervalMs: Number(process.env.VERIFY_INTERVAL_MS ?? 15_000),
  loadApproved: async (id) => (await db.select<Array<{ snapshot: Record<string, unknown> }>>(`publication_version?id=eq.${id}&select=snapshot`))[0]?.snapshot ?? null,
});
console.table(results);
process.exit(verifyExitCode(results));
