import { test, expect, isolate, seedSession, doc } from './lib/base.ts';
import type { Page } from '@playwright/test';

const key = 'sb-fixture-test-auth-token';
const title = 'Personal saved opportunity';

async function seedBrowser(page: Page) {
  // Keep the session seed off both test tabs. Neither may sign itself back in on navigation.
  const seed = await page.context().newPage();
  await isolate(seed);
  await seedSession(seed);
  await seed.goto('/terms');
  await seed.evaluate(() => localStorage.setItem('gb.profile', JSON.stringify({citizenship:['NG']})));
  await seed.close();
}

async function openAccount(page: Page) {
  await seedBrowser(page);
  const account = await page.context().newPage();
  await isolate(account, true);
  await account.route(/fixture-test\.supabase\.co\/auth\/v1\/logout/, r => r.fulfill({status:204}));
  await account.route(/fixture-test\.supabase\.co\/rest\/v1\/rpc\/my_settings/, r => r.fulfill({json:{reminders:true}}));
  await account.goto('/account');
  await expect(account.locator('#rem')).toBeEnabled();

  await isolate(page, true);
  const d = {...doc('fixture-open-scholarship'), programme_name:title};
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, r => {
    const path = new URL(r.request().url()).pathname;
    if (path.endsWith('/save')) return r.fulfill({json:[{cycle_id:d.cycle_id, created_at:'2026-01-02T12:00:00Z', application_stage:'submitted'}]});
    if (path.endsWith('/v_public_cycle')) return r.fulfill({json:[{doc:d}]});
    if (path.endsWith('/my_settings')) return r.fulfill({json:{reminders:true}});
    return r.fulfill({json:[]});
  });
  return account;
}

for (const [path, selector] of [
  ['/tracker', '#lanes .ticket'],
  ['/notifications', '#eligible-deadlines'],
  ['/calendar', '#cal-list'],
  ['/account', '#who'],
  ['/preferences', '#prefs-form input[name=citizenship]'],
]) {
  test(path + ' clears personal information when another tab signs out', async ({page}) => {
    const account = await openAccount(page);
    await page.goto(path);
    const privateView = page.locator(selector);
    if (path === '/preferences') await expect(privateView).toHaveValue('NG');
    else await expect(privateView).toContainText(path === '/account' ? 'tester@example.org' : title);
    await expect(privateView).toBeVisible();
    await account.locator('#out').click();
    await expect(account).toHaveURL('/');
    await expect(privateView).toHaveCount(0);
    await expect(page.locator('#session-ended')).toContainText(/signed out/i);
    if (path === '/notifications') await expect(page.locator('#reminder-toggle')).toHaveCount(0);
    if (path === '/account') await expect(page.locator('#del')).toHaveCount(0);
  });
}

test('storage-only account change clears the tracker, but a token refresh does not', async ({page}) => {
  const account = await openAccount(page);
  await page.goto('/tracker');
  const ticket = page.locator('#lanes .ticket');
  await expect(ticket).toContainText(title);
  await page.evaluate(key => {
    window.addEventListener('storage', e => {
      if (e.key === key) document.body.dataset.refreshed = 'yes';
    });
  }, key);
  await account.evaluate(key => {
    const previous = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({...previous, access_token:'d.e.f'}));
  }, key);
  await expect(page.locator('body')).toHaveAttribute('data-refreshed', 'yes');
  await expect(ticket).toBeVisible();
  await account.evaluate(key => {
    const previous = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({...previous, user:{...previous.user,id:'u2'}}));
  }, key);
  await expect(ticket).toHaveCount(0);
  await expect(page.locator('#session-ended')).toContainText(/switched accounts/i);
});

test('sign-out wins over a pending tracker request', async ({page}) => {
  const account = await openAccount(page);
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const read = /fixture-test\.supabase\.co\/rest\/v1\/v_public_cycle/;
  await page.route(read, async route => { await hold; await route.fallback(); });
  const started = page.waitForRequest(read);
  await page.goto('/tracker');
  await started;
  const finished = page.waitForResponse(read);
  await account.locator('#out').click();
  await expect(account).toHaveURL('/');
  release();
  await (await finished).finished();
  await expect(page.locator('#session-ended')).toContainText(/signed out/i);
  await expect(page.locator('#lanes .ticket')).toHaveCount(0);
});

test('account sign-out is available even when reminder settings do not load', async ({page}) => {
  await isolate(page, true);
  await seedBrowser(page);
  await page.route(/fixture-test\.supabase\.co\/auth\/v1\/logout/, r => r.fulfill({status:204}));
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const settings = /fixture-test\.supabase\.co\/rest\/v1\/rpc\/my_settings/;
  await page.route(settings, async route => { await hold; await route.abort(); });
  const started = page.waitForRequest(settings);
  await page.goto('/account');
  await started;
  try {
    await expect(page.locator('#rem')).toBeDisabled();
    await page.locator('#out').click();
    await expect(page).toHaveURL('/');
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
  } finally {
    release();
  }
});

async function openExpiringSave(page: Page, path: string, recheck = false) {
  const original = doc('fixture-closing-tomorrow');
  const expiry = Date.parse(original.deadline_at);
  const d = recheck ? {
    ...original, deadline_at:null, deadline_on:null, rolling:false, open_when_checked:true,
    last_checked_at:new Date(expiry - 7 * 86_400_000).toISOString(),
  } : original;
  await page.clock.install({time:new Date(expiry - 30_000)});
  await isolate(page, true);
  await seedSession(page);
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/save\?/, r =>
    r.fulfill({json:[{cycle_id:d.cycle_id, created_at:'2026-01-02T12:00:00Z', application_stage:'preparing'}]}));
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/v_public_cycle\?/, r =>
    r.fulfill({json:[{doc:d}]}));
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/rpc\/my_settings/, r => r.fulfill({json:{reminders:true}}));
  await page.goto(path);
}

test('a deadline passing while Saved is open moves the listing from Closing soon to Archived', async ({page}) => {
  await openExpiringSave(page, '/saved');
  const soon = page.locator('[data-filter=soon]');
  const archived = page.locator('[data-filter=archived]');
  await soon.click();
  await expect(soon.locator('span')).toHaveText('1');
  await expect(page.locator('#list li')).toHaveCount(1);
  await page.clock.fastForward(31_000);
  await expect(soon.locator('span')).toHaveText('0');
  await expect(archived.locator('span')).toHaveText('1');
  await expect(page.locator('#list li')).toHaveCount(0);
  await archived.click();
  await expect(page.locator('#list li p')).toHaveText('Closed');
});

test('an open tracker reflects a passed deadline without changing the saved stage', async ({page}) => {
  await openExpiringSave(page, '/tracker');
  const card = page.locator('[data-stage=preparing] .ticket');
  await expect(card).toBeVisible();
  await expect(card.locator('.date')).not.toHaveText('Closed');
  await page.clock.fastForward(31_000);
  await expect(card.locator('.date')).toHaveText('Closed');
  await expect(card.locator('select')).toHaveValue('preparing');
});

test('a saved deadline leaves the open calendar and cannot be downloaded once it passes', async ({page}) => {
  await openExpiringSave(page, '/calendar');
  await expect(page.locator('#cal-mine')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#cal-list button')).toBeVisible();
  await page.clock.fastForward(31_000);
  await expect(page.locator('#cal-list li')).toHaveCount(0);
  await expect(page.locator('#cal-mine')).toHaveAttribute('aria-pressed', 'true');
});

test('notification eligibility updates at the deadline without changing consent', async ({page}) => {
  await openExpiringSave(page, '/notifications');
  await expect(page.locator('#eligible-count')).toHaveText('1');
  await expect(page.locator('#reminder-toggle')).toBeChecked();
  await page.clock.fastForward(31_000);
  await expect(page.locator('#eligible-count')).toHaveText('0');
  await expect(page.locator('#eligible-deadlines li')).toHaveCount(0);
  await expect(page.locator('#reminder-toggle')).toBeChecked();
});

test('Saved flags an undated registration when its seven-day check expires', async ({page}) => {
  await openExpiringSave(page, '/saved', true);
  await expect(page.locator('#list li p')).toContainText('Open when checked');
  await page.clock.fastForward(31_000);
  await expect(page.locator('#list li p')).toHaveText('Registration needs rechecking');
  await expect(page.locator('[data-filter=archived] span')).toHaveText('1');
});
