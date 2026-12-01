// S1 Home + shared card component (docs/05-screens.md). Expectations come from the spec text, not from the page.
import { test, expect, OPEN, doc, specCountdown, watDays, known } from './lib/base.ts';

const open = OPEN;
const dated = open.filter((d) => d.deadline_at);
const closingWeek = dated.filter((d) => watDays(d.deadline_at) >= 0 && watDays(d.deadline_at) <= 7).sort((a, b) => Date.parse(a.deadline_at) - Date.parse(b.deadline_at));
const card = (page: any, name: string) => page.locator('article.card', { hasText: name });

test.describe('S1 home', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/'); });

  test('H1, live count line and trust line copy', async ({ page }) => {
    await expect(page.locator('h1')).toHaveText('Find opportunities you can actually apply for.');
    await expect(page.locator('main')).toContainText(`${open.length} open opportunities, each checked against the organiser's official page. Free, always.`);
    await expect(page.locator('footer')).toContainText('Grantbase never charges you to find or apply for an opportunity.');
  });

  test('search form submits to /browse?q= with the spec placeholder', async ({ page }) => {
    const input = page.locator('input[name=q]');
    await expect(input).toHaveAttribute('placeholder', 'Try “engineering scholarship” or “SIWES Lagos”');
    await expect(page.locator('form[role=search]')).toHaveAttribute('action', '/browse');
    await input.fill('hackathon');
    await page.locator('form[role=search] button[type=submit]').click();
    await page.waitForURL(/\/browse/);
  });

  test('after Search the browse URL still carries ?q= (spec: "submits to /browse?q=")', async ({ page }) => {
    known('QA-05', 'browse filter script calls history.replaceState with only filter params, dropping ?q= before Pagefind reads it');
    await page.locator('input[name=q]').fill('hackathon');
    await page.locator('form[role=search] button[type=submit]').click();
    await page.waitForURL(/\/browse/);
    await page.waitForLoadState('load');
    expect(new URL(page.url()).searchParams.get('q')).toBe('hackathon');
  });

  test('search field has a VISIBLE label (global rule: every form field has a visible label)', async ({ page }) => {
    known('QA-12', 'home search input only has a visually-hidden label');
    const lab = page.locator('label[for=q]');
    const box = await lab.boundingBox();
    expect((box?.width ?? 0) > 2 && (box?.height ?? 0) > 2, 'label is clipped to 1x1').toBe(true);
  });

  test('"Closing this week": only open dated listings within 7 days, soonest first, max 6', async ({ page }) => {
    const sec = page.locator('section[aria-labelledby=closing-h]');
    await expect(sec.locator('h2')).toHaveText('Closing this week');
    const titles = await sec.locator('article h3').allInnerTexts();
    expect(titles).toEqual(closingWeek.slice(0, 6).map((d) => d.programme_name));
    expect(titles.length).toBeLessThanOrEqual(6);
  });

  test('"Recently added": max 6, newest version first, open only', async ({ page }) => {
    const sec = page.locator('section[aria-labelledby=new-h]');
    await expect(sec.locator('h2')).toHaveText('Recently added');
    const titles = await sec.locator('article h3').allInnerTexts();
    const expected = [...open].sort((a, b) => b.version_id - a.version_id).slice(0, 6).map((d) => d.programme_name);
    expect(titles).toEqual(expected);
    expect(await page.locator('article h3', { hasText: 'Closed Research Grant' }).count()).toBe(0);
  });

  test('digest card links to /subscribe', async ({ page }) => {
    const c = page.locator('section.card', { hasText: 'Get the weekly digest' });
    await expect(c.getByRole('link', { name: 'Subscribe' })).toHaveAttribute('href', '/subscribe');
  });

  test('"Sponsored" never appears among organic cards', async ({ page }) => {
    await expect(page.locator('main')).not.toContainText(/sponsored/i);
  });

  test('?deleted=1 shows the status line', async ({ page }) => {
    await page.goto('/?deleted=1');
    const s = page.locator('#flash');
    await expect(s).toHaveAttribute('role', 'status');
    await expect(s).toBeVisible();
    await expect(s).toHaveText('Your account has been deleted.');
  });
});

test.describe('shared card', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/browse'); });

  test('type label · organisation, title link to /p/{slug}, summary', async ({ page }) => {
    const d = doc('fixture-open-scholarship');
    const c = card(page, d.programme_name);
    await expect(c).toContainText('Scholarship · Fixture Foundation (TEST)');
    await expect(c.locator('h3 a')).toHaveAttribute('href', '/p/fixture-open-scholarship');
    await expect(c).toContainText(d.summary);
  });

  test('countdown "Closes today" / "Closes tomorrow" copy', async ({ page }) => {
    await expect(card(page, 'Closing Today Award').locator('[data-countdown]')).toHaveText(specCountdown(doc('fixture-closing-today')));
    await expect(card(page, 'Closing Tomorrow Internship').locator('[data-countdown]')).toHaveText('Closes tomorrow');
  });

  test('countdown for several days reads "Closes in N days"', async ({ page }) => {
    known('QA-02', 'card badge says "N days left", spec says "Closes in N days"');
    for (const slug of ['fixture-closing-in-three-days', 'fixture-open-scholarship', 'fixture-multi-everything']) {
      const d = doc(slug);
      await expect(card(page, d.programme_name).locator('[data-countdown]')).toHaveText(specCountdown(d));
    }
  });

  test('rolling listing badge reads "Rolling"', async ({ page }) => {
    known('QA-02', 'rolling badge says "Rolling deadline", spec says "Rolling"');
    await expect(card(page, 'Rolling Training').locator('[data-countdown]')).toHaveText('Rolling');
  });

  test('a listing with no announced deadline is not labelled Rolling', async ({ page }) => {
    known('QA-03', 'no-deadline, non-rolling listing gets the "Rolling deadline" badge (countdownLabel treats null deadline as rolling)');
    await expect(card(page, 'Deadline Not Announced').locator('[data-countdown]')).not.toContainText('Rolling');
  });

  test('urgent token on badges closing within 7 days, not beyond', async ({ page }) => {
    const urgent = await card(page, 'Closing Tomorrow Internship').locator('.badge').first().evaluate((e) => getComputedStyle(e).color);
    const calm = await card(page, 'Conference Travel Grant').locator('.badge').first().evaluate((e) => getComputedStyle(e).color);
    expect(urgent).toBe('rgb(138, 75, 0)'); // --color-urgent
    expect(calm).not.toBe(urgent);
    // 6 days is within the urgent window (<= 7)
    const six = await card(page, 'Multi Discipline Hackathon').locator('[data-countdown]').evaluate((e) => e.className);
    expect(six).toContain('urgent');
  });

  test('fee badge "Application fee" uses the danger token; absent when no fee', async ({ page }) => {
    const fee = card(page, 'Fee Charging Competition').locator('.badge', { hasText: 'Application fee' });
    await expect(fee).toHaveText('Application fee');
    expect(await fee.evaluate((e) => getComputedStyle(e).color)).toBe('rgb(161, 38, 13)');
    await expect(card(page, 'Closing Today Award')).not.toContainText('Application fee');
  });

  test('funding labels; hidden when unknown', async ({ page }) => {
    await expect(card(page, 'Undergraduate Scholarship')).toContainText('Fully funded');
    await expect(card(page, 'Closing Today Award')).toContainText('Partly funded');
    await expect(card(page, 'Closing Tomorrow Internship')).toContainText('No funding');
    const unknown = await card(page, 'Organic Listing').innerText();
    expect(unknown).not.toMatch(/funded|No funding/);
  });

  test('summary is clamped to 2 lines', async ({ page }, info) => {
    if (info.project.name !== 'desktop-1280') known('QA-04', 'card summary is not line-clamped (docs/05 card: "summary (≤ 2 lines, clamp)")');
    const p = card(page, 'Extraordinarily Long Titled').locator('p', { hasText: 'deliberately long summary' });
    const { h, lh } = await p.evaluate((e) => ({ h: e.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(e).lineHeight) }));
    expect(h).toBeLessThanOrEqual(lh * 2 + 1);
  });

  test('long unbroken text does not overflow the card', async ({ page }) => {
    const c = card(page, 'Extraordinarily Long Titled');
    const { sw, cw } = await c.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
    expect(sw).toBeLessThanOrEqual(cw + 1);
  });
});
