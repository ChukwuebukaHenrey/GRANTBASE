// S2 Browse + search (docs/05-screens.md). Filter oracle below is written from the spec, independent of packages/catalogue.
import { test as base, expect, OPEN, watDays, known, isolate } from './lib/base.ts';

const test = base;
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

test.describe('S2 browse', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/browse'); await page.waitForLoadState('load'); });

  test('count line is a live region and starts with all open listings; closed are excluded', async ({ page }) => {
    const c = page.locator('#count');
    await expect(c).toHaveText(`${OPEN.length} open`);
    const live = (await c.getAttribute('aria-live')) ?? (await c.getAttribute('role'));
    expect(['polite', 'status', 'assertive', 'alert']).toContain(live);
    expect((await shown(page)).length).toBe(OPEN.length);
    await expect(page.locator('#results')).not.toContainText('Closed Research Grant');
  });

  test('sort: deadline soonest first, rolling and undated last', async ({ page }) => {
    const titles = await page.locator('#results article h3').allInnerTexts();
    const exp = [...OPEN].sort((a, b) => (a.deadline_at ? Date.parse(a.deadline_at) : Infinity) - (b.deadline_at ? Date.parse(b.deadline_at) : Infinity) || a.programme_name.localeCompare(b.programme_name)).map((d) => d.programme_name);
    expect(titles).toEqual(exp);
  });

  test('filter row: Type, Field, Level, Closing selects and "No application fee"', async ({ page }) => {
    const f = page.locator('#filters');
    for (const l of ['Type', 'Field', 'Level', 'Closing']) await expect(f.locator('label', { hasText: new RegExp(`^${l}`) }).locator('select')).toHaveCount(1);
    await expect(f.locator('label', { hasText: 'No application fee' }).locator('input[type=checkbox]')).toHaveCount(1);
    const closing = await f.locator('select[name=closing] option').allInnerTexts();
    expect(closing).toEqual(['Any time', 'This week', 'This month']);
  });

  test('Type and Field options list only values present in live listings', async ({ page }) => {
    const types = (await page.locator('select[name=type] option').evaluateAll((o: HTMLOptionElement[]) => o.map((x) => x.value))).filter(Boolean).sort();
    expect(types).toEqual([...new Set(OPEN.map((d) => d.type))].sort());
    const disc = (await page.locator('select[name=discipline] option').evaluateAll((o: HTMLOptionElement[]) => o.map((x) => x.value))).filter(Boolean).sort();
    expect(disc).toEqual([...new Set(OPEN.flatMap((d) => d.disciplines))].filter((x) => x !== GENERIC).sort());
  });

  test('Level options list only levels present in live listings', async ({ page }) => {
    known('QA-06', 'Level options are a hard-coded list (incl. final_year, nysc, 300L..) rather than the levels in live listings');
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
      const f = page.locator('#filters');
      if (q.type) await f.locator('select[name=type]').selectOption(q.type);
      if (q.discipline) await f.locator('select[name=discipline]').selectOption(q.discipline);
      if (q.level) await f.locator('select[name=level]').selectOption(q.level);
      if (q.closing) await f.locator('select[name=closing]').selectOption(q.closing);
      if (q.nofee) await f.locator('input[name=nofee]').check();
      const exp = oracle(q);
      expect(await shown(page)).toEqual(exp);
      await expect(page.locator('#count')).toHaveText(`${exp.length} open`);
    });
  }

  test('filters are mirrored in the URL and a shared URL restores them', async ({ page }) => {
    await page.locator('select[name=type]').selectOption('fellowship');
    await page.locator('select[name=closing]').selectOption('month');
    await expect.poll(() => new URL(page.url()).search).toContain('type=fellowship');
    expect(new URL(page.url()).searchParams.get('closing')).toBe('month');
    await page.goto('/browse?type=scholarship&closing=month');
    await expect(page.locator('select[name=type]')).toHaveValue('scholarship');
    await expect(page.locator('select[name=closing]')).toHaveValue('month');
    expect(await shown(page)).toEqual(oracle({ type: 'scholarship', closing: 'month' }));
  });

  test('empty state copy and links', async ({ page }) => {
    await page.goto('/browse?type=scholarship&closing=week');
    const e = page.locator('#empty');
    await expect(e).toBeVisible();
    await expect(e).toHaveText('No open opportunities match these filters. Clear filters or get the weekly digest so you hear about new ones.');
    await expect(e.getByRole('link', { name: 'Clear filters' })).toHaveAttribute('href', '/browse');
    await expect(e.getByRole('link', { name: 'get the weekly digest' })).toHaveAttribute('href', '/subscribe');
    await expect(page.locator('#count')).toHaveText('0 open');
    await e.getByRole('link', { name: 'Clear filters' }).click();
    await page.waitForURL(/\/browse$/);
    await expect(page.locator('#count')).toHaveText(`${OPEN.length} open`);
  });

  test('empty-state message is announced (role=status or aria-live)', async ({ page }) => {
    known('QA-07', '#empty (the no-results message) is a plain paragraph, not a live region; only the count is');
    await page.goto('/browse?type=scholarship&closing=week');
    const e = page.locator('#empty');
    const attr = (await e.getAttribute('role')) ?? (await e.getAttribute('aria-live')) ?? (await e.evaluate((x) => x.closest('[aria-live],[role=status]')?.id ?? ''));
    expect(attr).toBeTruthy();
  });

  test('?sort=recent orders newest version first', async ({ page }) => {
    known('QA-08', '?sort=recent is not implemented on /browse (docs/05 S2 Sort)');
    await page.goto('/browse?sort=recent');
    await page.waitForLoadState('load');
    const titles = await page.locator('#results article h3').allInnerTexts();
    expect(titles).toEqual([...OPEN].sort((a, b) => b.version_id - a.version_id).map((d) => d.programme_name));
  });
});

test.describe('S2 search (Pagefind)', () => {
  test('typing a query returns matching listings', async ({ page }) => {
    await page.goto('/browse');
    const box = page.locator('#pagefind-search input[type=text], #pagefind-search input[type=search], #pagefind-search input');
    await expect(box.first()).toBeVisible();
    await box.first().fill('Hackathon');
    await expect(page.locator('#pagefind-search .pagefind-ui__result').first()).toContainText('Hackathon', { timeout: 15_000 });
  });

  test('no results copy', async ({ page }) => {
    await page.goto('/browse');
    const box = page.locator('#pagefind-search input').first();
    await box.fill('zzqxv');
    await expect(page.locator('#pagefind-search')).toContainText('No matches for “zzqxv”. Check the spelling, or try a broader word like “scholarship”.', { timeout: 15_000 });
  });

  test('landing on /browse?q=... runs the search', async ({ page }) => {
    known('QA-05', 'same root cause as home search: ?q= is stripped by the filter script, so the search never runs');
    await page.goto('/browse?q=Hackathon');
    await page.waitForLoadState('load');
    await expect(page.locator('#pagefind-search .pagefind-ui__result').first()).toContainText('Hackathon', { timeout: 8_000 });
  });

  test('search input has a visible label', async ({ page }) => {
    known('QA-12', 'Pagefind search input on /browse has no label or aria-label (placeholder only)');
    await page.goto('/browse');
    const input = page.locator('#pagefind-search input').first();
    await expect(input).toBeVisible();
    const name = await input.evaluate((e: HTMLInputElement) => (e.labels?.[0]?.textContent ?? '') || e.getAttribute('aria-label') || '');
    expect(name.trim().length).toBeGreaterThan(0);
  });
});

test.describe('S2 without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('all cards shown, filters inert, empty message hidden', async ({ page }) => {
    await page.goto('/browse');
    await expect(page.locator('#results article')).toHaveCount(OPEN.length);
    await expect(page.locator('#results article:visible')).toHaveCount(OPEN.length);
    await expect(page.locator('#count')).toHaveText(`${OPEN.length} open`);
    await expect(page.locator('#empty')).toBeHidden();
    await page.locator('select[name=type]').selectOption('scholarship'); // no handler: nothing may change
    await expect(page.locator('#results article:visible')).toHaveCount(OPEN.length);
  });
});
