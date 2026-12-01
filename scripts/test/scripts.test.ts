import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCatalogue, readVersionMeta, verifyDeploy, type CatalogueRow } from '../lib.ts';

const H = 'a'.repeat(64);
const row = (slug: string, status: 'published' | 'closed' = 'published'): CatalogueRow =>
  ({ snapshot_hash: H, doc: { programme_slug: slug, official_url: 'https://x.org', status } as never });

test('S-01 catalogue check blocks duplicate published slugs, bad URLs and sudden shrinkage', () => {
  assert.deepEqual(checkCatalogue([row('a'), row('b')], null), []);
  assert.match(checkCatalogue([row('a'), row('a')], null).join(), /share slug/);
  assert.deepEqual(checkCatalogue([row('a'), row('a', 'closed')], null), []);   // an old closed cycle may share the programme slug
  assert.match(checkCatalogue([row('a')], 40).join(), /shrank/);
});
test('S-02 version markers are read from the page head', () => {
  assert.deepEqual(readVersionMeta(`<meta name="gb-version" content="42"><meta name="gb-hash" content="${H}">`), { version: 42, hash: H });
  assert.deepEqual(readVersionMeta('<html></html>'), { version: null, hash: null });
});
test('S-03 verifyDeploy marks live only when the page shows the pending version', async () => {
  const calls: string[] = [];
  const rpc = async (fn: string, a: Record<string, unknown>) => {
    calls.push(fn);
    if (fn === 'pending_versions') return [{ version_id: 7, programme_slug: 'a', snapshot_hash: H }, { version_id: 9, programme_slug: 'b', snapshot_hash: H }];
    return a.p_observed_hash === H ? 'live' : 'mismatch';
  };
  const pages: Record<string, string> = { a: `<meta name="gb-version" content="7"><meta name="gb-hash" content="${H}">`, b: `<meta name="gb-version" content="8">` };
  const r = await verifyDeploy(rpc, async (s) => pages[s] ?? null);
  assert.equal(r[0].outcome, 'live'); assert.match(r[1].outcome, /not yet live/);
  assert.deepEqual(calls, ['pending_versions', 'mark_version_live']);
});
