// Write-only staging transport. Signatures cover the known PGP digest and
// original creation time so retries cannot replace content or extend retention.
const objectPattern = /^v1\/(\d{4}-\d{2}-\d{2})\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.pgp$/;
const hexPattern = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();
const fromHex = (s) => Uint8Array.from(s.match(/../g), (pair) => parseInt(pair, 16));
const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
const digest = async (data) => hex(await crypto.subtle.digest('SHA-256', data));

function response(status, data = { ok: false }) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function readArchive(request, size) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const archive = new Uint8Array(size);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return offset === size ? archive : null;
      if (offset + value.length > size) {
        await reader.cancel();
        return null;
      }
      archive.set(value, offset);
      offset += value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function fetchRecovery(request, env) {
  const url = new URL(request.url);
  if (request.method !== 'POST' || url.pathname !== '/recovery' || url.search) return response(404);
  const h = request.headers;
  const path = h.get('X-Recovery-Path');
  const sha256 = h.get('X-Recovery-SHA256');
  const bytes = Number(h.get('X-Recovery-Bytes'));
  const created = Number(h.get('X-Recovery-Created'));
  const issued = Number(h.get('X-Recovery-Issued'));
  const signature = h.get('Authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  const now = Math.floor(Date.now() / 1000);
  if (!signature || !hexPattern.test(sha256) || !objectPattern.test(path) ||
      h.get('Content-Type') !== 'application/octet-stream' ||
      !Number.isSafeInteger(bytes) || bytes < 1 || bytes > 3000000 ||
      !Number.isSafeInteger(issued) || Math.abs(now - issued) > 300 ||
      !Number.isSafeInteger(created) || created > issued || issued - created > 26 * 3600 ||
      new Date(created * 1000).toISOString().slice(0, 10) !== path.slice(3, 13)) return response(403);
  if (!env.RECOVERY || !hexPattern.test(env.RECOVERY_TOKEN)) return response(503);

  try {
    const key = await crypto.subtle.importKey('raw', fromHex(env.RECOVERY_TOKEN),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    const message = (kind) => encoder.encode(
      ['grantbase-staging-v1', kind, path, sha256, bytes, created, issued].join('|'));
    if (!await crypto.subtle.verify('HMAC', key, fromHex(signature), message('upload'))) return response(403);

    const archive = await readArchive(request, bytes);
    if (!archive || await digest(archive) !== sha256) return response(400);
    const expiration = created + 30 * 86400;
    await env.RECOVERY.put(path, archive.buffer, { expiration, metadata: { sha256, bytes } });
    const readback = await env.RECOVERY.get(path, 'arrayBuffer');
    if (readback?.byteLength !== bytes || await digest(readback) !== sha256) return response(503);
    const receipt = hex(await crypto.subtle.sign('HMAC', key, message('readback')));
    return response(200, { ok: true, sha256, bytes, receipt });
  } catch {
    return response(503);
  }
}
