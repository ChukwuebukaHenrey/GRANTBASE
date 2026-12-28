import type { Page, Route } from '@playwright/test';
import { expect, isolate, seedSession, test } from './lib/base.ts';

const path = '/admin?queue=research';
const finished = { day: '2031-01-03', provider: 'chatgpt', attempts: 0, held: false };
const lead = { id: 22, title: 'Scholarship <em>for Nigerians</em>', url: 'https://education.gov.ng/new-scholarship/',
  evidence: 'Tuition is covered. <b>Check the terms</b>.', provider: 'chatgpt', created_at: '2031-01-02T23:30:00Z' };

async function mockResearch(page: Page, options: {
  role?: 'admin' | 'editor' | null; signedOut?: boolean;
  run?: (route: Route, call: number) => Promise<void>;
  list?: (route: Route, call: number) => Promise<void>; dismiss?: (route: Route) => Promise<void>;
} = {}) {
  if (!options.signedOut) {
    await isolate(page, true);
    await seedSession(page);
  }
  const calls = { lists: 0, statuses: 0, writes: [] as string[] };
  const role = options.role === undefined ? 'editor' : options.role;
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, async route => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname.split('/').pop()!;
    if (request.method() === 'HEAD') return route.fulfill({ headers: { 'content-range': '*/0', 'access-control-expose-headers': 'content-range' } });
    if (endpoint === 'staging_research_status') {
      expect(request.headers().authorization).toBe('Bearer a.b.c');
      calls.statuses++;
      return options.run ? options.run(route, calls.statuses) : route.fulfill({ json: finished });
    }
    if (endpoint === 'staging_research_leads') {
      expect(request.headers().authorization).toBe('Bearer a.b.c');
      calls.lists++;
      return options.list ? options.list(route, calls.lists) : route.fulfill({ json: [lead] });
    }
    if (request.method() !== 'GET' && endpoint !== 'editor_eligibility_coverage') calls.writes.push(endpoint);
    if (endpoint === 'dismiss_research_lead') {
      expect(request.postDataJSON()).toEqual({ p_id: lead.id });
      return options.dismiss ? options.dismiss(route) : route.fulfill({ json: true });
    }
    const tables: Record<string, unknown> = {
      staff: role ? [{ role }] : [], opp_type: [{ code: 'scholarship', label: 'Scholarship' }],
      discipline: [{ code: 'general', label: 'General' }],
    };
    return route.fulfill({ json: tables[endpoint] ?? [], headers: { 'content-range': '*/0', 'access-control-expose-headers': 'content-range' } });
  });
  return calls;
}

test('staff review a private research lead, open an unsaved draft and dismiss explicitly', async ({ page }) => {
  const calls = await mockResearch(page);
  await page.goto(path);
  const queue = page.locator('#queue');
  const card = queue.getByRole('listitem');
  await expect(page.locator('#queue-title')).toHaveText('Research');
  await expect(card.getByRole('heading')).toHaveText(lead.title);
  await expect(card.locator('blockquote')).toHaveText(lead.evidence);
  await expect(card.locator('em, b')).toHaveCount(0);
  await expect(card.locator('time')).toHaveText('3 Jan 2031');
  await expect(card).toContainText('ChatGPT');
  await expect(queue.locator('[data-research-run]')).toHaveText('3 Jan 2031 · ChatGPT completed the research run.');
  const source = card.getByRole('link', { name: 'Review source on education.gov.ng' });
  await expect(source).toHaveAttribute('href', lead.url);
  await expect(source).toHaveAttribute('rel', /noopener noreferrer/);
  await expect(source).toHaveAttribute('target', '_blank');
  await expect(queue.getByRole('status')).toContainText('1 lead for manual review');
  expect(await queue.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

  await card.getByRole('button', { name: 'Start draft' }).click();
  const form = page.locator('#ed');
  await expect(form.locator('[name=name]')).toHaveValue(lead.title);
  await expect(form.locator('[name=official_url]')).toHaveValue(lead.url);
  for (const name of ['summary', 'official_home_url', 'ev_quote', 'ev_url', 'apply_url', 'benefit']) {
    await expect(form.locator('[name=' + name + ']')).toHaveValue('');
  }
  await expect(page.locator('#publish')).toBeDisabled();
  expect(calls.writes).toEqual([]);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Back to research' }).click();
  await expect(page).toHaveURL(path);
  const dismiss = card.getByRole('button', { name: 'Dismiss' });
  page.once('dialog', dialog => dialog.dismiss());
  await dismiss.click();
  await expect(card).toBeVisible();
  expect(calls.writes).toEqual([]);
  page.once('dialog', dialog => dialog.accept());
  await dismiss.click();
  await expect(queue.getByRole('status')).toHaveText('Lead dismissed. No research leads await review.');
  expect(calls.writes).toEqual(['dismiss_research_lead']);
});

test('signed-out researchers retain a clean return link and non-staff cannot read or dismiss leads', async ({ page }) => {
  const signedOut = await mockResearch(page, { signedOut: true });
  await page.goto(path + '&unused=1');
  await expect(page.locator('#gate').getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/account?next=' + encodeURIComponent(path));
  expect(signedOut.lists).toBe(0);
  expect(signedOut.statuses).toBe(0);
  const student = await mockResearch(page, { role: null });
  await page.goto(path);
  await expect(page.locator('#gate')).toContainText('does not have staff access');
  await expect(page.locator('#app')).toBeHidden();
  expect(student.lists).toBe(0);
  expect(student.statuses).toBe(0);
  expect(student.writes).toEqual([]);
});

test('research handles failed loads, unsafe source links and unconfirmed dismissals', async ({ page }) => {
  const calls = await mockResearch(page, {
    list: (route, n) => n === 1 ? route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } }) :
      route.fulfill({ json: n === 2 ? [{ ...lead, url: 'javascript:alert(1)' }] : [] }),
    dismiss: route => route.fulfill({ json: false }),
  });
  await page.goto(path);
  const queue = page.locator('#queue');
  await expect(queue.getByRole('status')).toContainText('Could not load research leads');
  await queue.getByRole('button', { name: 'Try again' }).click();
  const card = queue.getByRole('listitem');
  await expect(card).toContainText('Source link unavailable.');
  await expect(card.getByRole('link')).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Start draft' })).toHaveCount(0);
  page.once('dialog', dialog => dialog.accept());
  await card.getByRole('button', { name: 'Dismiss' }).click();
  await expect(card.getByRole('alert')).toContainText('Could not confirm dismissal.');
  await queue.getByRole('button', { name: 'Refresh' }).click();
  await expect(queue.getByRole('status')).toHaveText('No research leads await review.');
  expect(calls.lists).toBe(3);
});

test('a late research response leaves the newly selected queue intact', async ({ page }) => {
  const pending = Promise.withResolvers<void>();
  const completed = Promise.withResolvers<void>();
  const calls = await mockResearch(page, { role: 'admin', list: async route => {
    await pending.promise;
    await route.fulfill({ json: [lead] });
    completed.resolve();
  } });
  await page.goto(path);
  await expect(page.locator('#queue [role=status]')).toHaveText('Loading research leads…');
  await expect.poll(() => calls.lists).toBe(1);
  const picker = page.locator('#queue-picker');
  if (await picker.isVisible()) await picker.selectOption('catalogue');
  else await page.locator('[data-q=catalogue]').click();
  await expect(page).toHaveURL('/admin?queue=catalogue');
  pending.resolve();
  await completed.promise;
  await expect(page.locator('#queue')).toHaveText('Nothing here.');
  expect(calls.writes).toEqual([]);
});

test('a malformed item cannot hide the next valid Unicode lead', async ({ page }) => {
  await mockResearch(page, {list: route => route.fulfill({ json: [
    { ...lead, provider: 'search' }, { ...lead, id:23, title:'🎓'.repeat(150) },
  ] })});
  await page.goto(path);
  await expect(page.locator('#queue [role=status]')).toHaveText('1 ready for review. 1 could not be displayed.');
  await expect(page.locator('#queue h3')).toHaveText('🎓'.repeat(150));
});

test('a recovered research day retains the failure context and rejects conflicting status', async ({ page }) => {
  await mockResearch(page, {
    run: (route, n) => route.fulfill({ json: { ...finished, attempts: 3, held: n > 1, recovered_at: '2031-01-03T07:30:00Z' } }),
  });
  await page.goto(path);
  const queue = page.locator('#queue');
  const run = queue.locator('[data-research-run]');
  await expect(run).toContainText('ChatGPT recovered the missed run.');
  await queue.getByRole('button', { name: 'Refresh' }).click();
  await expect(run).toHaveText('Today’s research run status is unavailable.');
  await expect(queue.getByRole('heading', { name: lead.title })).toBeVisible();
});

test('daily run status distinguishes held, waiting and successful empty searches without blocking available leads', async ({ page }) => {
  const cases = [
    { provider: null, attempts: 3, held: true }, { provider: null, attempts: 0, held: false },
    { provider: 'search', attempts: 1, held: false }, { provider: null, attempts: 0, held: true },
    { provider: 'unknown', attempts: 1, held: false },
  ];
  const calls = await mockResearch(page, {
    list: (route, n) => route.fulfill({ json: n <= 3 ? [] : [lead] }),
    run: (route, n) => n <= cases.length ? route.fulfill({ json: { ...finished, ...cases[n - 1] } }) :
      route.fulfill({ status: 503, json: { message: 'Unavailable' } }),
  });
  await page.goto(path);
  const queue = page.locator('#queue');
  const run = queue.locator('[data-research-run]');
  const refresh = queue.getByRole('button', { name: 'Refresh' });
  await expect(run).toHaveText('3 Jan 2031 · Research is on hold after 3 unsuccessful attempts.');
  await expect(queue.getByRole('status')).toHaveText('No research leads await review.');
  await refresh.click();
  await expect(run).toContainText('No completed research run yet.');
  await refresh.click();
  await expect(run).toContainText('Search completed with no matching results.');
  await refresh.click();
  await expect(run).toContainText('The daily window closed before the search finished.');
  for (const expectedCalls of [5, 6]) {
    await refresh.click();
    await expect(run).toHaveText('Today’s research run status is unavailable.');
    await expect(queue.getByRole('heading', { name: lead.title })).toBeVisible();
    expect(calls.statuses).toBe(expectedCalls);
    expect(calls.lists).toBe(expectedCalls);
  }
});
