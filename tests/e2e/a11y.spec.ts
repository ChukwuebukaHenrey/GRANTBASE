// WCAG 2.2 AA scan (axe-core) on every page at three viewports. Violations are written to
// tests/e2e/artifacts/axe/<project>-<page>.json with impact; the test fails when any exist (known ones are marked).
import { test, expect, AUDIT_PAGES, seedSession, isolate, known, ART } from './lib/base.ts';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Page key -> known finding. Entries appear only after a run showed the violation (see docs/audit/QA-H1.md). */
const KNOWN: Record<string, { id: string; why: string }> = {};
try { Object.assign(KNOWN, JSON.parse(readFileSync(new URL('./known-a11y.json', import.meta.url), 'utf8'))); } catch { /* none */ }

async function scan(page: any, name: string, project: string) {
  await page.evaluate(axeSource);
  const res = await page.evaluate((tags: string[]) => (window as any).axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] }), TAGS);
  const v = res.violations.map((x: any) => ({ id: x.id, impact: x.impact, help: x.help, tags: x.tags.filter((t: string) => t.startsWith('wcag') || t === 'best-practice'), nodes: x.nodes.length, targets: x.nodes.slice(0, 4).map((n: any) => n.target.join(' ')), summary: x.nodes[0]?.failureSummary?.split('\n').slice(0, 3).join(' | ') }));
  mkdirSync(path.join(ART, 'axe'), { recursive: true });
  writeFileSync(path.join(ART, 'axe', `${project}-${name}.json`), JSON.stringify(v, null, 2));
  return v;
}
const fmt = (v: any[]) => v.map((x) => `${x.impact} ${x.id} (${x.nodes}x) ${x.targets[0]}`).join('\n');

for (const P of AUDIT_PAGES) {
  test(`axe: ${P.name}`, async ({ page }, info) => {
    const k = KNOWN[P.name] ?? KNOWN[`${P.name}@${info.project.name}`];
    if (k) known(k.id, k.why);
    const response = await page.goto(P.path);
    expect(response?.status(), P.path).toBe(P.name === '404' ? 404 : 200);
    await page.waitForLoadState('load');
    await page.waitForTimeout(400);
    const v = await scan(page, P.name, info.project.name);
    expect(v, `axe violations:\n${fmt(v)}`).toEqual([]);
  });
}

test('axe: discover with search results', async ({ page }, info) => {
  const k = KNOWN['discover-search@' + info.project.name] ?? KNOWN['discover-search']; if (k) known(k.id, k.why);
  await page.goto('/discover?q=Hackathon');
  await page.waitForLoadState('load');
  await expect(page.locator('#results article:visible')).not.toHaveCount(0);
  const v = await scan(page, 'discover-search', info.project.name);
  expect(v, fmt(v)).toEqual([]);
});

test('axe: discover empty state', async ({ page }, info) => {
  const k = KNOWN['discover-empty@' + info.project.name] ?? KNOWN['discover-empty']; if (k) known(k.id, k.why);
  await page.goto('/discover?type=scholarship&closing=week');
  await expect(page.locator('#empty-body')).toBeVisible();
  const v = await scan(page, 'discover-empty', info.project.name);
  expect(v, fmt(v)).toEqual([]);
});

test('axe: discover with the mobile filter dialog open', async ({ page }, info) => {
  test.skip(info.project.name === 'desktop-1280', 'phone layout');
  const k = KNOWN['discover-filters@' + info.project.name] ?? KNOWN['discover-filters']; if (k) known(k.id, k.why);
  await page.goto('/discover');
  await page.locator('#filters-open').click();
  const v = await scan(page, 'discover-filters', info.project.name);
  expect(v, fmt(v)).toEqual([]);
});

test('axe: phone menu open', async ({ page }, info) => {
  test.skip(info.project.name === 'desktop-1280', 'phone layout');
  const k = KNOWN['menu-open@' + info.project.name] ?? KNOWN['menu-open']; if (k) known(k.id, k.why);
  await page.goto('/');
  await page.locator('header details summary').click();
  const v = await scan(page, 'menu-open', info.project.name);
  expect(v, fmt(v)).toEqual([]);
});

test('axe: closed listing banner and the auth callback confirmation step', async ({ page }, info) => {
  const k = KNOWN['callback@' + info.project.name] ?? KNOWN['callback']; if (k) known(k.id, k.why);
  await page.goto('/p/fixture-closed-grant');
  expect(await scan(page, 'detail-closed-banner', info.project.name)).toEqual([]);
  await page.route(/fixture-test\.supabase\.co\/auth\/v1\/verify/, (r) => r.fulfill({ json: { access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u1', aud: 'authenticated', email: 'tester@example.org', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } } }));
  await page.goto('/auth/callback?token_hash=abc');
  await page.getByRole('button', { name: 'Sign me in' }).click();
  await expect(page.locator('#msg')).toContainText('You are signed in as');
  const v = await scan(page, 'callback', info.project.name);
  expect(v, fmt(v)).toEqual([]);
});

test('axe: detail with fit panel open and report form', async ({ page }, info) => {
  const k = KNOWN['detail-fit@' + info.project.name] ?? KNOWN['detail-fit']; if (k) known(k.id, k.why);
  await page.addInitScript(() => localStorage.setItem('gb.profile', JSON.stringify({ level: '200L', state_of_origin: 'LA', citizenship: ['NG'] })));
  await page.goto('/p/fixture-open-scholarship#report');
  await expect(page.getByRole('button', { name: 'Send report' })).toBeEnabled();
  if ((await page.locator('#fit').getAttribute('open')) === null) await page.locator('#fit summary').click();
  const v = await scan(page, 'detail-fit', info.project.name);
  expect(v, fmt(v)).toEqual([]);
});

test('axe: account signed in', async ({ page }, info) => {
  const k = KNOWN['account-signed-in@' + info.project.name] ?? KNOWN['account-signed-in']; if (k) known(k.id, k.why);
  await isolate(page, true); await seedSession(page);
  await page.route('**/rest/v1/rpc/my_settings', r => r.fulfill({ status: 400, json: { message: 'Settings unavailable' } }));
  // Scan the first frame of the error message, even on slow runners.
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('rem-msg')!.style.animationPlayState = 'paused';
  }));
  await page.goto('/account');
  await page.locator('#who').waitFor();
  await expect(page.locator('#rem-msg')).toContainText('Could not load preferences');
  const v = await scan(page, 'account-signed-in', info.project.name);
  expect(v, fmt(v)).toEqual([]);
});

test('axe: form with a validation/status message', async ({ page }, info) => {
  const k = KNOWN['subscribe-status@' + info.project.name] ?? KNOWN['subscribe-status']; if (k) known(k.id, k.why);
  await page.route('**/api/subscribe', (r) => r.fulfill({ status: 429, json: {} }));
  await page.goto('/subscribe');
  await page.getByLabel('Email address').fill('a@example.org'); await page.getByLabel(/I am 18 or older/).check();
  await page.getByRole('button', { name: 'Subscribe' }).click();
  await expect(page.locator('#sub [data-msg]')).not.toHaveText('');
  const v = await scan(page, 'subscribe-status', info.project.name);
  expect(v, fmt(v)).toEqual([]);
});
