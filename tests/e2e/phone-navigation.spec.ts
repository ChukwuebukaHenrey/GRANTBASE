import { test, expect } from './lib/base.ts';

test('phone menu closes on keyboard exit, Escape and switching to desktop', async ({ page }) => {
  if (page.viewportSize()!.width >= 900) await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/account');
  const menu = page.locator('header .nav-mobile');
  const toggle = menu.locator('summary');
  const panel = menu.locator('nav');
  await toggle.press('Enter');
  await expect(panel.locator('a[aria-current="page"]')).toHaveAttribute('href', '/account');
  await panel.locator('a').last().press('Tab');
  await expect(panel.locator('#theme-choice')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(panel).toBeHidden();
  await toggle.press('Enter');
  await panel.locator('a').first().press('Escape');
  await expect(panel).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(menu).not.toHaveAttribute('open');
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(panel).toBeHidden();
});

test('phone submission link works from the student and staff shells in either orientation', async ({ page }) => {
  const menu = page.locator('header .nav-mobile');
  const toggle = menu.locator('summary');
  for (const [path, width, height] of [['/', 320, 568], ['/admin', 568, 320]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(path);
    await toggle.click();
    const submit = menu.getByRole('link', { name: 'Submit an opportunity' });
    await expect(submit).toBeInViewport({ ratio: 1 });
    await expect(menu.locator('nav')).toBeInViewport({ ratio: 1 });
    expect(await menu.locator('nav').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await submit.click();
    await expect(page).toHaveURL(/\/submit$/);
    await toggle.click();
    await expect(submit).toHaveAttribute('aria-current', 'page');
    await page.goBack();
    await expect(menu.locator('nav')).toBeHidden();
  }
});

test('mobile navigation follows reading direction and yields to forms and Apply', async ({page}) => {
  await page.setViewportSize({width:360,height:640});
  await page.goto('/');
  const dock = page.getByRole('navigation', {name:'Quick links'});
  const header = page.locator('.topbar');
  await expect(dock.locator('[aria-current]')).toHaveText('Home');
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect(header).not.toBeInViewport();
  await expect(dock).not.toBeInViewport();
  await page.evaluate(() => window.scrollBy(0, -70));
  await expect(header).toBeInViewport({ratio:1});
  await expect(dock).toBeInViewport({ratio:1});
  await page.locator('.nav-mobile summary').click();
  await expect(dock).toBeHidden();
  await page.keyboard.press('Escape');
  await dock.getByRole('link',{name:'Discover'}).click();
  await expect(dock.locator('[aria-current]')).toHaveText('Discover');
  await page.locator('#q').focus();
  await expect(dock).toBeHidden();
  await page.locator('#filters-open').click();
  await expect(dock).toBeHidden();
  await page.locator('#filters-close').click();
  await expect(dock).toBeInViewport();
  await page.goto('/p/fixture-open-scholarship');
  await expect(page.locator('.detail-head .actions')).toBeInViewport();
  await expect(dock).toBeHidden();
});

test('Discover keeps results clear and brings search back on demand', async ({page}) => {
  await page.goto('/discover');
  const search = page.locator('#q');
  const jump = page.locator((page.viewportSize()!.width < 900 ? '.topbar' : '#filter-panel')+' .search-jump');
  await expect(jump).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 720));
  await expect(page.locator('html')).toHaveAttribute('data-scroll', 'down');
  await expect(search).not.toBeInViewport();
  await expect(jump).not.toBeInViewport();
  await page.evaluate(() => window.scrollBy(0, -75));
  await expect(jump).toBeInViewport({ratio:1});
  await expect(search).not.toBeInViewport();
  await jump.click();
  await expect(search).toBeFocused();
  await expect(search).toBeInViewport({ratio:1});
  await expect(jump).toBeHidden();
});
