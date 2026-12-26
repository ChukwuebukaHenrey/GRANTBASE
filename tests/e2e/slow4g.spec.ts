// Slow-4G run (Lighthouse "Slow 4G" profile: 1.6 Mbps down, 750 Kbps up, 150 ms RTT, 4x CPU slowdown) on the
// listing/browse pages. Timings -> tests/e2e/artifacts/slow4g.json. Budgets are the Lighthouse "good" thresholds that
// manual QA step 9 (docs/10-testing.md: performance >= 90 on Slow 4G) implies; the spec itself gives no millisecond budget.
import { test, expect } from '@playwright/test';
import { isolate } from './lib/base.ts';

// Playwright's fixture clock replaces Performance entries. Use the real browser
// timings for this suite while keeping the same offline service mocks.
test.describe.configure({ mode: 'default' }); // Don't run CPU-throttled pages against each other.
test.beforeEach(async ({ page }) => { await isolate(page); });

const PAGES = [['/', 'home'], ['/browse', 'browse'], ['/p/fixture-open-scholarship', 'detail-open']] as const;
for (const [url, name] of PAGES) {
  test(`slow 4G: ${name}`, async ({ page, context }, info) => {
    test.skip(info.project.name !== 'mobile-360', 'mobile design width only');
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.addInitScript(() => {
      (window as any).__lcp = 0;
      new PerformanceObserver((l) => { for (const e of l.getEntries()) (window as any).__lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
    });
    const response = await page.goto(url, { waitUntil: 'load' });
    expect(response?.status()).toBe(200);
    await page.waitForFunction(() => (window as any).__lcp > 0, undefined, { timeout: 5000 });
    await page.waitForTimeout(1000);
    const t = await page.evaluate(() => {
      const n = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
      return { ttfbMs: Math.round(n.responseStart), fcpMs: Math.round(fcp), lcpMs: Math.round((window as any).__lcp), domContentLoadedMs: Math.round(n.domContentLoadedEventEnd), loadMs: Math.round(n.loadEventEnd), transferKB: +(n.transferSize / 1024).toFixed(1) };
    });
    await info.attach('slow4g', { body: JSON.stringify({ page: name, timings: t }), contentType: 'application/json' });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    expect(t.fcpMs, `FCP ${t.fcpMs} ms`).toBeGreaterThan(0);
    expect(t.fcpMs, `FCP ${t.fcpMs} ms on Slow 4G (Lighthouse good <= 1800)`).toBeLessThanOrEqual(1800);
    expect(t.lcpMs, 'LCP was never observed').toBeGreaterThan(0);
    expect(t.lcpMs, `LCP ${t.lcpMs} ms on Slow 4G (Lighthouse good <= 2500)`).toBeLessThanOrEqual(2500);
    expect(t.loadMs, 'Missing load event').toBeGreaterThan(0);
    expect(t.loadMs, `load ${t.loadMs} ms`).toBeLessThan(8000);
  });
}
