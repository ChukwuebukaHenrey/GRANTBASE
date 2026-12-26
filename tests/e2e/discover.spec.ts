// S2 Discover (docs/05-screens.md, ADR-40). Filter oracle below is written from the spec, independent of packages/catalogue.
import { test, expect, SPONSORED_URL, OPEN, OPEN_BY_DEADLINE, BUILT_AT, watDays, known, doc } from './lib/base.ts';

type Q = { type?: string; discipline?: string; level?: string; closing?: 'week' | 'month'; nofee?: boolean };
const GENERIC = 'general';
function oracle(q: Q) {
  return OPEN.filter((d) => {
    if (q.type && d.type !== q.type) return false;
    if (q.discipline && !d.disciplines.includes(q.discipline) && !d.disciplines.includes(GENERIC)) return false;
    if (q.level && d.levels.length > 0 && !d.levels.includes(q.level) && !d.levels.includes('any')) return false;
    if (q.nofee && d.fee_required) return false;
    if (q.closing) { if (!d.deadline_at) return false; const n = watDays(d.deadline_at); if (n < 0 || n > (q.closing === 'week' ? 7 : 31)) return false; }
    return true;
  }).map((d) => d.programme_name).sort();
}
const shown = async (page: any) => (await page.locator('#results article:visible h3').allInnerTexts()).sort();
const HOME_TYPES = ['scholarship', 'grant', 'internship', 'fellowship'];

/** Phones keep the filters in a dialog behind a "Filters" button; desktop shows them in the sidebar. */
async function openFilters(page: any) {
  const btn = page.locator('#filters-open');
  if (await btn.isVisible()) { await btn.click(); await expect(page.locator('#filter-panel')).toHaveAttribute('role', 'dialog'); }
}
async function closeFilters(page: any) {
  if (await page.locator('#filters-open').isVisible()) await page.locator('#filters-done').click();
}
const chip = (page: any, type: string) => page.locator(`label.chip:has(input[name=type][value="${type}"])`);

test.describe('S2 discover', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/discover'); await page.waitForLoadState('load'); });

  test('header copy and labelled search', async ({ page }) => {
    await expect(page.locator('h1')).toHaveText('Discover opportunities');
    await expect(page.getByRole('search')).toBeVisible();
    await expect(page.locator('input[name=q]')).toHaveAttribute('maxlength', '200');
    const lab = page.locator('label[for=q]');
    await expect(lab).toHaveText('Search opportunities, topics or organisations');
    const box = await lab.boundingBox();
    expect((box?.width ?? 0) > 5 && (box?.height ?? 0) > 5, 'visible label (QA-12)').toBe(true);
    await expect(page.locator('input[name=q]')).toHaveCount(1);
    await expect(page.locator('[role=search] button[type=submit]')).toHaveText('Search');
  });

  test('count line is a live region and starts with all open listings; closed are excluded', async ({ page }) => {
    const c = page.locator('#count');
    await expect(c).toHaveText(`${OPEN.length} open`);
    const live = (await c.getAttribute('aria-live')) ?? (await c.getAttribute('role'));
    expect(['polite', 'status', 'assertive', 'alert']).toContain(live);
    expect((await shown(page)).length).toBe(OPEN.length);
    await expect(page.locator('#results')).not.toContainText('Closed Research Grant');
  });

  test('suggestions filter locally and an out-of-range page returns to matching results', async ({ page }) => {
    await page.evaluate(() => localStorage.setItem('gb.discovery', JSON.stringify({ types: ['scholarship'] })));
    await page.goto('/discover?suggested=1&page=99');
    const expected = oracle({ type: 'scholarship' });
    await expect(page.locator('#count')).toHaveText(`${expected.length} open`);
    expect(await shown(page)).toEqual(expected);
    await expect(page).toHaveURL(/\/discover\?suggested=1$/);
    await page.getByRole('button', { name: 'Remove My suggestions' }).click();
    await expect(page).toHaveURL(/\/discover$/);
    expect(await shown(page)).toEqual(oracle({}));
    await expect(page.locator('input[name=q]')).toBeFocused();
  });

  test('sort: deadline soonest first, rolling and undated last', async ({ page }) => {
    const titles = await page.locator('#results article h3').allInnerTexts();
    expect(titles).toEqual(OPEN_BY_DEADLINE.map((d) => d.programme_name));
  });

  test('?sort=recent orders newest version first (QA-08)', async ({ page }) => {
    await page.goto('/discover?sort=recent');
    await page.waitForLoadState('load');
    const titles = await page.locator('#results article h3').allInnerTexts();
    expect(titles).toEqual([...OPEN].sort((a, b) => b.version_id - a.version_id).map((d) => d.programme_name));
    await expect(page.locator('select[name=sort]')).toHaveValue('recent');
  });

  test('sort control offers the two spec options', async ({ page }) => {
    expect(await page.locator('select[name=sort] option').allInnerTexts()).toEqual(['Soonest deadline', 'Recently added']);
  });

  test('type chips: "All opportunities", the four categories, then any other live type', async ({ page }) => {
    const values = await page.locator('input[name=type]').evaluateAll((o: HTMLInputElement[]) => o.map((x) => x.value));
    const live = [...new Set(OPEN.map((d) => d.type))].filter((t) => !HOME_TYPES.includes(t)).sort();
    expect(values.slice(0, 5)).toEqual(['', ...HOME_TYPES]);
    expect(values.slice(5).sort()).toEqual(live);
    await expect(page.locator('input[name=type][value=""]')).toBeChecked();
    await expect(page.locator('label.chip', { hasText: 'All opportunities' })).toHaveCount(1);
    await expect(page.locator('#filters fieldset.chips input[type=radio]').first()).toHaveAttribute('type', 'radio');
  });

  test('filter controls: Field of study, Level, Closing, "No application fee", Clear all', async ({ page }) => {
    await openFilters(page);
    const f = page.locator('#filter-panel');
    for (const l of ['Field of study', 'Level', 'Closing']) await expect(f.locator('label', { hasText: new RegExp(`^${l}`) }).locator('select')).toHaveCount(1);
    await expect(f.getByRole('combobox', { name: 'Application fee' })).toHaveValue('');
    expect(await f.locator('select[name=cost] option').allInnerTexts()).toEqual(['Any fee status', 'No application fee', 'Fee required']);
    expect(await f.locator('select[name=closing] option').allInnerTexts()).toEqual(['Any time', 'This week', 'This month']);
    await expect(f.getByRole('button', { name: 'Clear all' })).toBeVisible();
  });

  test('Field options list only values present in live listings', async ({ page }) => {
    const disc = (await page.locator('select[name=discipline] option').evaluateAll((o: HTMLOptionElement[]) => o.map((x) => x.value))).filter(Boolean).sort();
    expect(disc).toEqual([...new Set(OPEN.flatMap((d) => d.disciplines))].filter((x) => x !== GENERIC).sort());
  });

  test('Level options list only levels present in live listings (QA-06)', async ({ page }) => {
    const lv = (await page.locator('select[name=level] option').evaluateAll((o: HTMLOptionElement[]) => o.map((x) => x.value))).filter(Boolean).sort();
    expect(lv).toEqual([...new Set(OPEN.flatMap((d) => d.levels))].filter((x) => x !== 'any').sort());
  });

  const combos: Array<[string, Q]> = [
    ['type=scholarship', { type: 'scholarship' }], ['type=fellowship', { type: 'fellowship' }], ['discipline=computing', { discipline: 'computing' }],
    ['level=200L', { level: '200L' }], ['level=graduate', { level: 'graduate' }], ['closing=week', { closing: 'week' }], ['closing=month', { closing: 'month' }],
    ['nofee', { nofee: true }], ['type=fellowship + closing=month', { type: 'fellowship', closing: 'month' }],
  ];
  for (const [name, q] of combos) {
    test(`filter ${name} shows exactly the spec-derived set and updates the count`, async ({ page }) => {
      if (q.type) await chip(page, q.type).click();
      await openFilters(page);
      const f = page.locator('#filter-panel');
      if (q.discipline) await f.locator('select[name=discipline]').selectOption(q.discipline);
      if (q.level) await f.locator('select[name=level]').selectOption(q.level);
      if (q.closing) await f.locator('select[name=closing]').selectOption(q.closing);
      if (q.nofee) await f.locator('select[name=cost]').selectOption('nofee');
      await closeFilters(page);
      const exp = oracle(q);
      expect(await shown(page)).toEqual(exp);
      await expect(page.locator('#count')).toHaveText(`${exp.length} open`);
    });
  }

  test('filters are mirrored in the URL and a shared URL restores them', async ({ page }) => {
    await chip(page, 'fellowship').click();
    await openFilters(page);
    await page.locator('select[name=closing]').selectOption('month');
    await closeFilters(page);
    await expect.poll(() => new URL(page.url()).searchParams.get('type')).toBe('fellowship');
    expect(new URL(page.url()).searchParams.get('closing')).toBe('month');
    await page.goto('/discover?type=scholarship&closing=month&nofee=1');
    await expect(page.locator('input[name=type][value=scholarship]')).toBeChecked();
    await expect(page.locator('select[name=closing]')).toHaveValue('month');
    await expect(page.locator('select[name=cost]')).toHaveValue('nofee');
    expect(await shown(page)).toEqual(oracle({ type: 'scholarship', closing: 'month', nofee: true }));
  });

  test('empty state (filters): copy, links, live region; Clear filters restores the list', async ({ page }) => {
    await page.goto('/discover?type=scholarship&closing=week');
    const wrap = page.locator('#empty');
    const body = page.locator('#empty-body');
    await expect(body).toBeVisible();
    await expect(body).toContainText('No open opportunities match these filters.');
    await expect(body).toContainText('Clear filters or get the weekly digest so you hear about new ones.');
    await expect(body.getByRole('link', { name: 'get the weekly digest' })).toHaveAttribute('href', '/subscribe');
    await expect(page.locator('#count')).toHaveText('0 open');
    // announced: the wrapper that stays in the DOM is a live region (QA-07)
    const live = (await wrap.getAttribute('role')) ?? (await wrap.getAttribute('aria-live'));
    expect(['status', 'polite', 'alert', 'assertive']).toContain(live);
    await body.getByRole('link', { name: 'Clear filters' }).click();
    await expect(page.locator('#count')).toHaveText(`${OPEN.length} open`);
    await expect(body).toBeHidden();
    expect(new URL(page.url()).search).toBe('');
  });

  test('empty state (search only): "No matches for “…”." and "Clear the search"', async ({ page }) => {
    await page.goto('/discover?q=zzqxv');
    await expect(page.locator('#empty-body')).toContainText('No matches for “zzqxv”.');
    await expect(page.locator('#empty-body')).toContainText('Clear the search or get the weekly digest');
    await expect(page.locator('#count')).toHaveText('0 open');
    await page.locator('#empty-body').getByRole('link', { name: 'Clear the search' }).click();
    await expect(page.locator('#count')).toHaveText(`${OPEN.length} open`);
    await expect(page.locator('input[name=q]')).toHaveValue('');
  });

  test('typing a query and pressing Search filters the cards and mirrors ?q=', async ({ page }) => {
    await page.locator('input[name=q]').fill('Hackathon');
    await page.locator('[role=search] button[type=submit]').click();
    await expect(page.locator('#results article:visible h3', { hasText: 'Multi Discipline Hackathon' })).toHaveCount(1);
    await expect(page.locator('#results article:visible h3', { hasText: 'Closing Today Award' })).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get('q')).toBe('Hackathon');
  });

  test('landing on /discover?q=… runs the search (QA-05)', async ({ page }) => {
    await page.goto('/discover?q=Hackathon');
    await page.waitForLoadState('load');
    await expect(page.locator('input[name=q]')).toHaveValue('Hackathon');
    await expect(page.locator('#results article:visible h3', { hasText: 'Multi Discipline Hackathon' })).toHaveCount(1);
    expect(await page.locator('#results article:visible').count()).toBeLessThan(OPEN.length);
  });

  test('search and filters combine (AND): a search never silently broadens the filters', async ({ page }) => {
    await page.goto('/discover?q=Hackathon&type=fellowship');
    await page.waitForLoadState('load');
    await expect(page.locator('#results article:visible')).toHaveCount(0); // the only hackathon is not a fellowship
    await expect(page.locator('#empty-body')).toContainText('No open opportunities match these filters.');
  });

  test('a card past its deadline since the build is hidden by the page script (GB-F-024)', async ({ page }) => {
    await page.clock.setFixedTime(new Date(BUILT_AT.getTime() + 2 * 86_400_000));
    await page.goto('/discover');
    await page.waitForLoadState('load');
    const expected = OPEN.filter((d) => !d.deadline_at || watDays(d.deadline_at) >= 2).length;
    await expect(page.locator('#count')).toHaveText(`${expected} open`);
    await expect(page.locator('#results article:visible h3', { hasText: 'Closing Tomorrow Internship' })).toHaveCount(0);
  });
});

test.describe('ADR-40: /browse redirects to /discover with the query kept', () => {
  test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-1280', 'viewport-independent'); });
  for (const from of ['/browse', '/browse.html']) {
    test(`${from}?type=scholarship&q=a → 301 /discover?type=scholarship&q=a`, async ({ request }) => {
      const r = await request.get(`${from}?type=scholarship&q=a`, { maxRedirects: 0 });
      expect(r.status()).toBe(301);
      expect(r.headers()['location']).toBe('/discover?type=scholarship&q=a');
    });
  }
  test('following the redirect in a browser lands on /discover with the type selected', async ({ page }) => {
    await page.goto('/browse?type=fellowship');
    await page.waitForURL(/\/discover\?type=fellowship/);
    await expect(page.locator('input[name=type][value=fellowship]')).toBeChecked();
    expect(await shown(page)).toEqual(oracle({ type: 'fellowship' }));
  });
  test('/discover itself is served directly (200), not redirected', async ({ request }) => {
    expect((await request.get('/discover', { maxRedirects: 0 })).status()).toBe(200);
  });
});

test.describe('S2 mobile filter dialog (phones)', () => {
  test.beforeEach(async ({ page }, info) => { test.skip(info.project.name === 'desktop-1280', 'the dialog is the phone layout'); await page.goto('/discover'); await page.waitForLoadState('load'); });

  test('Filters button opens a modal dialog with focus inside; Esc closes it and focus returns to the button', async ({ page }) => {
    const btn = page.locator('#filters-open');
    await expect(btn).toBeVisible();
    await expect(btn).toContainText('Filters');
    await expect(page.locator('#filter-panel')).toBeHidden();
    await btn.click();
    const panel = page.locator('#filter-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('role', 'dialog');
    await expect(panel).toHaveAttribute('aria-modal', 'true');
    expect(await page.evaluate(() => !!document.activeElement?.closest('#filter-panel'))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(btn).toBeFocused();
  });

  test('focus is trapped: Tab and Shift+Tab never leave the dialog', async ({ page }) => {
    await page.locator('#filters-open').click();
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement?.closest('#filter-panel')), `Tab #${i + 1} left the dialog`).toBe(true);
    }
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await page.evaluate(() => !!document.activeElement?.closest('#filter-panel')), `Shift+Tab #${i + 1} left the dialog`).toBe(true);
    }
  });

  test('button shows "({n} applied)"; Show results closes; Clear all resets filters and the count', async ({ page }) => {
    const btn = page.locator('#filters-open');
    await expect(page.locator('#applied')).toBeHidden(); // nothing applied: the button just says "Filters"
    await btn.click();
    await page.locator('select[name=level]').selectOption('200L');
    await page.locator('select[name=cost]').selectOption('nofee');
    await page.getByRole('button', { name: 'Show results' }).click();
    await expect(page.locator('#filter-panel')).toBeHidden();
    await expect(btn).toBeFocused();
    await expect(btn).toHaveText(/Filters\s*\(2 applied\)/);
    expect(await shown(page)).toEqual(oracle({ level: '200L', nofee: true }));
    await btn.click();
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(page.locator('select[name=level]')).toHaveValue('');
    await expect(page.locator('select[name=cost]')).toHaveValue('');
    await expect(page.locator('#applied')).toBeHidden();
    await expect(page.locator('#count')).toHaveText(`${OPEN.length} open`);
  });

  test('the Close button also returns focus to the Filters button', async ({ page }) => {
    await page.locator('#filters-open').click();
    await page.locator('#filters-close').click();
    await expect(page.locator('#filters-open')).toBeFocused();
  });
});

test.describe('S2 desktop layout', () => {
  test('sidebar "Refine results" is shown; no Filters button, no modal', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop-1280', 'desktop only');
    await page.goto('/discover');
    await expect(page.locator('#filters-open')).toBeHidden();
    await expect(page.locator('#filter-panel h2')).toHaveText('Refine results');
    await expect(page.locator('#filter-panel')).toBeVisible();
    await expect(page.locator('#filter-panel')).not.toHaveAttribute('aria-modal', 'true');
  });
});

test('large directory loads the index on demand and restores the page and focused result', async ({ page }) => {
  let requests = 0;
  page.on('request', r => { if (r.url().endsWith('/discover-catalogue.json')) requests++; });
  await page.goto(SPONSORED_URL + '/discover');
  await expect(page.locator('#results article')).toHaveCount(24);
  expect(requests).toBe(0);
  await chip(page, 'training').click();
  const total = oracle({ type: 'training' }).length + 25;
  await expect(page.locator('#count')).toHaveText(`${total} open`);
  expect(requests).toBe(1);
  await page.locator('#next-page').click();
  await expect(page).toHaveURL(/discover\?type=training&page=2$/);
  await expect(page.locator('#results article')).toHaveCount(total - 24);
  await expect(page.locator('#results-h')).toBeFocused();
  const result = page.locator('#results h3 a').first();
  const title = await result.innerText();
  await result.click();
  await page.locator('.crumbs a').first().click();
  await expect(page.locator('#page-number')).toHaveText('Page 2 of 2');
  await expect(result).toHaveText(title);
  await expect(result).toBeFocused();
  await page.locator('#previous-page').click();
  await expect(page.locator('#results article')).toHaveCount(24);
  await page.goBack();
  await expect(result).toHaveText(title);
});

test.describe('S2 without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('large directory has working static pagination', async ({ page }) => {
    await page.goto(SPONSORED_URL + '/discover');
    await page.locator('#next-page').click();
    await expect(page).toHaveURL(/\/discover\/2$/);
    await expect(page.locator('#results article')).toHaveCount(OPEN.length + 25 - 24);
    await page.locator('#previous-page').click();
    await expect(page.locator('#results article')).toHaveCount(24);
  });

  test('all cards shown, Filters button not shown, filters inert, empty message hidden', async ({ page }) => {
    await page.goto('/discover');
    await expect(page.locator('#results article')).toHaveCount(OPEN.length);
    await expect(page.locator('#results article:visible')).toHaveCount(OPEN.length);
    await expect(page.locator('#count')).toHaveText(`${OPEN.length} open`);
    await expect(page.locator('#empty-body')).toBeHidden();
    await expect(page.locator('#filters-open')).toBeHidden();
    await page.locator('label.chip', { hasText: 'Scholarship' }).click(); // no handler: nothing may change
    await expect(page.locator('#results article:visible')).toHaveCount(OPEN.length);
  });
});
void known; void doc;

test('live search, funding and individual removal preserve the rest of the query', async ({ page }) => {
  await page.goto('/discover?funded=1&sort=recent');
  const fully = OPEN.filter(d => d.funding_level === 'full');
  expect(fully.length).toBeGreaterThan(0);
  expect(await shown(page)).toEqual(fully.map(d => d.programme_name).sort());
  await page.locator('#q').fill('scholarships');
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('scholarships');
  await expect(page.locator('#results article[data-type=scholarship]:visible').first()).toBeVisible();
  await page.getByRole('button', { name: 'Remove Fully funded' }).click();
  await expect(page.locator('#q')).toHaveValue('scholarships');
  await expect(page.locator('[name=sort]')).toHaveValue('recent');
  expect(new URL(page.url()).searchParams.has('funded')).toBe(false);
  await page.locator('#q').fill('');
  await expect(page.locator('#count')).toHaveText(OPEN.length + ' open');
});

test('category totals respond to search and the detail breadcrumb restores the result set', async ({ page }) => {
  await page.goto('/discover?type=scholarship&sort=recent');
  const title = doc('fixture-open-scholarship').programme_name;
  await page.locator('#q').fill(title);
  const selected = chip(page, 'scholarship');
  await expect(selected.locator('small')).toHaveText('1');
  await expect(page.locator('#results article:visible')).toHaveCount(1);
  const previous = page.url();
  await page.locator('#results article:visible h3 a').click();
  await page.locator('.crumbs a').first().click();
  await expect(page).toHaveURL(previous);
  await expect(page.locator('#q')).toHaveValue(title);
  await expect(page.locator('#results article:visible h3')).toHaveText(title);
});

test('paid placements stay separate and respect application fee filters', async ({page}) => {
  await page.goto(SPONSORED_URL + '/discover?placements=1');
  await expect(page.locator('.sponsored-slot')).toBeVisible();
  await expect(page.locator('#count')).toHaveText('1 open');
  await expect(page.locator('#results article')).toHaveCount(0);
  await page.goto('/discover?placements=1');
  await expect(page.locator('.sponsored-slot')).toHaveCount(0);
  await expect(page.locator('input[name=placements]')).toBeHidden();
  await expect(page.locator('#empty-title')).toHaveText('No active paid placements match these filters.');
  await expect(page.locator('#count')).toHaveText('0 open');
  await page.goto('/discover?paid=1');
  await expect(page.locator('#results article h3')).toHaveText([doc('fixture-closing-in-three-days').programme_name]);
  await page.goto('/discover?fee=1');
  await expect(page.locator('#results article')).toHaveCount(OPEN.filter(d => d.fee_required).length);
  await openFilters(page);
  await page.locator('select[name=cost]').selectOption('nofee');
  await expect(page.locator('select[name=cost]')).toHaveValue('nofee');
  await expect(page).toHaveURL(/nofee=1$/);
  await page.locator('select[name=cost]').selectOption('fee');
  await expect(page).toHaveURL(/\?fee=1$/);
  await closeFilters(page);
  await page.getByRole('button', { name: 'Remove Fee required' }).click();
  await expect(page.locator('select[name=cost]')).toHaveValue('');
  await expect(page).toHaveURL(/\/discover$/);
});

test('listing breadcrumb keeps filters if the page modules never load', async ({ page }) => {
  await page.goto('/discover?type=scholarship&sort=recent');
  const title = doc('fixture-open-scholarship').programme_name;
  await page.locator('#q').fill(title);
  await expect(page.locator('#results article:visible')).toHaveCount(1);
  await expect(page).toHaveURL(/q=.+&type=scholarship&sort=recent/);
  const previous = page.url();
  await page.route('**/_astro/*.js', route => route.abort());
  await page.locator('#results article:visible h3 a').click();
  const back = page.locator('.crumbs a').first();
  await expect(back).toHaveAttribute('href', previous.slice(new URL(previous).origin.length));
  await page.unroute('**/_astro/*.js');
  await back.click();
  await expect(page).toHaveURL(previous);
  await expect(page.locator('#q')).toHaveValue(title);
});
