import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { consumeTicket } from './staging.ts';
import { checkLinks } from './link-checks.ts';
import { copyOffsite } from './offsite.ts';

const bucket = 'grantbase-staging-recovery';
const pathPattern = /^v1\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.pgp$/;

function encode(bytes: Uint8Array) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 16384) {
    text += String.fromCharCode(...bytes.subarray(i, i + 16384));
  }
  return btoa(text);
}

async function snapshot(db: SupabaseClient) {
  // Supabase Storage owns all bucket and object metadata. Never use a public URL.
  let state = await db.storage.getBucket(bucket);
  if (state.error) {
    const created = await db.storage.createBucket(bucket, { public: false, fileSizeLimit: 3000000 });
    if (created.error) throw new Error('Bucket unavailable');
    state = await db.storage.getBucket(bucket);
  }
  if (state.error || state.data?.public !== false) throw new Error('Private Storage required');
  const store = db.storage.from(bucket);
  const prepared = await db.rpc('prepare_staging_snapshot');
  if (prepared.error || !prepared.data) throw new Error('Cannot prepare');
  const { id, path, cipher, skipped } = prepared.data;
  const read = async (name: string, size: number) => {
    const downloaded = await store.download(name);
    if (downloaded.error || downloaded.data.size !== size) throw new Error('Readback failed');
    return new Uint8Array(await downloaded.data.arrayBuffer());
  };
  let result = { skipped: true };
  let fresh;
  if (skipped !== true) {
    if (!pathPattern.test(path) || !path.endsWith('/' + id + '.pgp') ||
        typeof cipher !== 'string' || cipher.length > 4200000) throw new Error('Bad archive');
    const body = Uint8Array.from(atob(cipher), c => c.charCodeAt(0));
    const uploaded = await store.upload(path, body, { upsert: false, contentType: 'application/octet-stream' });
    if (uploaded.error) throw new Error('Upload failed');
    const bytes = await read(path, body.length);
    const checked = await db.rpc('verify_staging_snapshot', { p_id: id, p_cipher: encode(bytes) });
    if (checked.error || checked.data?.verified !== true) throw new Error('Recovery drill failed');
    fresh = { id, path, bytes };
    const { verified, relations, records, bytes: size } = checked.data;
    result = Object.assign({ skipped: false }, { verified, relations, records, bytes: size });
  }
  // A failed transfer must not prevent local retention. The second scheduled
  // run reuses the verified object and retries any missing offsite receipt.
  const copied = await copyOffsite(db, read, fresh);
  const expired = await db.rpc('expired_staging_snapshots');
  if (expired.error || !Array.isArray(expired.data) || !expired.data.every(p => pathPattern.test(p))) {
    throw new Error('Cannot check retention');
  }
  if (expired.data.length) {
    const paths = expired.data.slice(0, 100);
    if ((await store.remove(paths)).error) throw new Error('Storage retention failed');
    if ((await db.rpc('forget_staging_snapshots', { p_paths: paths })).error) throw new Error('Retention failed');
  }
  if (!copied) throw new Error('Offsite readback failed');
  return result;
}

export async function uptime(db: SupabaseClient) {
  let ok = false;
  try {
    const res = await db.rpc('ops_heartbeat').abortSignal(AbortSignal.timeout(4000));
    ok = !res.error && res.data === true;
  } catch { /* fail closed, no database or provider details */ }
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}

export async function operation(req: Request, db: SupabaseClient, task: string | null) {
  if (task !== 'backup' && task !== 'links') return new Response('not found', {status: 404});
  try {
    const authenticated = await consumeTicket(req.headers.get('Authorization'), async digest => {
      const ticket = await db.rpc('consume_dispatch_ticket', { p_digest: 'operations:' + task + ':' + digest });
      return !ticket.error && ticket.data === true;
    });
    if (!authenticated) return new Response('forbidden', {status: 403});
    const result = task === 'links' ? await checkLinks(db) : await snapshot(db);
    return Response.json({ ok: true, ...result });
  } catch (e) {
    // Only explicit, static diagnostics. Never log payloads, addresses or credentials.
    const stage = e instanceof Error && ['Bucket unavailable','Private Storage required','Cannot prepare','Bad archive',
      'Upload failed','Readback failed','Recovery drill failed','Offsite readback failed','Cannot check retention','Storage retention failed',
      'Retention failed','Link checks unavailable','Link check results unavailable'].includes(e.message)
      ? e.message : 'Operation unavailable';
    console.error(JSON.stringify({ task, stage }));
    return Response.json({ ok: false, stage }, {status: 503});
  }
}
