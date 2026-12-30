import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { safeJson } from '../../packages/catalogue/src/web.ts';
import { eligibilityRuleProblems } from '../../packages/catalogue/src/check.ts';
import { validateRule } from '../../packages/eligibility/src/engine.ts';
import { checkCatalogue, screenCatalogue, readVersionMeta, verifyDeploy, verifyBuild, verifyExitCode, selectAll, liveFacts, approvedFacts, type CatalogueRow } from '../lib.ts';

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
test('GB-F-041 public catalogue excludes malformed eligibility rules but allows valid rules and warnings', () => {
  const leaf = (id: string, value: string) => ({ kind: 'pred', id, pred: { field: 'citizenship', value: [value] }, evidence: { url: 'https://realorg.gov.ng/rules', quote: 'Citizens only' } });
  assert.deepEqual(eligibilityRuleProblems({}), []);
  assert.deepEqual(eligibilityRuleProblems({ eligibility: null }), []);
  assert.deepEqual(eligibilityRuleProblems({ eligibility: { rule: leaf('citizenship', 'NG') } }), []);
  // Age without an explicit as_of is a warning because the runtime has a documented fallback.
  const age = { kind: 'pred', id: 'age', pred: { field: 'age', op: 'gte', value: [18] }, evidence: { url: 'https://realorg.gov.ng/rules', quote: 'At least 18' } };
  assert.deepEqual(eligibilityRuleProblems({ eligibility: { rule: age } }), []);
  const invalid = eligibilityRuleProblems({ eligibility: { rule: leaf('citizenship', 'NGA') } });
  assert.ok(invalid.some((problem) => problem.includes('unknown_value')), invalid.join('\n'));
});
test('0042 public eligibility accepts a reference from R21 while authoring still requires the original quote', () => {
  const url = 'https://lifecycle.example.org/p1717';
  const quote_hash = '228c78811f37f39609dfce6440200536782cc9823ec5fd4894b92c303fe1ed7b';
  const rule = (evidence: unknown) => ({ kind: 'all', children: [
    { kind: 'pred', id: 'year', verified: true, pred: { field: 'level', value: ['200L', '300L'] }, evidence },
  ] });
  const problems = (evidence: unknown) => eligibilityRuleProblems({ eligibility: { rule: rule(evidence) } });
  const raw = { url, quote: 'Only 200L and 300L students may apply.' };
  assert.deepEqual(validateRule(rule(raw)), []);
  assert.deepEqual(problems(raw), []);
  for (const bad of [{url, quote:'   '}, {url:'http://example.org/',quote:'A rule'}]) {
    assert.ok(validateRule(rule(bad)).some(p => p.code === 'missing_evidence'));
    assert.match(problems(bad).join(), /missing_evidence/);
  }
  assert.deepEqual(validateRule(rule({ url, quote_hash })).map(p => [p.code,p.severity]), [['missing_evidence','error']]);
  assert.deepEqual(problems({ url, quote_hash }), []);
  for (const evidence of [
    { quote_hash }, { url: ' ', quote_hash }, { url: 'invalid', quote_hash }, { url: 'http://example.org', quote_hash },
    { url, quote_hash: quote_hash.toUpperCase() }, { url, quote_hash: quote_hash.slice(1) },
    { url, quote_hash: 'g'.repeat(64) }, { url, quote_hash: [quote_hash] }, { url, quote_hash, quote: '' },
  ]) assert.match(problems(evidence).join(), /children\[0\]\.evidence: missing_evidence/);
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
test('GB-F-053 / SEC-30: ordinary listing text never fails the build (auditor false-positive cases)', () => {
  for (const over of [{ summary: 'Open to applicants aged < 25 at the closing date' }, { summary: 'Winners are announced before the fixture list is drawn up' },
    { fee_note: 'N2,000 for <18s' }, { programme_name: 'Top 30 <30 Young Innovators Award' }, { summary: 'x</script><script>alert(1)</script>' }, { summary: 'a <!-- b' },
    { org_name: 'A <b>B</b> Ltd' }, { evidence: [{ quote: 'under 18 or a < b is fine in a quote' }] }, { summary: 'see www.example.com for the format' }, { summary: 'Do-not-publish rules apply to winners' }])
    assert.deepEqual(checkCatalogue([mk('a', over)], null), [], JSON.stringify(over));
  assert.deepEqual(checkCatalogue([mk('fixture-list-draw')], null), []);   // a real sports programme may have this slug
});
test('GB-F-053: every raw script context on the site goes through safeJson (why "<" needs no build gate)', () => {
  const dir = new URL('../../apps/site/src/', import.meta.url);
  const out = execFileSync('grep', ['-rn', 'set:html', fileURLToPath(dir)], { encoding: 'utf8' }).trim().split('\n');
  assert.ok(out.length > 0);
  for (const l of out) assert.match(l, /set:html=\{safeJson\(/, l);
  assert.equal(safeJson({ a: '</script><!--' }).includes('<'), false);
});
test('GB-F-053: one bad row is excluded and reported, the other listings still build; fixture rows still fail the build', () => {
  const s = screenCatalogue([mk('good-1'), mk('Bad_Slug'), mk('good-2', { official_url: 'http://x.org' }), { ...mk('good-3'), snapshot_hash: 'zz' }], null);
  assert.deepEqual(s.errors, []);
  assert.deepEqual(s.rows.map((r) => r.doc.programme_slug), ['good-1']);
  assert.equal(s.excluded.length, 3);
  const dup = mk('x'); const d2 = screenCatalogue([dup, dup, mk('y')], null);
  assert.deepEqual(d2.errors, []); assert.equal(d2.rows.length, 2); assert.match(d2.excluded[0].reasons.join(), /appears twice/);
  assert.match(screenCatalogue([mk('good'), mk('f', { fixture_marker: 'GRANTBASE-FIXTURE-DO-NOT-PUBLISH' })], null).errors.join(), /fixture or reserved-domain/);
  assert.match(screenCatalogue([mk('a', { org_name: 'Acme (TEST)' })], null).errors.join(), /fixture/);
  // shrink guard counts what will actually be published
  assert.match(screenCatalogue([...many(3), ...Array.from({ length: 20 }, (_, i) => mk('Bad_' + i))], 40).errors.join(), /shrank from 40 to 3/);
});
test('QA-01 / invariant I14: fixture rows and reserved test domains can never enter the catalogue', () => {
  const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/catalogue.fixture.json', import.meta.url), 'utf8')) as CatalogueRow[];
  assert.ok(fixture.length > 0);
  const errs = checkCatalogue(fixture, null);
  assert.ok(errs.length > 0 && errs.some((e) => /fixture/.test(e)), errs.join());
  assert.ok(screenCatalogue(fixture, null).errors.some((e) => /fixture/.test(e)));
  for (const bad of [{ programme_name: 'Thing (TEST)' }, { org_name: 'Acme (TEST)' }, { summary: '[TEST FIXTURE] x' }, { official_url: 'https://foo.example.org/x' }, { official_url: 'https://example.com' },
    { official_url: 'https://a.example.net/' }, { official_url: 'https://site.test/' }, { official_url: 'https://x.invalid/' }, { official_url: 'https://app.localhost/' }, { apply_url: 'https://apply.example.com/x' },
    { fixture_marker: 'GRANTBASE-FIXTURE-DO-NOT-PUBLISH' }, { evidence: [{ url: 'https://deep.example.com/p', quote: 'q' }] }])
    assert.match(screenCatalogue([mk('ok-slug', bad)], null).errors.join(), /fixture or reserved-domain/, JSON.stringify(bad));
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

test('release proof is required even with an empty queue and unchanged listing count', async () => {
  const expected = { count: 24, built_at: '2026-04-04T00:00:00Z' };
  const skip = async () => {};
  for (const actual of [null, {}, { ...expected, count: 23 }, { ...expected, built_at: '2026-04-03T00:00:00Z' }])
    await assert.rejects(verifyBuild(expected, async () => actual, skip), /does not match/);
  await assert.rejects(verifyBuild({ count: -1, built_at: '' }, async () => null, skip), /Invalid build/);
  let tries = 0;
  await verifyBuild(expected, async () => {
    if (++tries === 1) throw new Error('temporary outage');
    return tries === 2 ? null : expected;
  }, skip);
  assert.equal(tries, 3);
});

test('recheck two intakes independently after an earlier mismatch', async () => {
  const pending = [7, 8].map(version_id => ({ version_id, programme_slug: 'same/' + version_id, snapshot_hash: H }));
  const rpc = rpcFor([], pending);
  const first = await verifyDeploy(rpc, async path => path === 'same/7' ? page(7) : page(8, { name: 'stale' }), opts());
  assert.deepEqual(first.map(r => r.outcome), ['live','mismatch']);
  assert.equal(verifyExitCode(first), 2);
  const next = await verifyDeploy(rpcFor([], pending.slice(1)), async path => path === 'same/8' ? page(8) : null, opts());
  assert.deepEqual(next, [{version: 8, slug:'same/8', outcome:'live'}]);
  await assert.rejects(verifyDeploy(async () => null, async () => null, opts()), /Malformed/);
});
