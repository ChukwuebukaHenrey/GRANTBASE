import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomToken, sha256Hex, ipHash, provenanceRef, classifyUserAgent, decideRedirect } from '../src/index.ts';

test('tokens are 22-char base64url and unique', () => {
  const s = new Set(Array.from({ length: 2000 }, randomToken));
  assert.equal(s.size, 2000);
  for (const t of s) assert.match(t, /^[A-Za-z0-9_-]{22}$/);
});
test('sha256Hex matches Postgres app.sha256_hex for the same input', async () => {
  // value produced by Postgres: select app.sha256_hex('conf-raw')  (tokens hashed at the edge must match DB hashes)
  assert.equal(await sha256Hex('conf-raw'), '2fa788f6f34f72627e5c231fcbfb7166c420d3420c388e7ade863ceacd67ad74');
  assert.match(await sha256Hex('x'), /^[0-9a-f]{64}$/);
});
test('ip hash rotates daily and never contains the IP', async () => {
  const a = await ipHash('102.89.1.1', 's', '2026-12-01'), b = await ipHash('102.89.1.1', 's', '2026-12-02');
  assert.notEqual(a, b); assert.ok(!a.includes('102'));
  assert.equal(a, await ipHash('102.89.1.1', 's', '2026-12-01'));
});
test('provenance refs differ per client and are stable', async () => {
  const a = await provenanceRef('client-a', 'c1', 'k'), b = await provenanceRef('client-b', 'c1', 'k');
  assert.notEqual(a, b); assert.equal(a, await provenanceRef('client-a', 'c1', 'k')); assert.match(a, /^gb_/);
});
test('user-agent classes filter scanners, previews and bots', () => {
  assert.equal(classifyUserAgent('Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile Safari/537.36'), 'browser');
  assert.equal(classifyUserAgent('WhatsApp/2.23.20.0 A'), 'preview');
  assert.equal(classifyUserAgent('TelegramBot (like TwitterBot)'), 'preview');
  assert.equal(classifyUserAgent('Mozilla/5.0 (compatible; Barracuda Sentinel)'), 'scanner');
  assert.equal(classifyUserAgent('python-requests/2.31'), 'bot');
  assert.equal(classifyUserAgent(''), 'bot');
});
test('R-01..R-06 /go decisions fail closed', () => {
  assert.equal(decideRedirect({ dbReachable: true, found: true, status: 'withdrawn', allowed: true }).action, 'blocked');
  assert.equal(decideRedirect({ dbReachable: false, blocklisted: true }).action, 'blocked');
  assert.equal(decideRedirect({ dbReachable: false }).action, 'interstitial');
  assert.equal(decideRedirect({ dbReachable: true, found: true, status: 'closed', allowed: true }).action, 'closed');
  assert.equal(decideRedirect({ dbReachable: true, found: true, status: 'published', allowed: false }).action, 'blocked');
  assert.equal(decideRedirect({ dbReachable: true, found: true, status: 'published', allowed: true, riskScore: 25, publishedHoursAgo: 5 }).action, 'interstitial');
  assert.equal(decideRedirect({ dbReachable: true, found: true, status: 'published', allowed: true, riskScore: 0, publishedHoursAgo: 5 }).action, 'redirect');
  assert.equal(decideRedirect({ dbReachable: true, found: false }).action, 'not_found');
});
