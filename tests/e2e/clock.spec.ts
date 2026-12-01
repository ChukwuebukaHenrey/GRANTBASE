// Countdown freshness: static pages are built once, so the label must be refreshed in the browser (or the site rebuilt daily).
import { test, expect, known } from './lib/base.ts';

test('countdown badges are recomputed in the browser, not frozen at build time', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-1280', 'viewport-independent');
  known('QA-20', 'countdown/"Closed" labels are computed once at build; the data-countdown attribute is never read by any script, so a page built yesterday still says "Closes tomorrow"');
  await page.clock.setFixedTime(new Date(Date.now() + 2 * 86_400_000));
  await page.goto('/browse');
  const badge = page.locator('article.card', { hasText: 'Closing Tomorrow Internship' }).locator('[data-countdown]');
  await expect(badge).not.toHaveText('Closes tomorrow');
});
