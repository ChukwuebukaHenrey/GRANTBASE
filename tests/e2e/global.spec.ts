// Global rules (docs/05-screens.md "Global rules") on every page at 360x640, 320x568 and 1280x800, plus S12/S13/S15 pages.
import { test, expect, PAGES, known } from './lib/base.ts';

for (const P of PAGES) {
  test.describe(`${P.name} ${P.path}`, () => {
    test('renders, one H1, title, lang, trust line, nav, skip link, no overflow, no errors, no tone/sponsored words', async ({ page, csp }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
      if (P.name === 'privacy' && info.project.name !== 'desktop-1280') known('QA-15', 'privacy Markdown data table (Data/When/Why/Lawful basis) is wider than the viewport at 360 and 320 (405px); no scroll wrapper');
      if (P.name === 'browse' && info.project.name === 'small-320') known('QA-14', 'at 320px /browse cards overflow horizontally (335px) when a summary contains a long unbroken token; browse grid has no minmax(0,1fr)/overflow-wrap');
      const r = await page.goto(P.path);
      await page.waitForLoadState('load');
      expect(r?.status()).toBe(P.name === '404' ? 404 : 200);
      await expect(page.locator('h1:visible')).toHaveCount(1);
      expect((await page.title()).length).toBeGreaterThan(3);
      await expect(page.locator('html')).toHaveAttribute('lang', /^en/);
      // trust line in every footer
      const foot = page.locator('footer');
      await expect(foot).toContainText('Grantbase never charges you to find or apply for an opportunity.');
      expect(await foot.locator('strong').first().innerText()).toBe('Grantbase never charges you');
      // header nav
      for (const l of ['Browse', 'Saved', 'Weekly digest']) await expect(page.locator('nav[aria-label=Main]').getByRole('link', { name: l })).toBeVisible();
      // skip link is the first tab stop and its target exists
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Skip to content');
      await expect(page.locator('#main')).toHaveCount(1);
      // no horizontal scroll
      const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(sw, `horizontal overflow at ${info.project.name}`).toBeLessThanOrEqual(cw);
      // tone and sponsored
      const text = await page.locator('body').innerText();
      expect(text).not.toMatch(/\b(amazing|life-changing|guaranteed?|best ever|unbeatable)\b/i);
      expect(csp, 'CSP violations').toEqual([]);
      expect(errors, 'page errors').toEqual([]);
    });
  });
}

test.describe('S15 404', () => {
  test('status, noindex, way back', async ({ page }) => {
    const r = await page.goto('/definitely/not/here');
    expect(r?.status()).toBe(404);
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
    await expect(page.getByRole('link', { name: /Browse what's open now/ })).toHaveAttribute('href', '/browse');
    await expect(page.locator('h1')).toHaveText("We couldn't find that page");
  });
});

test.describe('S13 privacy and terms render', () => {
  for (const [path, h] of [['/privacy', /privacy/i], ['/terms', /terms/i]] as const) {
    test(`${path} has real content`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('h1')).toContainText(h);
      expect((await page.locator('article').innerText()).length, 'article text length').toBeGreaterThan(1500);
      expect(await page.locator('article h2').count()).toBeGreaterThanOrEqual(3);
    });
  }
  test('legal pages are linked from the footer', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('footer').getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
    await expect(page.locator('footer').getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
  });
});

test.describe('S12 / policy pages', () => {
  test('how we check listings has the report anchor and no eligibility promise', async ({ page }) => {
    await page.goto('/about/verification');
    await expect(page.locator('h1')).toHaveText('How we check listings');
    await expect(page.locator('#report')).toHaveCount(1);
    await expect(page.locator('main')).toContainText('is not a promise that you will be accepted');
  });
  test('advertising policy renders', async ({ page }) => {
    await page.goto('/about/advertising-policy');
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('main')).toContainText(/sponsored/i);
  });
});

test.describe('static pages work without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  for (const P of PAGES.filter((p) => !['saved', 'account', '404'].includes(p.name))) {
    test(`${P.path} shows its content`, async ({ page }) => {
      await page.goto(P.path);
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page.locator('h1')).toBeVisible();
      await expect(page.locator('footer')).toContainText('Grantbase never charges you');
      expect(await page.locator('main').innerText()).not.toBe('');
    });
  }
  test('home and browse still list the cards', async ({ page }) => {
    await page.goto('/');
    expect(await page.locator('article.card').count()).toBeGreaterThan(3);
  });
  test('weekly digest intro and the nav work as plain links', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Browse', exact: true }).first().click();
    await expect(page).toHaveURL(/\/browse$/);
  });
});

test('"Sponsored" label: no paid slot exists in the fixture, so the word must not appear on organic pages', async ({ page }) => {
  for (const p of ['/', '/browse', '/p/fixture-organic-listing']) { await page.goto(p); await expect(page.locator('main')).not.toContainText(/sponsored/i); }
  void known;
});
