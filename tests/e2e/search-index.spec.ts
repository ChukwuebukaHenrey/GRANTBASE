import { test, expect, OPEN, doc, STAGING_URL } from './lib/base.ts';

test('the sitemap resolves to the public catalogue and preview pages request no indexing', async ({page, request}) => {
  const result = await request.get('/sitemap.xml');
  expect(result.ok()).toBeTruthy();
  expect(result.headers()['content-type']).toContain('application/xml');
  const xml = await result.text();
  await page.goto('/discover');
  const paths = await page.evaluate(source => {
    const parsed = new DOMParser().parseFromString(source, 'application/xml');
    if (parsed.querySelector('parsererror')) throw new Error('Malformed XML');
    return Array.from(parsed.querySelectorAll('loc'), e => new URL(e.textContent!).pathname);
  }, xml);
  expect(paths.filter(p => p.startsWith('/p/')).sort()).toEqual(OPEN.map(d => `/p/${d.programme_slug}/${d.cycle_id}`).sort());
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
  const rules = await request.get('/robots.txt');
  expect(rules.ok()).toBeTruthy();
  expect(await rules.text()).not.toContain('Sitemap:');
});

test('programme links remain usable and identify the canonical application cycle', async ({ page }) => {
  const d = doc('fixture-open-scholarship');
  const alias = '/p/' + d.programme_slug;
  await page.goto(alias);
  await expect(page.locator('h1')).toHaveText(d.programme_name);
  const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
  expect(new URL(canonical!).pathname).toBe(alias + '/' + d.cycle_id);
});

test('two open intakes share a programme but have separate links, versions and save actions', async ({ page, request }) => {
  const first = doc('fixture-rolling-training');
  const second = { ...first, cycle_id: '00000000-0000-4000-8000-000000000202',
    version_id: first.version_id + 100, programme_name: 'Fixture Second Intake (TEST)' };
  const xml = await (await request.get(STAGING_URL + '/sitemap.xml')).text();
  for (const intake of [first, second]) {
    const path = '/p/' + intake.programme_slug + '/' + intake.cycle_id;
    expect(xml).toContain(path + '</loc>');
    await page.goto(STAGING_URL + '/discover');
    const card = page.locator('#results article[data-cycle="' + intake.cycle_id + '"] h3 a');
    await expect(card).toHaveAttribute('href', path);
    await card.click();
    await expect(page.locator('h1')).toHaveText(intake.programme_name);
    await expect(page.locator('meta[name="gb-version"]')).toHaveAttribute('content', String(intake.version_id));
    const save = new URL((await page.locator('[data-save]').getAttribute('href'))!, page.url());
    expect(save.searchParams.get('save')).toBe(intake.cycle_id);
    expect(save.searchParams.get('next')).toBe(path);
  }
});
