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
  await expect(page.locator('#theme-choice')).toBeFocused();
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
