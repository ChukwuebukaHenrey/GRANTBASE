// Page weight: transferred bytes on first load (cold cache) <= 150 KB for listing/browse pages, excluding the Pagefind
// index chunks (docs/05-screens.md "Weight budget"). Also: no web fonts. Results -> tests/e2e/artifacts/weight.json.
// Transfer = CDP encodedDataLength (headers + compressed body). The test server gzips text like Cloudflare does
// (Cloudflare would typically use brotli, so real transfer is a little smaller). Turnstile (third party) is blocked in
// these tests, so its bytes are NOT included; see docs/audit/QA-H1.md.
import { test, expect, PAGES, ART } from './lib/base.ts';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const BUDGET = 150 * 1024;
const INDEX_CHUNK = /\/pagefind\/(index|fragment|filter)\/|\.pf_(index|meta|fragment|filter)$|\/pagefind-entry\.json$/;
const BUDGETED = new Set(['home', 'browse', 'detail-open', 'detail-closed', 'detail-fee']);

for (const P of PAGES) {
  test(`weight: ${P.name}`, async ({ page, context }, info) => {
    test.skip(info.project.name !== 'mobile-360', 'measured once, at the mobile design width');
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    const reqs = new Map<string, { url: string; type: string; bytes: number; status: number }>();
    cdp.on('Network.requestWillBeSent', (e: any) => reqs.set(e.requestId, { url: e.request.url, type: e.type, bytes: 0, status: 0 }));
    cdp.on('Network.responseReceived', (e: any) => { const r = reqs.get(e.requestId); if (r) { r.status = e.response.status; r.bytes = e.response.encodedDataLength ?? 0; } });
    cdp.on('Network.loadingFinished', (e: any) => { const r = reqs.get(e.requestId); if (r) r.bytes = e.encodedDataLength; });
    await page.goto(P.path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    const all = [...reqs.values()].filter((r) => r.url.startsWith('http://127.0.0.1') && r.status > 0);
    const counted = all.filter((r) => !INDEX_CHUNK.test(r.url));
    const total = counted.reduce((n, r) => n + r.bytes, 0);
    const byType: Record<string, number> = {};
    for (const r of counted) byType[r.type] = (byType[r.type] ?? 0) + r.bytes;
    const files = counted.map((r) => ({ url: new URL(r.url).pathname, type: r.type, bytes: r.bytes })).sort((a, b) => b.bytes - a.bytes);
    const f = path.join(ART, 'weight.json'); mkdirSync(ART, { recursive: true });
    const prev = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
    prev[P.name] = { path: P.path, totalBytes: total, totalKB: +(total / 1024).toFixed(1), excludedIndexChunkBytes: all.filter((r) => INDEX_CHUNK.test(r.url)).reduce((n, r) => n + r.bytes, 0), byType, requests: counted.length, top: files.slice(0, 6) };
    writeFileSync(f, JSON.stringify(prev, null, 2));
    expect(counted.filter((r) => r.type === 'Font'), 'web fonts are not allowed yet').toEqual([]);
    expect(counted.filter((r) => !r.url.startsWith('http://127.0.0.1')), 'only same-origin requests counted').toEqual([]);
    if (BUDGETED.has(P.name)) expect(total, `${P.path} transferred ${(total / 1024).toFixed(1)} KB (budget 150 KB)`).toBeLessThanOrEqual(BUDGET);
  });
}
