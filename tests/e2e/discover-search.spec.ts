import { test, expect, doc } from './lib/base.ts';

test('local search combines common phrases and filters without a Pagefind download', async ({page}) => {
  const requests: string[] = [];
  page.on('request', r => { if (r.url().includes('/pagefind/')) requests.push(r.url()); });
  await page.goto('/discover');
  const input = page.locator('#q');
  const titles = page.locator('#results article h3');
  await input.fill('I need a fully funded scholaship for 200 level in Lagos');
  await expect(titles).toHaveText([doc('fixture-open-scholarship').programme_name]);
  await expect(page.locator('select[name=sort]')).toHaveValue('relevance');
  await input.fill('paid fellowships with no application fees');
  await expect(titles).toHaveText([doc('fixture-closing-in-three-days').programme_name]);
  await input.fill('paid internships');
  await expect(titles).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('the chosen search order survives a reload and clearing search restores the two browse orders', async ({page}) => {
  await page.goto('/discover?q=fully+funded');
  const sort = page.locator('select[name=sort]');
  await expect(sort).toHaveValue('relevance');
  await sort.selectOption('deadline');
  await expect(page).toHaveURL(/sort=deadline/);
  await page.reload();
  await expect(sort).toHaveValue('deadline');
  await page.locator('#q').fill('');
  await expect(sort.locator('option')).toHaveText(['Soonest deadline', 'Recently added']);
  await expect(page).toHaveURL(/\/discover$/);
});
