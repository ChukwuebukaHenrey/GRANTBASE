import { test, expect, SPONSORED_URL } from './lib/base.ts';

test('browser Back restores the selected result on a sorted page reached by keyboard', async ({page}) => {
  await page.goto(SPONSORED_URL + '/discover?sort=recent');
  await page.locator('#next-page').press('Enter');
  await expect(page.locator('#page-number')).toHaveText('Page 2 of 2');
  const previous = page.url();
  const result = page.locator('#results h3 a').nth(4);
  const title = await result.innerText();
  await result.press('Enter');
  await page.waitForURL('**/p/**');
  await page.goBack();
  await expect(page).toHaveURL(previous);
  await expect(page.locator('[name=sort]')).toHaveValue('recent');
  await expect(result).toHaveText(title);
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
});

test('a filtered 1,000-item catalogue keeps the last result reachable and focused after Back', async ({page}) => {
  const catalogue = await (await page.request.get(SPONSORED_URL + '/discover-catalogue.json')).json();
  const last = catalogue.find((row: {programme_slug: string}) => row.programme_slug === 'fixture-page-8');
  const rows = Array.from({length:999}, (_,i) => ({
    ...last, cycle_id: '10000000-0000-4000-8000-'+String(i).padStart(12,'0'),
    programme_slug:'sample-'+i, programme_name:'Sample '+(i+1),
  }));
  rows.push(last);
  await page.route('**/discover-catalogue.json', route => route.fulfill({json:rows}));
  await page.goto(SPONSORED_URL + '/discover?type=training&page=41');
  await expect(page.locator('#count')).toHaveText('1000 open');
  await page.locator('#next-page').click();
  await expect(page.locator('#page-number')).toHaveText('Page 42 of 42');
  await expect(page.locator('#results article')).toHaveCount(16);
  const result = page.locator('#results h3 a').last();
  await expect(result).toHaveText(last.programme_name);
  await result.click();
  await page.waitForURL('**/p/fixture-page-8/' + last.cycle_id);
  await page.goBack();
  await expect(page).toHaveURL(/\/discover\?type=training&page=42$/);
  await expect(page.locator('input[name=type][value=training]')).toBeChecked();
  await expect(result).toHaveText(last.programme_name);
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
});

test('Back waits for a result found by the full-text index alone', async ({page}) => {
  const catalogue = await (await page.request.get(SPONSORED_URL + '/discover-catalogue.json')).json();
  const hit = catalogue.find((row: {programme_slug: string}) => row.programme_slug === 'fixture-page-8');
  const path = '/p/fixture-page-8/' + hit.cycle_id;
  await page.route('**/pagefind/pagefind.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: `export async function search() {
      return { results: [{ data: async () => ({url:${JSON.stringify(path)}}) }] };
    }`,
  }));
  await page.goto(SPONSORED_URL + '/discover?q=fulltextonly');
  const result = page.locator('#results h3 a');
  await expect(result).toHaveCount(1);
  await result.click();
  await page.waitForURL('**' + path);
  await page.goBack();
  await expect(page.locator('#q')).toHaveValue('fulltextonly');
  await expect(result).toBeFocused();
});
