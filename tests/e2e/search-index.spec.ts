import { test, expect, OPEN } from './lib/base.ts';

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
  expect(paths.filter(p => p.startsWith('/p/')).sort()).toEqual(OPEN.map(d => '/p/' + d.programme_slug).sort());
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
  const rules = await request.get('/robots.txt');
  expect(rules.ok()).toBeTruthy();
  expect(await rules.text()).not.toContain('Sitemap:');
});
