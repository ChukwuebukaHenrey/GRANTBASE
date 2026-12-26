import { test, expect, isolate, seedSession, doc } from './lib/base.ts';

test('journey: saved preferences lead to the same suggestions in Discover', async ({ page }) => {
  await page.goto('/preferences');
  await page.locator('label[data-type=scholarship]').click();
  await page.click('#prefs-form button[type=submit]');
  const first = page.locator('#prefs-list a').first();
  await first.click();
  const back = page.locator('.crumbs a').first();
  await expect(back).toHaveText('Preferences');
  await back.click();
  await expect(first).toBeFocused();
  const count = parseInt(await page.innerText('#prefs-count'), 10);
  await expect(page.locator('#prefs-list a')).toHaveCount(Math.min(count, 3));
  await page.click('#prefs-more');
  await expect(page.locator('#count')).toHaveText(count + ' open');
  expect(new URL(page.url()).searchParams.get('suggested')).toBe('1');
});

test('journey: returning from a deadline keeps the chosen day and focus', async ({ page }) => {
  await page.goto('/calendar');
  await page.click('#cal-jump');
  const day = await page.innerText('#cal-day');
  const first = page.locator('#cal-list .cal-name').first();
  await first.click();
  const back = page.locator('.crumbs a').first();
  await expect(back).toHaveText('Calendar');
  await back.click();
  await expect(page.locator('#cal-day')).toHaveText(day);
  await expect(first).toBeFocused();
  await first.click();
  await page.goBack();
  await expect(page.locator('#cal-day')).toHaveText(day);
  await expect(first).toBeFocused();
});

test('journey: returning from a tracked opportunity keeps list view and focus', async ({ page }) => {
  await isolate(page, true);
  await seedSession(page);
  const d = doc('fixture-open-scholarship');
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/v_public_cycle\?/, r => r.fulfill({ json: [{ doc: d }] }));
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/save\?/, r => r.fulfill({ json: [{ cycle_id: d.cycle_id, application_stage: 'preparing' }] }));
  await page.goto('/tracker');
  const list = page.locator('[data-layout=list]');
  await list.click();
  const first = page.locator('#lanes .ticket a').first();
  await first.click();
  const back = page.locator('.crumbs a').first();
  await expect(back).toHaveText('Applications');
  await back.click();
  await expect(list).toHaveAttribute('aria-pressed', 'true');
  await expect(first).toBeFocused();
});

test('returning to Saved preserves the chosen filter and listing focus', async ({page}) => {
  await isolate(page,true);
  await seedSession(page);
  const saved=[doc('fixture-open-scholarship'),doc('fixture-closed-grant')];
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/v_public_cycle\?/, r => r.fulfill({json:saved.map(doc=>({doc}))}));
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/save\?/, r => r.fulfill({json:saved.map(d=>({cycle_id:d.cycle_id,application_stage:'considering'}))}));
  await page.goto('/saved');
  const archived=page.locator('#saved-tools [data-filter=archived]');
  const archivedPath = '/p/fixture-closed-grant/' + saved[1].cycle_id;
  const link=page.locator(`#list a[href="${archivedPath}"]`);
  await archived.click();
  await link.click();
  await page.locator('.crumbs a').first().click();
  await expect(archived).toHaveAttribute('aria-pressed','true');
  await expect(link).toBeFocused();
  await expect(page.locator('#list li')).toHaveCount(1);
  await link.click();
  await page.waitForURL('**' + archivedPath);
  await page.goBack();
  await expect(archived).toHaveAttribute('aria-pressed','true');
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
});
