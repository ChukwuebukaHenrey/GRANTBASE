// Evidence screenshots for docs/audit/QA-H1.md (deviceScaleFactor 1) -> tests/e2e/artifacts/screenshots/.
// Requires the fixture server: node tests/e2e/scripts/serve.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const out = new URL('../artifacts/screenshots/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const base = `http://127.0.0.1:${process.env.E2E_PORT ?? 4321}`;
const shots = [
  ['home-360', '/', { width: 360, height: 640 }, {}],
  ['browse-320-overflow', '/browse', { width: 320, height: 568 }, {}],
  ['detail-no-deadline-360', '/p/fixture-no-deadline', { width: 360, height: 640 }, {}],
  ['privacy-table-360', '/privacy', { width: 360, height: 640 }, { fullPage: true }],
  ['saved-nojs-360', '/saved', { width: 360, height: 640 }, { js: false }],
  ['account-nojs-360', '/account', { width: 360, height: 640 }, { js: false }],
  ['account-signed-out-360', '/account', { width: 360, height: 640 }, { fullPage: true }],
];
const b = await chromium.launch();
for (const [name, url, viewport, o] of shots) {
  const ctx = await b.newContext({ viewport, deviceScaleFactor: 1, javaScriptEnabled: o.js !== false });
  const p = await ctx.newPage();
  await p.route(/supabase|cloudflare/, (r) => r.abort());
  await p.goto(base + url); await p.waitForTimeout(600);
  await p.screenshot({ path: `${out}${name}.png`, fullPage: !!o.fullPage });
  await ctx.close();
}
await b.close();
console.log('screenshots in', out);
