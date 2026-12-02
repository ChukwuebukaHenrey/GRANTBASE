// E2E / accessibility / responsive / weight tests for apps/site, run against the fixture build
// (tests/e2e/scripts/build-site.mjs -> tests/e2e/.site-dist, served by tests/e2e/scripts/serve.mjs).
import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 4321);
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: /.*\.spec\.ts/,
  outputDir: 'tests/e2e/artifacts/results',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: 0,
  timeout: 30_000, // per test: nothing may hang the run
  globalTimeout: 25 * 60_000,
  expect: { timeout: 7_000 },
  reporter: [['list'], ['json', { outputFile: 'tests/e2e/artifacts/report.json' }]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'off', navigationTimeout: 15_000, actionTimeout: 10_000, screenshot: 'off', video: 'off', deviceScaleFactor: 1, locale: 'en-NG', timezoneId: 'Africa/Lagos' },
  projects: [
    { name: 'mobile-360', use: { browserName: 'chromium', viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true } },
    { name: 'small-320', use: { browserName: 'chromium', viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true } },
    { name: 'desktop-1280', use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } },
  ],
  webServer: { command: `node tests/e2e/scripts/serve.mjs ${PORT}`, url: `http://127.0.0.1:${PORT}/index.html`, reuseExistingServer: !process.env.CI, timeout: 30_000 },
});
