// Post-deploy: confirm each newly approved version is what the live site actually serves, then mark it live.
// A mismatch is recorded (mark_version_live returns 'mismatch') and fails this job, which alerts the admin.
// Usage: SUPABASE_URL=... SUPABASE_SERVICE_KEY=... SITE_ORIGIN=https://grantbase.ng node scripts/verify-deploy.ts
import { postgrest, verifyDeploy } from './lib.ts';

const db = postgrest(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!);
const origin = process.env.SITE_ORIGIN ?? 'https://grantbase.ng';
const results = await verifyDeploy(db.rpc, async (slug) => {
  const r = await fetch(`${origin}/p/${slug}?v=${Date.now()}`, { headers: { 'Cache-Control': 'no-cache' } });
  return r.ok ? r.text() : null;
});
console.table(results);
if (results.some((r) => r.outcome === 'mismatch')) process.exit(2);
