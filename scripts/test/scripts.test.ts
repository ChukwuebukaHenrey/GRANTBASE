import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkCatalogue, readVersionMeta, verifyDeploy, verifyExitCode, selectAll, liveFacts, approvedFacts, type CatalogueRow } from '../lib.ts';

const H = 'a'.repeat(64);
const mk = (slug: string, over: Record<string, unknown> = {}, status: 'published' | 'closed' = 'published'): CatalogueRow =>
  ({ snapshot_hash: H, doc: { cycle_id: crypto.randomUUID(), programme_slug: slug, programme_name: 'Real Programme', summary: 'Open to all final year students.', org_name: 'Real Org',
    official_url: 'https://realorg.gov.ng/apply', apply_url: null, label: '2027', status, ...over } as never });
const many = (n: number) => Array.from({ length: n }, (_, i) => mk('p' + i));

test('S-01 catalogue check: sane catalogues pass; bad URL, slug and hash fail', () => {
  assert.deepEqual(checkCatalogue([mk('a'), mk('b')], null), []);
  assert.match(checkCatalogue([mk('a', { official_url: 'http://x.org' })], null).join(), /non-https/);
  assert.match(checkCatalogue([mk('Bad_Slug')], null).join(), /bad slug/);
  assert.match(checkCatalogue([{ ...mk('a'), snapshot_hash: 'zz' }], null).join(), /missing hash/);
});
test('LOG-05a two open cycles of one programme no longer freeze the build; the same cycle twice does', () => {
  assert.deepEqual(checkCatalogue([mk('nnpc'), mk('nnpc'), ...many(30)], 32), []);
  const dup = mk('x'); assert.match(checkCatalogue([dup, dup], null).join(), /appears twice/);
});
test('LOG-05b seasonal shrink: relative threshold with an explicit override', () => {
  assert.deepEqual(checkCatalogue(many(19), 40), []);   // 47%: a seasonal archive wave is not a fault
});
test('LOG-05b2 shrink below half fails unless ALLOW_SHRINK; small previous counts and moderate drops pass', () => {
  assert.match(checkCatalogue(many(10), 40).join(), /shrank from 40 to 10/);
  assert.deepEqual(checkCatalogue(many(10), 40, { allowShrink: true }), []);
  assert.deepEqual(checkCatalogue(many(25), 40), []);
  assert.deepEqual(checkCatalogue(many(2), 5), []);   // previous count below minPrevious
  assert.match(checkCatalogue(many(19), 40, { shrinkRatio: 0.5 }).join(), /shrank/);
});
test('LOG-05c an empty catalogue fails unless explicitly allowed', () => {
  assert.match(checkCatalogue([], null).join(), /empty/);
  assert.match(checkCatalogue([], 19).join(), /empty/);
  assert.deepEqual(checkCatalogue([], null, { allowEmpty: true }), []);
});
test('GB-F-015 build side: "<" in script-embedded fields and script-closing sequences are rejected', () => {
  assert.match(checkCatalogue([mk('a', { summary: 'x</script><script>alert(1)</script>' })], null).join(), /"<" in summary/);
  assert.match(checkCatalogue([mk('a', { programme_name: 'A <b>' })], null).join(), /"<" in programme_name/);
  assert.match(checkCatalogue([mk('a', { evidence: [{ quote: 'ok </SCRIPT>' }] })], null).join(), /script-closing sequence in doc\.evidence/);
  assert.match(checkCatalogue([mk('a', { summary: 'a <!-- b' })], null).join(), /script-closing/);
  assert.deepEqual(checkCatalogue([mk('a', { evidence: [{ quote: 'under 18 or a < b is fine in a quote' }] })], null), []);
});
test('QA-01 / invariant I14: fixture rows and reserved test domains can never enter the catalogue', () => {
  const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/catalogue.fixture.json', import.meta.url), 'utf8')) as CatalogueRow[];
  assert.ok(fixture.length > 0);
  const errs = checkCatalogue(fixture, null);
  assert.ok(errs.length > 0 && errs.some((e) => /fixture/.test(e)), errs.join());
  for (const bad of [{ programme_name: 'Thing (TEST)' }, { summary: '[TEST FIXTURE] x' }, { official_url: 'https://foo.example.org/x' }, { official_url: 'https://example.com' },
    { official_url: 'https://a.example.net/' }, { official_url: 'https://site.test/' }, { official_url: 'https://x.invalid/' }, { official_url: 'https://app.localhost/' },
    { fixture_marker: 'GRANTBASE-FIXTURE-DO-NOT-PUBLISH' }, { evidence: [{ url: 'https://deep.example.com/p', quote: 'q' }] }, { programme_slug: 'fixture-thing' }])
    assert.match(checkCatalogue([mk('ok-slug', bad)], null).join(), /fixture or reserved-domain/, JSON.stringify(bad));
  assert.deepEqual(checkCatalogue([mk('a', { official_url: 'https://notexample.org/' })], null), []);   // only real reserved names match
});
test('S-02 version markers are read from the page head', () => {
  assert.deepEqual(readVersionMeta(`<meta name="gb-version" content="42"><meta name="gb-hash" content="${H}">`), { version: 42, hash: H });
  assert.deepEqual(readVersionMeta('<html></html>'), { version: null, hash: null });
});

// ---------------------------------------------------------------------------------------------------- LOG-21 verify-deploy
const doc = { programme_name: 'Real Programme', deadline_at: '2027-02-12T22:59:00Z', org_name: 'Real Org', official_url: 'https://realorg.gov.ng/apply', fee_required: false };
const page = (version: number, over: Record<string, unknown> = {}, hash = H) => {
  const ld = { '@context': 'https://schema.org', '@type': 'Event', name: doc.programme_name, endDate: doc.deadline_at, organizer: { '@type': 'Organization', name: 'Real Org', url: doc.official_url }, isAccessibleForFree: true, ...over };
  return `<meta name="gb-version" content="${version}"><meta name="gb-hash" content="${hash}"><script type="application/ld+json">${JSON.stringify(ld)}</script>`;
};
const opts = (over: Record<string, unknown> = {}) => {
  let t = 0;
  return { loadApproved: async () => doc as Record<string, unknown>, timeoutMs: 60_000, intervalMs: 10_000, now: () => t, sleep: async (ms: number) => { t += ms; }, ...over };
};
const rpcFor = (calls: Array<[string, Record<string, unknown>]>, pending: unknown[]) => async (fn: string, a: Record<string, unknown>) => {
  calls.push([fn, a]); return fn === 'pending_versions' ? pending : a.p_observed_hash === H ? 'live' : 'mismatch';
};
test('S-03 facts are read from the served page, not from its echoed hash', () => {
  assert.deepEqual(liveFacts(page(7)), approvedFacts(doc, 7));
  assert.equal(liveFacts('<html></html>').version, null);
});
test('LOG-21a a page that echoes the DB hash but serves a stale deadline is a mismatch, not live', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const r = await verifyDeploy(rpcFor(calls, [{ version_id: 7, programme_slug: 'a', snapshot_hash: H }]), async () => page(7, { endDate: '2026-01-01T00:00:00Z' }), opts());
  assert.equal(r[0].outcome, 'mismatch');
  assert.notEqual(calls.find((c) => c[0] === 'mark_version_live')![1].p_observed_hash, H, 'must not present the approved hash for a page that differs');
  assert.equal(verifyExitCode(r), 2);
  for (const over of [{ name: 'Other' }, { isAccessibleForFree: false }, { organizer: { url: 'https://evil.example/' } }])
    assert.equal((await verifyDeploy(rpcFor([], [{ version_id: 7, programme_slug: 'a', snapshot_hash: H }]), async () => page(7, over), opts()))[0].outcome, 'mismatch', JSON.stringify(over));
});
test('S-03b a page whose served facts match the approved snapshot is marked live with the approved hash', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const r = await verifyDeploy(rpcFor(calls, [{ version_id: 7, programme_slug: 'a', snapshot_hash: H }]), async () => page(7, {}, 'b'.repeat(64)), opts());
  assert.equal(r[0].outcome, 'live'); assert.equal(verifyExitCode(r), 0);
  assert.equal(calls[1][1].p_observed_hash, H);
});
test('LOG-21b a version that never goes live fails after the timeout (exit 3) and does not call mark_version_live', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  let fetches = 0;
  const r = await verifyDeploy(rpcFor(calls, [{ version_id: 9, programme_slug: 'b', snapshot_hash: H }]), async () => { fetches++; return page(8); }, opts());
  assert.match(r[0].outcome, /^not live after 60s \(page shows 8\)/); assert.equal(verifyExitCode(r), 3);
  assert.deepEqual(calls.map((c) => c[0]), ['pending_versions']); assert.ok(fetches >= 6, 'polled until the timeout');
  const gone = await verifyDeploy(rpcFor([], [{ version_id: 9, programme_slug: 'b', snapshot_hash: H }]), async () => null, opts());
  assert.equal(verifyExitCode(gone), 3);
});
test('S-03c a version that becomes live on a later poll is verified; unreadable snapshots are not marked live', async () => {
  let n = 0;
  const r = await verifyDeploy(rpcFor([], [{ version_id: 7, programme_slug: 'a', snapshot_hash: H }]), async () => (++n < 3 ? page(6) : page(7)), opts());
  assert.equal(r[0].outcome, 'live'); assert.equal(n, 3);
  const u = await verifyDeploy(rpcFor([], [{ version_id: 7, programme_slug: 'a', snapshot_hash: H }]), async () => page(7), opts({ loadApproved: async () => null }));
  assert.match(u[0].outcome, /unverifiable/); assert.equal(verifyExitCode(u), 3);
  assert.equal(verifyExitCode([]), 0);
});

// ---------------------------------------------------------------------------------------------------- LOG-26 pagination
function pgServer(total: number, opts: { cap?: number; lieAbout?: number } = {}): typeof fetch {
  return async (_url, init) => {
    const range = (init?.headers as Record<string, string>).Range; const [a, b] = range.split('-').map(Number);
    const end = Math.min(b, a + (opts.cap ?? 1e9) - 1, total - 1);
    if (a >= total) return new Response('[]', { status: 416, headers: { 'Content-Range': `*/${opts.lieAbout ?? total}` } });
    const rows = Array.from({ length: end - a + 1 }, (_, i) => ({ n: a + i }));
    return new Response(JSON.stringify(rows), { status: end + 1 >= total ? 200 : 206, headers: { 'Content-Range': `${a}-${end}/${opts.lieAbout ?? total}` } });
  };
}
test('LOG-26 selectAll pages through every row and verifies the exact count', async () => {
  const rows = await selectAll<{ n: number }>(pgServer(2500), 'https://x', 'k', 'v?select=a&order=n.asc', 1000);
  assert.equal(rows.length, 2500); assert.equal(rows[2499].n, 2499);
  assert.equal((await selectAll(pgServer(0), 'https://x', 'k', 'v?order=n', 1000)).length, 0);
  assert.equal((await selectAll(pgServer(1000), 'https://x', 'k', 'v?order=n', 1000)).length, 1000);
});
test('LOG-26 selectAll fails when the counts disagree, when the server caps pages silently, or when no order is given', async () => {
  await assert.rejects(selectAll(pgServer(500, { lieAbout: 700 }), 'https://x', 'k', 'v?order=n', 1000), /fetched 500 rows but the server reports 700|416|count/);
  await assert.rejects(selectAll(pgServer(2500, { cap: 1000 }), 'https://x', 'k', 'v?order=n', 5000), /fetched|reports/);   // server max_rows=1000 < requested page
  await assert.rejects(selectAll(pgServer(10), 'https://x', 'k', 'v?select=a', 1000), /order=/);
  await assert.rejects(selectAll(async () => new Response('[]', { status: 200 }), 'https://x', 'k', 'v?order=n'), /exact count/);
});
