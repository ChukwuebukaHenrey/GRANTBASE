// S1 Home + shared card component (docs/05-screens.md, docs/11-visual-handoff.md). Expectations come from the spec text, not from the page.
import { test, expect, OPEN, OPEN_BY_DEADLINE, doc, specCountdown, known, EMPTY_URL, SPONSORED_URL, CLAY_BG, DANGER_TEXT, FORBIDDEN_TEXT } from './lib/base.ts';

const card = (page: any, name: string) => page.locator('article.card', { hasText: name });
const TYPE_LABELS: Record<string, string> = { scholarship: 'Scholarship', grant: 'Grant', internship: 'Internship', fellowship: 'Fellowship' };
const CATEGORIES = [['Scholarships', 'scholarship'], ['Competitions', 'competition'], ['Internships', 'internship'], ['Fellowships', 'fellowship']] as const;
const featuredSection = (page: any) => page.locator('section[aria-labelledby=feat-h]');
const spotlightSection = (page: any) => page.locator('section[aria-labelledby=spot-h]');

test.describe('S1 home', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/'); });

  test('H1, hero actions and trust line copy', async ({ page }) => {
    await expect(page.locator('h1')).toHaveText('Find your next opportunity.');
    await expect(page.locator('main').getByRole('link', { name: 'View all opportunities' }).first()).toHaveAttribute('href', '/discover');
    await expect(page.locator('main').getByRole('link', { name: 'How it works' })).toHaveAttribute('href', '/about/verification');
    await expect(page.locator('footer')).toContainText('Grantbase never charges you to find or apply for an opportunity.');
  });

  test('search form: visible label, spec placeholder, GET /discover?q=', async ({ page }) => {
    const form = page.locator('form[role=search]');
    await expect(form).toHaveAttribute('action', '/discover');
    await expect(form.locator('label')).toHaveText('Search opportunities');
    const lab = await form.locator('label').boundingBox();
    expect((lab?.width ?? 0) > 5 && (lab?.height ?? 0) > 5, 'label must be visible, not clipped').toBe(true); // QA-12
    await expect(form.locator('input[name=q]')).toHaveAttribute('placeholder', 'e.g. law scholarship');
    await form.locator('input[name=q]').fill('hackathon');
    await form.locator('button[type=submit]').click();
    await page.waitForURL(/\/discover\?q=hackathon/);
    expect(new URL(page.url()).searchParams.get('q')).toBe('hackathon'); // QA-05: the query survives
    await expect(page.locator('input[name=q]')).toHaveValue('hackathon');
  });

  test('category browser: four tiles link to /discover?type=<type>; "Browse all" to /discover', async ({ page }) => {
    const cat = page.locator('section[aria-labelledby=cat-h]');
    await expect(cat.locator('h2')).toHaveText('Browse by category');
    for (const [title, type] of CATEGORIES) await expect(cat.getByRole('link', { name: new RegExp(`\\d+ open ${title}`) })).toHaveAttribute('href', `/discover?type=${type}`);
    for (const [, type] of CATEGORIES) {
      const count = OPEN.filter((d) => d.type === type).length;
      await expect(cat.locator(`a[data-type="${type}"] .total`)).toHaveText(`${count} open`);
    }
    await expect(cat.locator('a[href^="/discover?type="]')).toHaveCount(4);
    await expect(cat.getByRole('link', { name: 'View all opportunities' })).toHaveAttribute('href', '/discover');
    const links = await cat.locator('a').evaluateAll((els) => els.map((el) => ({
      name: el.getAttribute('aria-label') || el.textContent?.replace(/\s+/g, ' ').trim() || '',
      visible: el.textContent?.replace(/\s+/g, ' ').trim() || '',
    })));
    expect(new Set(links.map((link) => link.name)).size).toBe(links.length);
    for (const link of links) expect(link.name).toContain(link.visible);
  });

  test('clicking a category selects that type on /discover; opening a card and going Back restores it', async ({ page }) => {
    await page.locator('section[aria-labelledby=cat-h]').getByRole('link', { name: /^\d+ open Fellowships$/ }).click();
    await page.waitForURL(/\/discover\?type=fellowship/);
    await expect(page.locator('input[name=type][value=fellowship]')).toBeChecked();
    const expected = OPEN.filter((d) => d.type === 'fellowship').map((d) => d.programme_name).sort();
    expect(expected.length).toBeGreaterThan(0);
    expect((await page.locator('#results article:visible h3').allInnerTexts()).sort()).toEqual(expected);
    await page.locator('#results article:visible h3 a').first().click();
    await page.waitForURL(/\/p\//);
    await page.goBack();
    await page.waitForLoadState('load');
    expect(new URL(page.url()).searchParams.get('type')).toBe('fellowship');
    await expect(page.locator('input[name=type][value=fellowship]')).toBeChecked();
    expect((await page.locator('#results article:visible h3').allInnerTexts()).sort()).toEqual(expected);
  });

  test('a category with no open listing is still selectable and shows the honest empty state', async ({ page }) => {
    await expect(page.locator('.tiles [data-type=grant]')).toHaveCount(0);
    await page.locator('section[aria-labelledby=cat-h] a[href="/discover"]').click();
    await page.waitForURL(url => url.pathname === '/discover', { waitUntil: 'load' });
    await page.locator('label[data-type=grant]').click();
    await page.waitForURL(/\/discover\?type=grant/);
    await expect(page.locator('input[name=type][value=grant]')).toBeChecked();
    expect(OPEN.filter((d) => d.type === 'grant').length).toBe(0);
    await expect(page.locator('#results article:visible')).toHaveCount(0);
    await expect(page.locator('#empty-body')).toContainText('No open opportunities match these filters.');
  });

  test('field shortcuts match live Discover options and open a filtered list', async ({ page }) => {
    const fields = page.locator('section[aria-labelledby=fields-h]');
    const links = fields.locator('a[href^="/discover?discipline="]');
    const expected = [...new Set(OPEN.flatMap((d) => d.disciplines))].filter((field) => field !== 'general');
    const values = await links.evaluateAll((anchors: HTMLAnchorElement[]) => anchors.map((a) => new URL(a.href).searchParams.get('discipline')));
    expect(values.sort()).toEqual(expected.sort());
    await fields.locator('a[href="/discover?discipline=computing"]').click();
    await expect(page.locator('select[name=discipline]')).toHaveValue('computing');
    const matches = OPEN.filter((d) => d.disciplines.includes('computing') || d.disciplines.includes('general'));
    await expect(page.locator('#results article:visible')).toHaveCount(matches.length);
  });

  test('spotlight shows the open listing that closes soonest', async ({ page }) => {
    const sec = spotlightSection(page);
    await expect(sec).toContainText('Opportunity spotlight');
    await expect(sec.locator('article')).toHaveCount(1);
    await expect(sec.locator('article h3')).toHaveText(OPEN_BY_DEADLINE[0].programme_name);
    await expect(sec.locator('article h3 a')).toHaveAttribute('href', `/p/${OPEN_BY_DEADLINE[0].programme_slug}/${OPEN_BY_DEADLINE[0].cycle_id}`);
  });

  test('featured: H2, at most 3 real open cards, mixed types, spotlight not repeated, no closed rows', async ({ page }) => {
    const sec = featuredSection(page);
    await expect(sec.locator('h2')).toHaveText('Featured opportunities');
    const titles = await sec.locator('article h3').allInnerTexts();
    expect(titles.length).toBeGreaterThan(0);
    expect(titles.length).toBeLessThanOrEqual(3);
    const spot = OPEN_BY_DEADLINE[0];
    const rows = titles.map((t) => OPEN.find((d) => d.programme_name === t));
    expect(rows.every(Boolean), `featured titles must all be fixture open rows: ${titles}`).toBe(true);
    expect(titles).not.toContain(spot.programme_name);
    expect(new Set(rows.map((r) => r!.type)).size, 'mix of types').toBe(rows.length);
    expect(titles.join('|')).not.toMatch(/Closed (Research Grant|Annual Prize)/);
    await expect(sec.getByRole('link', { name: 'View all opportunities' })).toHaveAttribute('href', '/discover');
    expect(await page.locator('article.card').count(), 'listing previews never exceed 6').toBeLessThanOrEqual(6);
  });

  test('digest card links to /subscribe (a link, not a form)', async ({ page }) => {
    const c = page.locator('section.card', { hasText: 'Get the weekly digest' });
    await expect(c.getByRole('link', { name: 'Subscribe' })).toHaveAttribute('href', '/subscribe');
    await expect(c.locator('form')).toHaveCount(0);
  });

  test('no sponsored slot and no template filler on the default catalogue', async ({ page }) => {
    await expect(page.locator('main')).not.toContainText(/sponsored/i);
    expect(await page.locator('body').innerText()).not.toMatch(FORBIDDEN_TEXT);
  });

  test('?deleted=1 shows the status line', async ({ page }) => {
    await page.goto('/?deleted=1');
    const s = page.locator('#flash');
    await expect(s).toHaveAttribute('role', 'status');
    await expect(s).toBeVisible();
    await expect(s).toHaveText('Your account has been deleted.');
  });
});

test.describe('S1 home states', () => {
  test('empty catalogue: honest spotlight and featured copy, zero cards, no filler', async ({ page }) => {
    await page.goto(`${EMPTY_URL}/`);
    await expect(page.locator('.tiles')).toHaveCount(0);
    await expect(spotlightSection(page).locator('h2')).toHaveText('Nothing to spotlight yet');
    await expect(spotlightSection(page)).toContainText("New opportunities appear here once an editor has checked them against the organiser's official page. Get the weekly digest to hear when they do.".replace("'", '’'));
    await expect(featuredSection(page)).toContainText('There are no open listings right now. We only show opportunities an editor has checked; new ones are added every week.');
    await expect(page.locator('article')).toHaveCount(0);
    await expect(page.locator('section[aria-labelledby=fields-h]')).toHaveCount(0);
    expect(await page.locator('body').innerText()).not.toMatch(FORBIDDEN_TEXT);
    await expect(page.locator('main')).not.toContainText(/sponsored/i);
  });

  test('empty catalogue: /discover says there are no open listings and shows no cards', async ({ page }) => {
    await page.goto(`${EMPTY_URL}/discover`);
    await expect(page.locator('main')).toContainText('There are no open listings right now.');
    await expect(page.locator('main')).toContainText('We only list opportunities an editor has checked against the organiser’s official page. Get the weekly digest to hear about new ones.');
    await expect(page.locator('#empty-body')).toBeHidden(); // the "filters match nothing" box is not shown for an empty catalogue
    await expect(page.locator('#results article')).toHaveCount(0);
    await expect(page.locator('#count')).toHaveText('0 open');
    expect(await page.locator('body').innerText()).not.toMatch(FORBIDDEN_TEXT);
  });

  test('sponsored slot: labelled "Sponsored", separate from the organic spotlight and featured cards', async ({ page }) => {
    await page.goto(`${SPONSORED_URL}/`);
    const slot = page.locator('.sponsored-slot');
    await expect(slot).toHaveCount(1);
    await expect(slot.locator('article')).toHaveCount(1);
    await expect(slot.locator('article')).toContainText('Sponsored');
    const sponsoredTitle = doc('fixture-organic-listing').programme_name;
    await expect(slot.locator('article h3')).toHaveText(sponsoredTitle);
    for (const sec of [featuredSection(page), spotlightSection(page)]) {
      await expect(sec).not.toContainText(/sponsored/i);
      await expect(sec.locator('article h3', { hasText: sponsoredTitle })).toHaveCount(0);
    }
    expect(await page.locator('article', { hasText: 'Sponsored' }).count()).toBe(1);
  });

  test('sponsored slot on /discover: one labelled card above, none inside the organic list', async ({ page }) => {
    await page.goto(`${SPONSORED_URL}/discover`);
    const slot = page.locator('.sponsored-slot');
    await expect(slot).toHaveCount(1);
    await expect(slot.locator('article')).toContainText('Sponsored');
    await expect(page.locator('#results')).not.toContainText(/sponsored/i);
    await expect(page.locator('#results article')).toHaveCount(24);
    await expect(page.locator('#count')).toHaveText(`${OPEN.length + 25} open`);
  });
});

test.describe('shared card', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/discover'); });

  test('type pill, organisation, title link to the exact application cycle, summary', async ({ page }) => {
    const d = doc('fixture-open-scholarship');
    const c = card(page, d.programme_name);
    await expect(c.locator('.badges').first()).toContainText(TYPE_LABELS[d.type]);
    await expect(c).toContainText(d.org_name);
    await expect(c.locator('h3 a')).toHaveAttribute('href', `/p/${d.programme_slug}/${d.cycle_id}`);
    await expect(c).toContainText(d.summary);
  });

  test('card footer states when it was checked, in the spec form', async ({ page }) => {
    const c = card(page, doc('fixture-open-scholarship').programme_name);
    await expect(c).toContainText(/Checked \d{1,2} [A-Z][a-z]{2} \d{4} against the official page/);
  });

  test('countdown "Closes today" / "Closes tomorrow" copy', async ({ page }) => {
    await expect(card(page, 'Closing Today Award').locator('[data-countdown]')).toHaveText(specCountdown(doc('fixture-closing-today')));
    await expect(card(page, 'Closing Tomorrow Internship').locator('[data-countdown]')).toHaveText('Closes tomorrow');
  });

  test('countdown for several days reads "Closes in N days" (QA-02)', async ({ page }) => {
    for (const slug of ['fixture-closing-in-three-days', 'fixture-open-scholarship', 'fixture-multi-everything']) {
      const d = doc(slug);
      await expect(card(page, d.programme_name).locator('[data-countdown]')).toHaveText(specCountdown(d));
    }
  });

  test('rolling listing badge reads "Rolling" (QA-02)', async ({ page }) => {
    await expect(card(page, 'Rolling Training').locator('[data-countdown]')).toHaveText('Rolling');
  });

  test('a listing with no announced deadline reads "Deadline not announced", never Rolling (QA-03)', async ({ page }) => {
    await expect(card(page, 'Deadline Not Announced').locator('[data-countdown]')).toHaveText('Deadline not announced');
  });

  test('clay badge when closing within 7 days, not beyond', async ({ page }) => {
    const bg = (name: string) => card(page, name).locator('[data-countdown]').evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(await bg('Closing Tomorrow Internship')).toBe(CLAY_BG);
    expect(await bg('Multi Discipline Hackathon')).toBe(CLAY_BG);   // 6 days is inside the 7-day window
    expect(await bg('Undergraduate Scholarship')).not.toBe(CLAY_BG); // 20 days
    expect(await bg('Conference Travel Grant')).not.toBe(CLAY_BG);   // 45 days
  });

  test('fee badge "Application fee" uses the danger token; absent when no fee', async ({ page }) => {
    const fee = card(page, 'Fee Charging Competition').locator('.badge', { hasText: 'Application fee' });
    await expect(fee).toHaveText('Application fee');
    expect(await fee.evaluate((e) => getComputedStyle(e).color)).toBe(DANGER_TEXT);
    await expect(card(page, 'Closing Today Award')).not.toContainText('Application fee');
  });

  test('funding labels; hidden when unknown', async ({ page }) => {
    await expect(card(page, 'Undergraduate Scholarship')).toContainText('Fully funded');
    await expect(card(page, 'Closing Today Award')).toContainText('Partly funded');
    await expect(card(page, 'Closing Tomorrow Internship')).toContainText('No funding');
    const unknown = await card(page, 'Organic Listing').innerText();
    expect(unknown).not.toMatch(/funded|No funding/);
  });

  test('cards show a complete brief with the benefit and omit unrecorded levels', async ({ page }) => {
    const long = card(page, 'Extraordinarily Long Titled');
    const summary = long.locator('.summary');
    await expect(summary).toBeVisible();
    await expect(summary).toHaveText(doc('fixture-long-title').summary);
    expect(await summary.evaluate(e => e.scrollHeight <= e.clientHeight + 1)).toBeTruthy();
    await expect(long).not.toContainText('Level not stated');
    const c = card(page, 'Undergraduate Scholarship');
    for (const selector of ['.summary', '.award', '.context', '.view-details']) await expect(c.locator(selector)).toBeVisible();
    await expect(c.locator('.award')).toContainText(doc('fixture-open-scholarship').benefit);
    await expect(card(page, 'Fee Charging Competition').locator('.fee-note')).toContainText('₦5,000');
  });

  test('long unbroken text does not overflow the card', async ({ page }) => {
    const c = card(page, 'Extraordinarily Long Titled');
    const { sw, cw } = await c.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
    expect(sw).toBeLessThanOrEqual(cw + 1);
  });

  test('the whole card is one click target: title link only, no second control', async ({ page }) => {
    const c = card(page, doc('fixture-open-scholarship').programme_name);
    await expect(c.locator('a, button')).toHaveCount(1);
  });
});
void known;
