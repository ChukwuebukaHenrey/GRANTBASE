import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { verifyDeploy, verifyExitCode } from './lib/catalogue/src/verify.ts';
import { STAGING_ORIGIN } from './staging.ts';

// One bounded pass per tick. Failed observations remain eligible for the next
// check. Rotate the first row so a persistently broken page cannot starve others.
export async function checkRelease(db: SupabaseClient) {
  try {
    const checks = await verifyDeploy(async (fn, args) => {
      const { data, error } = await db.rpc(fn, args);
      if (error) throw error;
      if (fn !== 'pending_versions') return data;
      if (!Array.isArray(data)) throw new Error('invalid release queue');
      const offset = data.length ? (Math.floor(Date.now() / 300000) * 5) % data.length : 0;
      return data.slice(offset).concat(data.slice(0, offset)).slice(0, 5);
    }, async path => {
      const response = await fetch(STAGING_ORIGIN + '/p/' + path + '?v=' + Date.now(),
        { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { 'Cache-Control': 'no-cache' } });
      return response.ok ? response.text() : null;
    }, {
      timeoutMs: 0,
      async loadApproved(id) {
        const { data, error } = await db.from('publication_version').select('snapshot').eq('id', id).single();
        return error ? null : data.snapshot;
      },
    });
    const code = verifyExitCode(checks);
    return Response.json({ checked: checks.length, code }, { status: code ? 503 : 200 });
  } catch { return Response.json({ verified: false }, { status: 503 }); }
}
