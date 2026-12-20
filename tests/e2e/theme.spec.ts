import type { Page } from '@playwright/test';
import { test, expect } from './lib/base.ts';

async function showTheme(page: Page) {
  if (page.viewportSize()!.width < 900) await page.locator('.nav-mobile summary').click();
}

test('theme follows the system until overridden and persists across routes', async ({ page, csp }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await showTheme(page);
  const choice = page.getByRole('combobox', { name: 'Colour theme' });
  const root = page.locator('html');
  await expect(choice).toHaveValue('system');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(root).toHaveCSS('color-scheme', 'dark');
  const darkCanvas = await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('body')).not.toHaveCSS('background-color', darkCanvas);
  await choice.selectOption('dark');
  await page.goto('/discover');
  await showTheme(page);
  await expect(choice).toHaveValue('dark');
  await expect(page.locator('body')).toHaveCSS('background-color', darkCanvas);
  await choice.selectOption('light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.reload();
  await showTheme(page);
  await expect(root).toHaveAttribute('data-theme', 'light');
  await choice.selectOption('system');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('gb.theme'))).toBeNull();
  expect(csp).toEqual([]);
});

test('storage restrictions leave the theme control usable', async ({ page }) => {
  await page.addInitScript(() => {
    const deny = () => { throw new DOMException('Storage blocked', 'SecurityError'); };
    Object.defineProperty(window, 'localStorage', { get: deny });
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await showTheme(page);
  await page.locator('#theme-choice').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('forced colours preserve a visible selection and keyboard focus', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', forcedColors: 'active' });
  await page.goto('/discover');
  await showTheme(page);
  await page.locator('#theme-choice').focus();
  await expect(page.locator('.theme-picker')).toHaveCSS('outline-style', 'dashed');
  await expect(page.locator('.chip input:checked + span')).toHaveCSS('text-decoration-line', 'underline');
});

test('staff pages have a compact way back to student view', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.locator('.footer-cta')).toHaveCount(0);
  await expect(page.locator('footer a[href="/discover"]')).toBeVisible();
});
