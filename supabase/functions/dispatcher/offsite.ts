import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

const endpoint = 'https://grantbase-staging-watchdog.chukwuebukahlove.workers.dev/recovery';
const objectPattern = /^v1\/\d{4}-\d{2}-\d{2}\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.pgp$/;
const hexPattern = /^[0-9a-f]{64}$/;

// Vault signs only the original digest of a verified PGP object. Confirm the
// signature on the Worker's readback in Postgres before counting this copy.
export async function copyOffsite(
  db: SupabaseClient,
  read: (path: string, size: number) => Promise<Uint8Array<ArrayBuffer>>,
  fresh?: { id: string; path: string; bytes: Uint8Array<ArrayBuffer> },
): Promise<boolean> {
  try {
    const { data, error } = await db.rpc('prepare_staging_offsite', { p_id: fresh?.id ?? null });
    if (error || !data) return false;
    if (data.skipped === true) return true;
    const { id, path, bytes, sha256, created, issued, signature } = data;
    if (!objectPattern.test(path) || !path.endsWith('/' + id + '.pgp') ||
        (fresh && fresh.path !== path) || !hexPattern.test(sha256) || !hexPattern.test(signature) ||
        !Number.isSafeInteger(bytes) || bytes < 1 || bytes > 3000000 ||
        !Number.isSafeInteger(created) || !Number.isSafeInteger(issued)) return false;
    const body = fresh?.bytes ?? await read(path, bytes);
    if (body.length !== bytes) return false;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
    if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== sha256) return false;
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), body,
      headers: {
        'Content-Type': 'application/octet-stream', Authorization: 'Bearer ' + signature,
        'X-Recovery-Path': path, 'X-Recovery-Bytes': String(bytes), 'X-Recovery-SHA256': sha256,
        'X-Recovery-Created': String(created), 'X-Recovery-Issued': String(issued),
      },
    });
    if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('application/json')) {
      await response.body?.cancel();
      return false;
    }
    const ack = await response.json();
    if (ack?.ok !== true || ack.sha256 !== sha256 || ack.bytes !== bytes || !hexPattern.test(ack.receipt)) return false;
    const confirmed = await db.rpc('confirm_staging_offsite', { p_id: id, p_issued: issued, p_receipt: ack.receipt });
    return !confirmed.error && confirmed.data === true;
  } catch {
    return false;
  }
}
