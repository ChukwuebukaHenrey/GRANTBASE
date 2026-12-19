import { test, expect, isolate, seedSession } from './lib/base.ts';

test('admin can find expiring registrations and the date-only input', async ({ page }) => {
  await isolate(page, true);
  await seedSession(page);
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/staff')) return route.fulfill({ json: [{ role: 'admin' }] });
    if (url.pathname.endsWith('/cycle') && url.searchParams.get('open_when_checked') === 'eq.true') {
      expect(url.searchParams.get('status')).toBe('in.(published,quarantined)');
      return route.fulfill({ json: [{ id: 'fixture', status: 'published', label: 'Cohort 1', open_when_checked: true,
        last_checked_at: '2026-12-19T04:00:00Z', programme: { name: 'Verified registration' } }] });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto('/admin');
  await expect(page.locator('#queue')).toHaveText('Nothing here.');
  const picker = page.getByRole('combobox', { name: 'Choose queue' });
  if (await picker.isVisible()) await picker.selectOption('registrations');
  else await page.getByRole('button', { name: 'Weekly registration checks' }).click();
  await expect(page.locator('#queue')).toContainText('recheck by 26/12/2026, 05:00:00 WAT');
  await page.getByRole('button', { name: '+ New listing' }).click();
  await expect(page.getByLabel('Closing date only', { exact: false })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Open when checked/ })).toBeVisible();
});
