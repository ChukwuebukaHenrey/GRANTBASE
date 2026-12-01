// Post-deploy: confirm each newly approved version is what the live site actually serves, then mark it live.
// The LIVE page is fetched and its facts (deadline, name, official URL, fee) are compared with the approved snapshot read from the database;
// the gb-hash meta tag is not trusted. Polls until VERIFY_TIMEOUT_MS (default 10 min).
// Exit codes: 0 all live; 2 mismatch (served facts differ); 3 a version never went live or could not be verified.
// Usage: SUPABASE_URL=... SUPABASE_SERVICE_KEY=... SITE_ORIGIN=https://grantbase.ng node scripts/verify-deploy.ts
import { postgrest, verifyDeploy, verifyExitCode } from './lib.ts';

const db = postgrest(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!);
const origin = process.env.SITE_ORIGIN ?? 'https://grantbase.ng';
const results = await verifyDeploy(db.rpc, async (slug) => {
  const r = await fetch(`${origin}/p/${slug}?v=${Date.now()}`, { headers: { 'Cache-Control': 'no-cache' } });
  return r.ok ? r.text() : null;
}, {
  timeoutMs: Number(process.env.VERIFY_TIMEOUT_MS ?? 600_000), intervalMs: Number(process.env.VERIFY_INTERVAL_MS ?? 15_000),
  loadApproved: async (id) => (await db.select<Array<{ snapshot: Record<string, unknown> }>>(`publication_version?id=eq.${id}&select=snapshot`))[0]?.snapshot ?? null,
});
console.table(results);
process.exit(verifyExitCode(results));
