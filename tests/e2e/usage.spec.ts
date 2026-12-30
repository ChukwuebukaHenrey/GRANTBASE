import type { Page, Request } from '@playwright/test';
import { test, expect, doc, SPONSORED_URL, STAGING_URL } from './lib/base.ts';

async function recordUsage(page: Page) {
  const requests: Request[] = [];
  await page.route('**/api/usage', route => {
    requests.push(route.request());
    return route.fulfill({ status: 204 });
  });
  return { requests, bodies: () => requests.map(request => request.postDataJSON()) };
}

const discoverView = { event: 'view', page: 'discover' };
const scholarshipSearch = 'I need a fully funded scholaship for 200 level in Lagos';

test('usage sends only the event category, without session cookies, search text or a referrer', async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'student', value: 'private-student-session', url: baseURL! }]);
  const { requests, bodies } = await recordUsage(page);
  await page.goto('/discover?q=qa-student%40example.invalid&student=private-student-session');
  await expect.poll(() => bodies().sort((a, b) => a.event.localeCompare(b.event))).toEqual([
    { event: 'empty_search', page: 'discover' }, discoverView,
  ]);
  for (const request of requests) {
    expect(request.url()).toBe(baseURL + '/api/usage');
    expect(request.method()).toBe('POST');
    const headers = await request.allHeaders();
    expect(headers['content-type']).toBe('application/json');
    expect(headers.origin).toBe(baseURL);
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
  }
});

test('search waits for full-text results and deduplicates typing, sorting and paging', async ({ page }) => {
  const catalogue = await (await page.request.get(SPONSORED_URL + '/discover-catalogue.json')).json();
  const paths = catalogue.filter((row: { programme_slug: string }) => row.programme_slug.startsWith('fixture-page-'))
    .map((row: { programme_slug: string; cycle_id: string }) => '/p/' + row.programme_slug + '/' + row.cycle_id);
  let releasePagefind!: () => void;
  const pagefindReady = new Promise<void>(resolve => { releasePagefind = resolve; });
  await page.route('**/pagefind/pagefind.js', async route => {
    await pagefindReady;
    await route.fulfill({
      contentType: 'text/javascript',
      body: `export async function search(q) {
        return { results: q.includes('fulltextonly') ? ${JSON.stringify(paths)}.map(url => ({ data: async () => ({ url }) })) : [] };
      }`,
    });
  });
  const { bodies } = await recordUsage(page);
  await page.goto(SPONSORED_URL + '/discover');
  await expect.poll(bodies).toEqual([discoverView]);
  const search = page.locator('#q');
  try {
    const pending = page.waitForRequest('**/pagefind/pagefind.js');
    await search.evaluate((input: HTMLInputElement) => {
      for (const value of ['f', 'fu', 'fulltextonly']) {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await pending;
    await expect(page.locator('#count')).toHaveText('0 open');
    expect(bodies()).toEqual([discoverView]);
  } finally {
    releasePagefind();
  }
  const searchEvent = { event: 'search', page: 'discover' };
  await expect.poll(bodies).toEqual([discoverView, searchEvent]);
  await page.locator('select[name=sort]').selectOption('recent');
  await expect(page.locator('#next-page')).toBeVisible();
  await page.locator('#next-page').click();
  await expect(page.locator('#page-number')).toHaveText('Page 2 of 2');

  await search.fill('nowherezz');
  await expect.poll(bodies).toEqual([discoverView, searchEvent, { event: 'empty_search', page: 'discover' }]);
});

test('both listing paths report the public cycle and the official link counts on activation', async ({ page }) => {
  const { programme_slug, cycle_id: cycle } = doc('fixture-open-scholarship');
  const { bodies } = await recordUsage(page);
  const alias = '/p/' + programme_slug;
  const listingView = { event: 'view', page: 'listing', cycle };
  await page.goto(alias);
  await expect.poll(bodies).toEqual([listingView]);
  await page.getByRole('link', { name: 'How to apply' }).click();
  await expect(page).toHaveURL(/#how-to-apply$/);
  await page.getByRole('link', { name: 'See requirements' }).click();
  await expect(page).toHaveURL(/#fit$/);
  await expect.poll(bodies).toEqual([listingView]);
  await page.goto(alias + '/' + cycle);
  await expect.poll(bodies).toEqual([listingView, listingView]);
  await page.getByRole('link', { name: 'Apply on the official site' }).press('Enter');
  await expect(page).toHaveURL(new RegExp('/go/' + cycle + '\\?s=web$'));
  await expect.poll(bodies).toEqual([listingView, listingView, { event: 'apply', page: 'listing', cycle }]);
});

test('the primary organiser handoff counts once, including keyboard activation, without an application prompt', async ({ page }) => {
  const { programme_slug, cycle_id: cycle } = doc('fixture-rolling-training');
  const { bodies } = await recordUsage(page);
  await page.goto('/p/' + programme_slug);
  const view = { event: 'view', page: 'listing', cycle };
  await expect.poll(bodies).toEqual([view]);
  await page.getByRole('link', { name: 'Go to the official link' }).click();
  expect(bodies()).toEqual([view]);
  const organiser = page.getByRole('link', { name: /^(Official )?Organiser site$/i });
  await expect(organiser).not.toHaveAttribute('data-apply-outbound');
  await organiser.press('Enter');
  await expect.poll(bodies).toEqual([view, { event: 'apply', page: 'listing', cycle }]);
});

test('only the reviewed outbound link counts after a fee disclosure', async ({ page }) => {
  const { programme_slug, cycle_id: cycle, official_url } = doc('fixture-fee-competition');
  const path = STAGING_URL + '/p/' + programme_slug;
  // The fee-review build targets a different hostname. Bind just this local fixture to the test origin.
  await page.route(path, async route => {
    const response = await route.fetch();
    await route.fulfill({response, body: (await response.text()).replace('data-usage-origin="https://grantbase-staging.pages.dev"', 'data-usage-origin="127.0.0.1"')});
  });
  await page.route(official_url, route => route.fulfill({body:'Local organiser fixture',contentType:'text/plain'}));
  const { bodies } = await recordUsage(page);
  await page.goto(path);
  const view = { event:'view', page:'listing', cycle };
  await expect.poll(bodies).toEqual([view]);
  await page.getByRole('link', { name: 'Review fee and official requirements' }).click();
  await expect(page).toHaveURL(path + '#fee-requirements');
  expect(bodies()).toEqual([view]);
  await page.getByRole('link', { name: /Official organiser source/ }).click();
  await expect.poll(bodies).toEqual([view, { event:'apply', page:'listing', cycle }]);
});

const whatsappTags = 'utm_source=whatsapp&utm_medium=channel&utm_campaign=drop&utm_content=d0d0d0d0d0';

test('each WhatsApp channel link sends one listing view without its URL or campaign code', async ({ page, context, baseURL }) => {
  const { programme_slug, cycle_id: cycle } = doc('fixture-open-scholarship');
  const { bodies, requests } = await recordUsage(page);
  const alias = '/p/' + programme_slug;
  const expected = [];
  await context.addCookies([{ name: 'student', value: 'private-session', url: baseURL! }]);
  for (const [path, campaign] of [[alias, 'drop'], [alias + '/' + cycle, 'deadline'], [alias, 'roundup']]) {
    await page.goto(path + '?' + whatsappTags.replace('campaign=drop', 'campaign=' + campaign));
    expected.push({ event: 'wa_' + campaign + '_view', page: 'listing', cycle });
    await expect.poll(bodies).toEqual(expected);
  }
  for (const request of requests) {
    expect(request.url()).toBe(baseURL + '/api/usage');
    const headers = await request.allHeaders();
    expect(headers.referer).toBeUndefined();
    expect(headers.cookie).toBeUndefined();
  }
  expect(bodies()).toEqual(expected);
});

test('WhatsApp tags must be complete, unique and valid, and only classify listing views', async ({ page }) => {
  const { programme_slug, cycle_id: cycle } = doc('fixture-open-scholarship');
  const { bodies } = await recordUsage(page);
  const listing = '/p/' + programme_slug + '/' + cycle;
  const listingView = { event: 'view', page: 'listing', cycle };
  const invalid = [
    whatsappTags.replace('whatsapp', 'other'),
    whatsappTags.replace('channel', 'chat'),
    whatsappTags.replace('drop', 'unknown'),
    whatsappTags.replace('d0d0d0d0d0', 'D0d0d0d0d0'),
    whatsappTags.replace('d0d0d0d0d0', 'd0d0d0d0d0%0A'),
    whatsappTags.replace('&utm_content=d0d0d0d0d0', ''),
    ...whatsappTags.split('&').map(tag => whatsappTags + '&' + tag),
  ];
  for (const [i, tags] of invalid.entries()) {
    await page.goto(listing + '?' + tags);
    await expect.poll(bodies).toEqual(Array(i + 1).fill(listingView));
  }
  await page.goto('/?' + whatsappTags);
  await expect.poll(bodies).toEqual([...Array(invalid.length).fill(listingView), { event: 'view', page: 'home' }]);
});

test('admin, account, auth, 404 and other preview hosts do not report usage', async ({ page, baseURL }) => {
  const { bodies } = await recordUsage(page);
  for (const path of ['/admin', '/account', '/auth/callback', '/not-a-real-page']) await page.goto(path);
  const preview = new URL(baseURL!);
  preview.hostname = 'localhost';
  await page.goto(preview.href);
  expect(bodies()).toEqual([]);
});

test('the first visible moment records one view', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }));
  const { bodies } = await recordUsage(page);
  await page.goto('/');
  expect(bodies()).toEqual([]);
  const setVisibility = (value: string) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  await page.evaluate(setVisibility, 'visible');
  await expect.poll(bodies).toEqual([{ event: 'view', page: 'home' }]);
  await page.evaluate(setVisibility, 'hidden');
  await page.evaluate(setVisibility, 'visible');
  expect(bodies()).toEqual([{ event: 'view', page: 'home' }]);
});

for (const [signal, value] of [['doNotTrack', '1'], ['globalPrivacyControl', true]] as const) {
  test(`${signal} suppresses views and searches`, async ({ page }) => {
    await page.addInitScript(({ signal, value }) => Object.defineProperty(navigator, signal, { value }), { signal, value });
    const { bodies } = await recordUsage(page);
    await page.goto('/discover?q=' + encodeURIComponent(scholarshipSearch));
    await expect(page.locator('#results article')).toHaveCount(1);
    await page.goto('/p/fixture-rolling-training');
    await page.getByRole('link', { name: /^(Official )?Organiser site$/i }).press('Enter');
    await page.waitForURL('**/go/**');
    expect(bodies()).toEqual([]);
  });
}

test('usage network failures leave Discover functional', async ({ page }) => {
  const attempts: string[] = [];
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  await page.route('**/api/usage', route => {
    attempts.push(route.request().postDataJSON().event);
    return route.abort();
  });
  await page.goto('/discover');
  await page.locator('#q').fill(scholarshipSearch);
  await expect(page.locator('#results article')).toHaveCount(1);
  await expect.poll(() => attempts).toEqual(['view', 'search']);
  await expect(page.locator('#results h3 a').first()).toBeVisible();
  expect(errors).toEqual([]);
});
