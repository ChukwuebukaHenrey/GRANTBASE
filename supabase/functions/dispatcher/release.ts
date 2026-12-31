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
      if (data.length <= 5) return data;
      // Keep the newest approval in every probe and rotate the backlog
      // at the accelerated intake cadence, even within a five-minute tick.
      const latest = data[data.length - 1];
      const backlog = data.slice(0,-1);
      // The five-minute cron lands on the same one of 20 fast slots.
      // Advance once per five-minute window as well as within it so a
      // stable backlog of eight never repeats the same four indefinitely.
      const tick = Math.round(Date.now() / 15000);
      const offset = ((Math.floor(tick / 20) + tick % 20) * 4) % backlog.length;
      return [latest, ...backlog.slice(offset).concat(backlog.slice(0,offset)).slice(0,4)];
    }, async path => {
      const response = await fetch(STAGING_ORIGIN + '/p/' + path + '?v=' + Date.now(),
        { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { 'Cache-Control': 'no-cache' } });
      return response.ok ? response.text() : null;
    }, {
      staging: true, timeoutMs: 0,
      async loadApproved(id) {
        const { data, error } = await db.from('publication_version').select('snapshot').eq('id', id).single();
        return error ? null : data.snapshot;
      },
    });
    const code = verifyExitCode(checks);
    return Response.json({ checked: checks.length, code }, { status: code ? 503 : 200 });
  } catch { return Response.json({ verified: false }, { status: 503 }); }
}
