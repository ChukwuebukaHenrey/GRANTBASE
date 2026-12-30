import { doc, test, expect, isolate, seedSession } from './lib/base.ts';

const listing = doc('fixture-organic-listing');
const listingPath = `/p/${listing.programme_slug}`;

test('a country name saved in the account profile is used to check listing fit', async ({ page }) => {
  await isolate(page, true);
  await seedSession(page);
  const fit = page.locator('#fit [data-fit]');
  const citizenship = page.getByLabel(/^Citizenship/);
  const save = page.getByRole('button', { name: 'Save profile on this device' });

  await page.goto(listingPath);
  await fit.getByRole('link', { name: 'profile', exact: true }).click();
  await citizenship.fill('Nigeria');
  await save.click();
  await expect(page.getByText('Saved on this device.', { exact: true })).toBeVisible();

  await page.goto(listingPath);
  await expect(fit.locator('.badge')).toHaveText('Nothing rules you out');

  await fit.getByRole('link', { name: 'Update your profile' }).click();
  await citizenship.fill('GH');
  await save.click();
  await expect(page.getByText('Saved on this device.', { exact: true })).toBeVisible();

  await page.goto(listingPath);
  await expect(fit.locator('.badge')).toHaveText("Doesn't match your profile");
  await expect(fit.getByRole('listitem')).toHaveText('Citizenship requirement');
  expect(await page.content()).not.toContain('Applicants must be Nigerian citizens (fictional quote).');
});

test('a country name in an older profile gives the same suggestions in Preferences and Discover', async ({ page }) => {
  await page.goto('/terms');
  await page.evaluate(() => {
    localStorage.setItem('gb.profile', JSON.stringify({ citizenship: ['NIGERIA'] }));
    localStorage.setItem('gb.discovery', JSON.stringify({ types: ['bootcamp'] }));
  });

  await page.goto('/preferences');
  await expect(page.getByLabel('Citizenship')).toHaveValue('NG');
  await expect(page.locator('#prefs-count')).toHaveText('1 open opportunity');
  await expect(page.locator('#prefs-list a')).toHaveText(listing.programme_name);
  await page.getByRole('button', { name: 'See 1 suggestion' }).click();
  await expect(page.locator('#count')).toHaveText('1 open');
  await expect(page.getByRole('link', { name: listing.programme_name })).toHaveCount(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gb.profile')!).citizenship)).toEqual(['NIGERIA']);

  await page.evaluate(() => localStorage.setItem('gb.profile', JSON.stringify({ citizenship: ['GH'] })));
  await page.goto('/preferences');
  await expect(page.locator('#prefs-count')).toHaveText('0 open opportunities');
  await page.goto('/discover?suggested=1');
  await expect(page.locator('#count')).toHaveText('0 open');
});
