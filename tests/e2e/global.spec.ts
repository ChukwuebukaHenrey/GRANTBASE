// Global rules (docs/05-screens.md "Global rules") on every page at 360x640, 320x568 and 1280x800, plus S12/S13/S15 pages.
import { test, expect, PAGES, known, FORBIDDEN_TEXT } from './lib/base.ts';

const NAV = ['Discover', 'How we check listings', 'Saved', 'Sign in'];

for (const P of PAGES) {
  test.describe(`${P.name} ${P.path}`, () => {
    test('renders, one H1, title, lang, trust line, nav, skip link, no overflow, no errors, no tone/sponsored words', async ({ page, csp }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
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
      // skip link is the first tab stop and its target exists
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Skip to content');
      await expect(page.locator('#main')).toHaveCount(1);
      // header nav: links on desktop; inside a "Menu" on phones (docs/05 S1 header)
      if (info.project.name === 'desktop-1280') {
        for (const l of NAV) await expect(page.locator('nav[aria-label=Main]:visible').getByRole('link', { name: l })).toBeVisible();
        await expect(page.locator('header').getByRole('link', { name: 'Discover', exact: true })).toHaveAttribute('href', '/discover');
      } else {
        const menu = page.locator('header details summary');
        await expect(menu).toHaveText('Menu');
        await expect(page.locator('header nav.nav-desktop')).toBeHidden();
        await menu.click();
        for (const l of NAV) await expect(page.locator('header details nav').getByRole('link', { name: l })).toBeVisible();
        await menu.click();
      }
      // no horizontal scroll
      const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(sw, `horizontal overflow at ${info.project.name}`).toBeLessThanOrEqual(cw);
      // tone and sponsored
      const text = await page.locator('body').innerText();
      expect(text).not.toMatch(/\b(amazing|life-changing|guaranteed?|best ever|unbeatable)\b/i);
      expect(text, 'template filler or credit text').not.toMatch(FORBIDDEN_TEXT);
      expect((await page.content()), 'template attribution in the markup').not.toMatch(/framer/i);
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
    await expect(page.getByRole('link', { name: /Browse what's open now/ })).toHaveAttribute('href', '/discover');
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
    await page.getByText('How to check the deadline yourself').click();
    await expect(page.locator('.steps details p')).toContainText('intake year');
    await expect(page.locator('.steps q, .steps a[href^="/p/"]')).toHaveCount(0);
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
  test('home still shows the spotlight and the featured cards', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('section[aria-labelledby=spot-h] article')).toHaveCount(1);
    await expect(page.locator('section[aria-labelledby=feat-h] article.card')).toHaveCount(3);
  });
  test('weekly digest intro and the nav work as plain links', async ({ page }) => {
    await page.goto('/');
    await page.locator('footer').getByRole('link', { name: 'Discover opportunities' }).click();
    await expect(page).toHaveURL(/\/discover$/);
  });
  test('the phone Menu works without JavaScript (a plain <details>)', async ({ page }, info) => {
    test.skip(info.project.name === 'desktop-1280', 'phone layout');
    await page.goto('/');
    await page.locator('header details summary').click();
    await page.locator('header details nav').getByRole('link', { name: 'Discover' }).click();
    await expect(page).toHaveURL(/\/discover$/);
  });
});

test('"Sponsored" label: no paid slot exists in the fixture, so the word must not appear on organic pages', async ({ page }) => {
  for (const p of ['/', '/discover', '/p/fixture-organic-listing']) { await page.goto(p); await expect(page.locator('main')).not.toContainText(/sponsored/i); }
  void known;
});

test.describe('no horizontal scroll at 320 / 360 / 390 / 810 / 1280', () => {
  test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-1280', 'sets its own viewport; runs once'); });
  for (const w of [320, 360, 390, 810, 1280]) {
    test(`${w}px wide: every page fits`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 800 });
      for (const P of PAGES) {
        await page.goto(P.path);
        await page.waitForLoadState('load');
        const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
        expect(sw, `${P.path} overflows at ${w}px (${sw} > ${cw})`).toBeLessThanOrEqual(cw);
      }
    });
  }
  test('filter dialog open at 320px does not scroll sideways either', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/discover');
    await page.locator('#filters-open').click();
    const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    expect(sw).toBeLessThanOrEqual(cw);
  });
});

test.describe('A1 I17: supabase-js is not loaded on public discovery pages', () => {
  test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-1280', 'viewport-independent'); });
  /** Fetches every same-origin script the page loaded and looks for the supabase auth client's signature. */
  async function loadsSupabase(page: any, url: string): Promise<{ script: boolean; api: boolean }> {
    const scripts: string[] = []; let api = false;
    page.on('request', (r: any) => { if (/fixture-test\.supabase\.co/.test(r.url())) api = true; });
    page.on('response', (r: any) => { if (r.request().resourceType() === 'script' && r.url().startsWith('http://127.0.0.1')) scripts.push(r.url()); });
    await page.goto(url, { waitUntil: 'networkidle' });
    let script = false;
    for (const u of scripts) { const body = await (await page.request.get(u)).text(); if (/GoTrueClient|supabase-js|X-Client-Info/.test(body)) script = true; }
    return { script, api };
  }
  for (const url of ['/', '/discover', '/discover?q=hackathon', '/p/fixture-open-scholarship', '/p/fixture-closed-grant', '/subscribe']) {
    test(`${url}: no supabase-js bundle and no Supabase request`, async ({ page }) => {
      const r = await loadsSupabase(page, url);
      expect(r.script, 'supabase-js bundle loaded').toBe(false);
      expect(r.api, 'request to Supabase').toBe(false);
    });
  }
  test('detector sanity: /saved (a session page) does load supabase-js', async ({ page }) => {
    const r = await loadsSupabase(page, '/saved');
    expect(r.script).toBe(true);
  });
});
