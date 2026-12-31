import axe from 'axe-core';
import { doc, expect, test } from './lib/base.ts';

const guidePath = '/guides/tef-2027';
const guideSections = ['Before you apply', 'Before you receive funding', 'How to apply'];
const programme = /Tony Elumelu Foundation/i;
const officialSources = [
  'https://www.tonyelumelufoundation.org/terms-conditions',
  'https://www.tonyelumelufoundation.org/tef-entrepreneurship-programme',
  'https://tefconnect.com/home',
];

test('the TEF guide shows preparation dates and conflicting official requirements', async ({ page }) => {
  const response = await page.goto(guidePath);
  expect(response?.status()).toBe(200);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: programme })).toBeVisible();
  for (const name of guideSections) {
    await expect(main.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  await expect(main.getByText(/\b1 January 2027\b/).first()).toBeVisible();
  await expect(main.getByText(/\b1 March 2027\b/).first()).toBeVisible();
  await expect(main.getByText(/\b(?:three|3)[ -]years?\b/i).first()).toBeVisible();
  await expect(main.getByText(/\b(?:five|5)[ -]years?\b/i).first()).toBeVisible();
  await expect(main.getByText(/\b(?:conflict\w*|disagree\w*|differ\w*)\b/i).first()).toBeVisible();
  await expect(page.locator('a[href^="/go/"], [data-apply-outbound]')).toHaveCount(0);
  await expect(main.getByText(/^(?:Open(?: now| when checked| for applications)?|Applications (?:are )?(?:now )?open|Apply now)[.!]?$/i)).toHaveCount(0);
});

test('the preparation guide stays out of the open catalogue', async ({ page, request }) => {
  const response = await request.get('/discover-catalogue.json');
  expect(response.ok()).toBe(true);
  const rows: Array<{ programme_name: string; programme_slug: string }> = await response.json();
  expect(rows.map(row => row.programme_name)).toContain(doc('fixture-rolling-training').programme_name);
  expect(rows.filter(row => programme.test(row.programme_name) || /\b(?:tef|tony-elumelu)\b/i.test(row.programme_slug))).toEqual([]);

  await page.goto('/discover');
  const results = page.getByRole('region', { name: 'Explore opportunities' });
  await expect(results.getByRole('article').first()).toBeVisible();
  await expect(results.getByRole('link', { name: programme })).toHaveCount(0);
  await expect(results.locator(`a[href="${guidePath}"]`)).toHaveCount(0);
});

test('preparation sections match the listing and its availability', async ({ page }) => {
  await page.goto('/p/fixture-rolling-training');
  for (const name of ['Before you apply', 'How to apply']) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'Before you receive funding', exact: true })).toHaveCount(0);

  await page.goto('/p/fixture-closed-grant');
  for (const name of guideSections) {
    await expect(page.getByRole('heading', { name, exact: true })).toHaveCount(0);
  }
});

test('the TEF preparation guide fits the viewport and is accessible in dark appearance', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(guidePath);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

  await page.evaluate(axe.source);
  const violations = await page.evaluate(async () => {
    const { violations } = await (window as Window & { axe?: typeof axe }).axe!.run({
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    });
    return violations.map(({ id, help }) => ({ id, help }));
  });
  expect(violations).toEqual([]);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('each direct official source works as a plain link', async ({ context, page }) => {
    for (const url of officialSources) {
      await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<title>Official source fixture</title>' }));
      await page.goto(guidePath);
      const source = page.getByRole('main').getByRole('link').and(page.locator(`a[href="${url}"]`)).first();
      await expect(source).toBeVisible();
      const [request] = await Promise.all([
        context.waitForEvent('request', { predicate: request => request.isNavigationRequest() && request.url() === url }),
        source.click(),
      ]);
      expect((await request.response())?.ok()).toBe(true);
    }
  });
});
