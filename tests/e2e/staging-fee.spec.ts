import { test, expect, doc, isolate, seedSession, STAGING_URL } from './lib/base.ts';

const listing = doc('fixture-fee-competition');
const listingPath = `/p/${listing.programme_slug}/${listing.cycle_id}`;
const reviewLabel = 'Review fee and official requirements';

test('Discover opens the listing and the staging fee review stays on the listing', async ({ page }) => {
  await page.goto(`${STAGING_URL}/discover`);
  const listingLink = page.getByRole('link', { name: listing.programme_name });
  await expect(listingLink).toHaveAttribute('href', listingPath);
  await listingLink.click();

  await expect(page.locator('a[href^="/go/"]')).toHaveCount(0);
  const review = page.getByRole('link', { name: reviewLabel });
  await expect(review).toHaveAttribute('href', '#fee-requirements');
  await review.click();
  await expect(page).toHaveURL(`${STAGING_URL}${listingPath}#fee-requirements`);
  const section = page.getByRole('region', { name: 'Fee and official requirements' });
  await expect(section).toContainText(listing.fee_note);
  await expect(section.getByRole('link', { name: /Official organiser source/ })).toHaveAttribute('href', listing.official_url);
  await expect(page.locator('a[href*="outside.example.invalid"]')).toHaveCount(0);
});

test('Saved keeps a fee listing on the detail route', async ({ page }) => {
  await isolate(page, true);
  await seedSession(page);
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/save\?/, r => r.fulfill({ json: [{
    cycle_id: listing.cycle_id, member_id: 'u1', created_at: '2026-01-01T11:00:00.321654+00:00', application_stage: 'considering',
  }] }));
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/v_public_cycle\?/, r => r.fulfill({ json: [{ doc: listing }] }));
  await page.goto(`${STAGING_URL}/saved`);
  const listingLink = page.getByRole('link', { name: `${listing.programme_name} (${listing.label})` });
  await expect(listingLink).toHaveAttribute('href', listingPath);
  await listingLink.click();
  await expect(page.getByRole('link', { name: reviewLabel })).toBeVisible();
  await expect(page.locator('a[href^="/go/"]')).toHaveCount(0);
});

test('a fee mentioned only in source wording also uses staging review', async ({ page }) => {
  await page.goto(`${STAGING_URL}/p/fixture-fee-in-evidence`);
  await expect(page.getByRole('link', { name: reviewLabel })).toBeVisible();
  await expect(page.locator('.detail-head')).toContainText('Check application costs');
  const section = page.getByRole('region', { name: 'Fee and official requirements' });
  await expect(section).toContainText('Fee unknown.');
  await expect(section.getByRole('link', { name: /Official organiser source/ })).toHaveAttribute('href', listing.official_url);
  expect(await page.content()).not.toContain('Applicants pay a fee before submitting.');
  await expect(page.getByText('Free to apply', {exact: true})).toHaveCount(0);
  await expect(page.locator('a[href*="outside.example.invalid"]')).toHaveCount(0);
});

test('staging review with an unapproved organiser URL shows no outbound source link', async ({ page }) => {
  await page.goto(`${STAGING_URL}/p/fixture-fee-unapproved-host`);
  await page.getByRole('link', { name: reviewLabel }).click();
  await expect(page.getByText(/can’t provide a verified organiser link/)).toBeVisible();
  await expect(page.getByRole('link', { name: /Official organiser source/ })).toHaveCount(0);
  await expect(page.locator('a[href*="outside.example.invalid"]')).toHaveCount(0);
});

test('staging no-fee wording and the production fee listing keep the Apply route', async ({ page }) => {
  const free = doc('fixture-open-scholarship');
  await page.goto(`${STAGING_URL}/p/${free.programme_slug}`);
  const apply = page.getByRole('link', { name: 'Apply on the official site' });
  await expect(apply).toHaveAttribute('href', `/go/${free.cycle_id}?s=web`);
  await page.goto(listingPath);
  await expect(apply).toHaveAttribute('href', `/go/${listing.cycle_id}?s=web`);
  await expect(page.getByRole('link', { name: reviewLabel })).toHaveCount(0);
});
