import type { Page, Route } from '@playwright/test';
import { expect, isolate, seedSession, test } from './lib/base.ts';

const dailyPath = '/admin?queue=daily';
const listingId = '11111111-2222-4333-8444-555555555555';
const liveId = '22222222-3333-4444-8555-666666666666';
const generatedAt = '2031-01-02T05:35:00Z';
const urgent = { kind:'review', title:'Deadline fellowship', detail:'Check the official closing time.', queue:'in_review',
  cycle_id:listingId, priority:'high', due_at:'2031-01-02T23:30:00Z' };
const ordinary = { ...urgent, title:'Research <em>Grant</em>', priority:'normal', due_at:undefined };
const alert = { kind:'backup', title:'Backup check overdue', detail:'Check the latest backup run.', queue:'daily', priority:'high' };
const link = { kind:'link', title:'Application link flagged', detail:'Check the approved destination.', queue:'published',
  cycle_id:liveId, priority:'high' };
const event = { kind:'hackathon', title:'Community hackathon', detail:'Verify the event dates and registration.', queue:'hackathons',
  priority:'normal', external_id:'event-1' };
const payload = (items: unknown[] = []) => ({ generated_at:generatedAt, items });

async function mocks(page: Page, options: {
  role?: 'admin' | 'editor' | null;
  signIn?: boolean;
  daily?: (request: Route, call: number) => Promise<void>;
} = {}) {
  const role = options.role === undefined ? 'admin' : options.role;
  if (!options.signIn) {
    await isolate(page, true);
    await seedSession(page);
  }
  const requests = { daily:0, cycles:[] as string[], writes:[] as string[] };
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, route => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname.split('/').pop()!;
    if (endpoint === 'daily_review') {
      expect(request.headers().authorization).toBe('Bearer a.b.c');
      requests.daily++;
      return options.daily ? options.daily(route, requests.daily) : route.fulfill({ json:payload([event, ordinary, alert, link, urgent]) });
    }
    if (endpoint === 'load_editor_draft') {
      const id = request.postDataJSON().p_cycle_id;
      const published = id === liveId;
      requests.cycles.push(id);
      const programme = { name:published ? 'Live listing' : urgent.title, slug:'fellowship', type:'grant', disciplines:['general'] };
      return route.fulfill({ json:{ cycle:{ id, programme, label:'2031', status:published ? 'published' : 'in_review' }, evidence:[], revision:'v1' } });
    }
    if (request.method() === 'HEAD') return route.fulfill({ headers:{ 'content-range':'*/0', 'access-control-expose-headers':'content-range' } });
    if (endpoint !== 'editor_eligibility_coverage' && request.method() !== 'GET') requests.writes.push(endpoint);
    const tables: Record<string, unknown> = {
      staff:role ? [{role}] : [], opp_type:[{code:'grant',label:'Grant'}], discipline:[{code:'general',label:'General'}],
    };
    return route.fulfill({ json:tables[endpoint] ?? [], headers:{ 'content-range':'*/0', 'access-control-expose-headers':'content-range' } });
  });
  return requests;
}

test('admin sees daily access from the welcome screen and can review the exact listing', async ({page}) => {
  const requests = await mocks(page);
  await page.goto('/admin');
  await expect(page.locator('#queue-title')).toHaveText('In review');
  const welcome = page.locator('#daily-queue-link');
  await expect(welcome).toBeVisible();
  await expect(welcome).toHaveAttribute('href', dailyPath);
  expect(requests.daily).toBe(0);
  await welcome.click();
  await expect(page).toHaveURL(dailyPath);
  const queue = page.locator('#queue');
  await expect(queue.getByRole('heading', {level:2})).toHaveText(['Listing reviews', 'Alerts and operations', 'New opportunities']);
  const reviews = queue.getByRole('region', {name:'Listing reviews'});
  await expect(reviews.getByRole('heading', {level:3})).toHaveText([urgent.title, ordinary.title]);
  await expect(reviews.locator('em')).toHaveCount(0);
  await expect(reviews.getByText(/3 Jan,? 00:30 WAT/)).toBeVisible();
  const operations = queue.getByRole('region', {name:'Alerts and operations'});
  await expect(operations.getByText(alert.detail)).toBeVisible();
  await expect(operations.getByRole('button', {name:/Backup check overdue/})).toHaveCount(0);
  await expect(queue.getByRole('status')).toContainText('5 items to review');
  await page.emulateMedia({colorScheme:'dark'});
  expect(await queue.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const firstAction = reviews.getByRole('button', {name:`Review listing · ${urgent.title}`});
  expect((await firstAction.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  await firstAction.click();
  await expect(page.locator('#ed-title')).toHaveText('Deadline fellowship (2031) · in_review');
  await expect(page.locator('#ed-title')).toBeFocused();
  await expect(page.locator('#publish')).toBeDisabled();
  await expect(page.locator('.checklist :checked')).toHaveCount(0);
  await expect(queue).toBeHidden();
  await page.getByRole('button', {name:'Back to daily approvals'}).click();
  await expect(page).toHaveURL(dailyPath);
  await expect(queue.getByRole('status')).toContainText('5 items to review');
  await operations.getByRole('button', {name:`Review listing · ${link.title}`}).click();
  await expect(page.locator('#ed-title')).toHaveText('Live listing (2031) · published');
  expect(requests.cycles).toEqual([listingId, liveId]);
  expect(requests.writes).toEqual([]);
});

test('daily deep link survives email-code sign-in', async ({page}) => {
  const requests = await mocks(page, {signIn:true});
  const user = { id:'u1', email:'tester@example.org', aud:'authenticated', app_metadata:{provider:'email'}, user_metadata:{} };
  await page.route(/fixture-test\.supabase\.co\/auth\/v1\//, route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/otp')) {
      const callback = new URL(url.searchParams.get('redirect_to')!);
      expect(callback.searchParams.get('next')).toBe(dailyPath);
      return route.fulfill({ json:{} });
    }
    if (url.pathname.endsWith('/verify')) return route.fulfill({ json:{ user, access_token:'a.b.c', refresh_token:'r', expires_in:3600, token_type:'bearer' } });
    if (url.pathname.endsWith('/user')) return route.fulfill({ json:user });
    return route.fulfill({ json:{} });
  });
  await page.goto(dailyPath + '&unused=1');
  const signIn = page.locator('#gate').getByRole('link', {name:'Sign in'});
  await expect(signIn).toHaveAttribute('href', '/account?next=' + encodeURIComponent(dailyPath));
  expect(requests.daily).toBe(0);
  await signIn.click();
  await page.check('#magic input[name=adult]');
  await page.fill('#magic input[name=email]', user.email);
  await page.click('#send-code');
  await page.fill('input[name=code]', '123456');
  await page.click('#confirm-code');
  await expect(page).toHaveURL(dailyPath);
  await expect(page.locator('#queue')).toContainText(urgent.title);
  expect(requests.writes).toEqual([]);
});

for (const role of ['editor', null] as const) {
  test(`${role ?? 'member'} cannot open the daily queue`, async ({page}) => {
    const requests = await mocks(page, {role});
    await page.goto(dailyPath);
    await expect(page.locator('#gate-status')).toContainText(role ? 'available to Grantbase admins' : 'does not have staff access');
    await expect(page.locator('#app')).toBeHidden();
    await expect(page.locator('#daily-queue-link')).toBeHidden();
    if (role) {
      await page.getByRole('link', {name:'Open editor console'}).click();
      await expect(page.locator('#queue-title')).toHaveText('In review');
      await expect(page.locator('#daily-queue-link')).toBeHidden();
      await expect(page.locator('#queue-picker option[value=daily]')).toHaveCount(0);
    }
    expect(requests.daily).toBe(0);
  });
}

test('daily approvals reports failures and malformed data, then handles an empty retry', async ({page}) => {
  const requests = await mocks(page, {daily:(route, call) => call === 1
    ? route.fulfill({status:503,json:{message:'Internal service detail'}})
    : route.fulfill({json:call === 2 ? payload([{...alert,queue:'unsupported'}]) : payload()})});
  await page.goto(dailyPath);
  const queue = page.locator('#queue');
  await expect(queue.getByRole('alert')).toContainText('Could not load daily approvals');
  await expect(queue).not.toContainText('Internal service detail');
  await queue.getByRole('button', {name:'Try again'}).click();
  await expect(queue.getByRole('alert')).toContainText('Could not load daily approvals');
  await queue.getByRole('button', {name:'Try again'}).click();
  await expect(queue.getByRole('status')).toContainText('No items need review right now');
  await queue.getByRole('button', {name:'Refresh', exact:true}).click();
  await expect(queue.getByRole('status')).toContainText('No items need review right now');
  expect(requests.daily).toBe(4);
  expect(requests.writes).toEqual([]);
});

test('daily Hack Club credit links to its source and review opens one event', async ({page}) => {
  const requests = await mocks(page);
  const featured = { title:event.title, external_id:event.external_id, url:'https://community.example.org/', virtual:true,
    starts_at:'2060-06-01T12:00:00Z', ends_at:'2060-06-02T15:00:00Z' };
  await page.route('**/api/hackathons', route => route.fulfill({json:{leads:[featured,
    {...featured,external_id:'event-2',title:'Another hackathon',url:'https://another.example.org/'},
  ]}}));
  await page.goto(dailyPath);
  const queue = page.locator('#queue');
  await expect(queue.getByRole('link', {name:'Hack Club Hackathons'})).toHaveAttribute('href','https://hackathons.hackclub.com/');
  await queue.getByRole('button', {name:`Review event · ${event.title}`}).click();
  await expect(queue.getByRole('link', {name:event.title})).toHaveAttribute('href',featured.url);
  await expect(queue.getByRole('link', {name:'Another hackathon'})).toHaveCount(0);
  await page.locator('#daily-queue-link').click();
  await expect(page).toHaveURL(dailyPath);
  await expect(queue.getByRole('button', {name:`Review event · ${event.title}`})).toBeVisible();
  expect(requests.writes).toEqual([]);
});

test('a late daily response cannot replace the selected queue', async ({page}) => {
  const pending = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  const requests = await mocks(page, {daily:async route => {
    await pending.promise;
    await route.fulfill({json:payload([alert])});
    finished.resolve();
  }});
  await page.goto(dailyPath);
  await expect.poll(() => requests.daily).toBe(1);
  const picker = page.locator('#queue-picker');
  if (await picker.isVisible()) await picker.selectOption('catalogue');
  else await page.locator('[data-q=catalogue]').click();
  await expect(page).toHaveURL('/admin?queue=catalogue');
  pending.resolve();
  await finished.promise;
  await expect(page.locator('#queue')).toHaveText('Nothing here.');
  await expect(page.getByText(alert.title)).toHaveCount(0);
  expect(requests.writes).toEqual([]);
});
