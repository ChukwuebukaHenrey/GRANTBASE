// Countdown freshness (docs/05 "Dates", GB-F-024, QA-20): static pages are built once, so the badge must be recomputed in
// the browser from data-countdown. Expected labels come from the spec's copy table, computed here independently.
import { test, expect, doc, watDays, BUILT_AT } from './lib/base.ts';

test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-1280', 'viewport-independent'); });

const spec = (n: number, rolling = false) => rolling ? 'Rolling' : n < 0 ? 'Closed' : n === 0 ? 'Closes today' : n === 1 ? 'Closes tomorrow' : `Closes in ${n} days`;

for (const shift of [1, 2, 5]) {
  test(`card badges are recomputed in the browser: page viewed ${shift} day(s) after the build`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(BUILT_AT.getTime() + shift * 86_400_000));
    await page.goto('/p/fixture-open-scholarship');
    const d = doc('fixture-open-scholarship');
    await expect(page.locator('.detail-head [data-countdown]')).toHaveText(spec(watDays(d.deadline_at) - shift));
    await page.goto('/p/fixture-closing-in-three-days');
    const t = doc('fixture-closing-in-three-days');
    await expect(page.locator('.detail-head [data-countdown]')).toHaveText(spec(watDays(t.deadline_at) - shift));
  });
}

test('rolling and undated badges never turn into a countdown', async ({ page }) => {
  await page.clock.setFixedTime(new Date(BUILT_AT.getTime() + 30 * 86_400_000));
  await page.goto('/p/fixture-rolling-training');
  await expect(page.locator('.detail-head [data-countdown]')).toHaveText('Rolling');
  await page.goto('/p/fixture-no-deadline');
  await expect(page.locator('.detail-head [data-countdown]')).toHaveText('Deadline not announced');
});

test('discover: the "Closes tomorrow" label is not frozen at build time', async ({ page }) => {
  await page.clock.setFixedTime(new Date(BUILT_AT.getTime() + 86_400_000));
  await page.goto('/discover');
  const badge = page.locator('article.card', { hasText: 'Closing Tomorrow Internship' }).locator('[data-countdown]');
  await expect(badge).toHaveText('Closes today');
});

test('the open listing closes and removes its actions at the deadline without reloading', async ({ page }) => {
  const listing = doc('fixture-closing-tomorrow');
  await page.clock.install({time:new Date(Date.parse(listing.deadline_at) - 30_000)});
  await page.goto('/p/' + listing.programme_slug);
  await expect(page.locator('[data-save]')).toBeVisible();
  await page.clock.fastForward(31_000);
  await expect(page.locator('.availability')).toHaveText('Closed');
  await expect(page.locator('[data-save]')).toBeHidden();
  await expect(page.locator('.actions .cta')).toBeHidden();
  await expect(page.getByRole('link', {name:'Browse open listings'})).toHaveAttribute('href','/discover');
  for (const section of ['.overview', '.decision', '.application-guide', '.detail-grid', '.evidence', '.report']) {
    await expect(page.locator(section)).toBeHidden();
  }
});

test('a listing expiring while Discover is open leaves filtered results and totals', async ({ page }) => {
  const listing = doc('fixture-closing-tomorrow');
  await page.clock.install({time:new Date(Date.parse(listing.deadline_at) - 30_000)});
  await page.goto('/discover?type=internship');
  const card = page.locator('article[data-slug=fixture-closing-tomorrow]');
  await expect(card).toBeVisible();
  await expect(page.locator('#count')).toHaveText('1 open');
  await page.clock.fastForward(31_000);
  await expect(card).toHaveCount(0);
  await expect(page.locator('#count')).toHaveText('0 open');
  expect(new URL(page.url()).searchParams.get('type')).toBe('internship');
});
