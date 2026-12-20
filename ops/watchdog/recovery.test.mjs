import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import test from 'node:test';
import { fetchRecovery } from './recovery.mjs';

const token = 'ab'.repeat(32);
const now = Math.floor(Date.now() / 1000);
const body = Uint8Array.of(0xc3, 0x0d, 4, 9, 3, 2, 0, 0xfe, 0xff);
const sha256 = createHash('sha256').update(body).digest('hex');
const path = 'v1/' + new Date(now * 1000).toISOString().slice(0, 10) + '/f3f92469-8428-41a3-b4c3-0d96509a85d1.pgp';
const url = 'https://grantbase-staging-watchdog.chukwuebukahlove.workers.dev/recovery';

function mac(kind, issued = now) {
  return createHmac('sha256', Buffer.from(token, 'hex'))
    .update(['grantbase-staging-v1', kind, path, sha256, body.length, now, issued].join('|')).digest('hex');
}

function request(headers = {}, payload = body) {
  return new Request(url, {
    method: 'POST', body: payload,
    headers: {
      Authorization: 'Bearer ' + mac('upload'), 'Content-Type': 'application/octet-stream',
      'X-Recovery-Path': path, 'X-Recovery-Bytes': String(body.length), 'X-Recovery-SHA256': sha256,
      'X-Recovery-Created': String(now), 'X-Recovery-Issued': String(now), ...headers,
    },
  });
}

function fixture() {
  const puts = [];
  const RECOVERY = {
    async put(key, value, options) { puts.push({ key, value, options }); },
    async get(key, type) {
      assert.equal(type, 'arrayBuffer');
      return puts.find(p => p.key === key)?.value.slice(0);
    },
  };
  return { RECOVERY, RECOVERY_TOKEN: token, puts };
}

test('signed PGP bytes round-trip with a readback receipt and fixed 30 day expiry', async () => {
  const env = fixture();
  const response = await fetchRecovery(request(), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { ok: true, sha256, bytes: body.length, receipt: mac('readback') });
  assert.deepEqual(env.puts, [{ key: path, value: body.buffer,
    options: { expiration: now + 2592000, metadata: { bytes: body.length, sha256 } } }]);
});

test('no retrieval or listing, even with a signature', async () => {
  const env = fixture();
  await fetchRecovery(request(), env);
  env.RECOVERY.get = () => { throw new Error('unexpected read'); };
  for (const method of ['GET', 'HEAD', 'DELETE', 'PUT', 'OPTIONS']) {
    assert.equal((await fetchRecovery(new Request(url, { method, headers: request().headers }), env)).status, 404);
  }
  for (const suffix of ['/' + path, '?list=1']) {
    assert.equal((await fetchRecovery(new Request(url + suffix, request()), env)).status, 404);
  }
  assert.equal(env.puts.length, 1);
});

test('rejects missing or altered credentials, replay outside the window, oversized and malformed archives', async () => {
  const env = fixture();
  for (const headers of [
    { Authorization: '' }, { Authorization: 'Bearer ' + mac('readback') },
    { 'X-Recovery-Issued': String(now + 360), Authorization: 'Bearer ' + mac('upload', now + 360) },
    { 'X-Recovery-Bytes': '3000001' }, { 'X-Recovery-SHA256': 'f'.repeat(64) },
    { 'X-Recovery-Path': path.replace('v1/', '../') }, { 'Content-Type': 'application/json' },
  ]) {
    const response = await fetchRecovery(request(headers), env);
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { ok: false });
  }
  for (const archive of [body.slice(1), new Uint8Array(body.length), new Uint8Array(body.length + 1)]) {
    assert.equal((await fetchRecovery(request({}, archive), env)).status, 400);
  }
  assert.equal(env.puts.length, 0);
});

test('absent binding or corrupt, missing or failed readback produces no receipt or provider detail', async () => {
  const env = fixture();
  assert.equal((await fetchRecovery(request(), {})).status, 503);
  for (const read of [() => null, () => new ArrayBuffer(body.length), () => { throw new Error('private'); }]) {
    env.RECOVERY.get = read;
    const response = await fetchRecovery(request(), env);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { ok: false });
  }
});
