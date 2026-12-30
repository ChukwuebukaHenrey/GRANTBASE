import { test, expect, isolate, seedSession } from './lib/base.ts';

const endpoint = '**/rest/v1/rpc/admin_usage';
const path = '/admin/analytics';
function report(period: number, empty=false) {
  const days = Array.from({ length: period }, (_,i) => ({
    day: new Date(Date.UTC(2031,0,31+i-period)).toISOString().slice(0,10),
    views: empty ? 0 : i+1, listing_opens: empty ? 0 : i, whatsapp: empty ? 0 : i % 2,
    searches: empty ? 0 : 4, empty_searches: empty ? 0 : 1, applies: empty ? 0 : 2,
  }));
  return {
    days, saves: 6, signups: 3,
    pages: empty ? [] : [{ page:'listing', views: 8 }, { page:'discover', views: 4 }],
    listings: empty ? [] : [{ title:'Scholarship <b>test</b>', label:'2031 intake', views:8, applies:2 }],
  };
}

test('admin opens analytics, changes period and can see daily totals on a narrow screen', async ({page}) => {
  await isolate(page,true);
  await seedSession(page);
  await page.route('**/rest/v1/staff?*', r => r.fulfill({json:[{role:'admin'}]}));
  const periods: number[] = [];
  await page.route(endpoint, route => {
    expect(route.request().headers().authorization).toBe('Bearer a.b.c');
    const days = route.request().postDataJSON().p_days;
    periods.push(days);
    return route.fulfill({ json: report(days,days === 1) });
  });
  await page.goto('/admin');
  await page.getByRole('link',{name:'Analytics'}).click();
  await expect(page).toHaveURL(path);
  await expect(page.locator('#views')).toHaveText('28');
  await expect(page.locator('#whatsapp')).toHaveText('3');
  await expect(page.locator('#listing-opens')).toHaveText('21');
  await expect(page.locator('#bars .referral-bar')).toHaveCount(3);
  await expect(page.locator('#bars > span').nth(1)).toHaveAttribute('title', /2 views · 1 from WhatsApp$/);
  await expect(page.locator('#searches')).toHaveText('28');
  await expect(page.locator('#misses')).toHaveText('7 · 25%');
  await expect(page.locator('#applies')).toHaveText('14');
  await expect(page.locator('#saves')).toHaveText('6');
  await expect(page.locator('#signups')).toHaveText('3');
  await expect(page.locator('#listings tbody th')).toHaveText('Scholarship <b>test</b> · 2031 intake');
  await expect(page.locator('#pages li').first()).toHaveText('Opportunity details8');
  await page.getByRole('button',{name:'30 days'}).click();
  await expect(page.locator('#views')).toHaveText('465');
  await expect(page.locator('#whatsapp')).toHaveText('15');
  await page.locator('summary').filter({hasText:'Daily breakdown'}).click();
  await expect(page.locator('#daily tbody tr')).toHaveCount(30);
  await expect(page.locator('#daily tbody tr').last().locator('td')).toHaveText(['30','29','1','4','1','2']);
  await expect(page.locator('#daily tbody tr').last().locator('td').nth(1)).toHaveAttribute('data-label','Listing opens');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button',{name:'Today'}).click();
  await expect(page.locator('#no-views')).toBeVisible();
  await expect(page.locator('#listing-opens')).toHaveText('0');
  await expect(page.locator('#whatsapp')).toHaveText('0');
  await expect(page.locator('#no-listings')).toBeVisible();
  await expect(page.locator('#listings')).toBeHidden();
  await expect(page.locator('#misses')).toHaveText('—');
  expect(periods).toEqual([7,30,1]);
});

test('signed-out visitors see sign-in without requesting any aggregates', async ({page}) => {
  const requests: string[] = [];
  page.on('request',req => { if (/admin_usage|api\/usage/.test(req.url())) requests.push(req.url()); });
  await page.goto(path);
  await expect(page.locator('#login')).toHaveAttribute('href','/account?next=%2Fadmin%2Fanalytics');
  await expect(page.locator('#metrics')).toBeHidden();
  expect(requests).toEqual([]);
});

test('report failure does not show zeros and denied access clears the report', async ({page}) => {
  await isolate(page,true);
  await seedSession(page);
  let attempts = 0;
  await page.route(endpoint, r => {
    ++attempts;
    if (attempts === 1) return r.fulfill({status:400,json:{code:'PGRST202',message:'missing'}});
    if (attempts === 2) return r.fulfill({json:report(7)});
    return r.fulfill({status:403,json:{code:'42501',message:'admin only'}});
  });
  await page.goto(path);
  await expect(page.locator('#status')).toContainText('unavailable');
  await expect(page.locator('#metrics')).toBeHidden();
  await page.getByRole('button',{name:'Try again'}).click();
  await expect(page.locator('#views')).toHaveText('28');
  await page.getByRole('button',{name:'Today'}).click();
  await expect(page.locator('#status')).toContainText('Only Grantbase admins');
  await expect(page.locator('#metrics')).toBeHidden();
  await expect(page.locator('#period')).toBeHidden();
});

test('a session change removes the private dashboard', async ({page}) => {
  await isolate(page,true);
  await seedSession(page);
  await page.route(endpoint, r => r.fulfill({ json:report(7) }));
  await page.goto(path);
  await expect(page.locator('#metrics')).toBeVisible();
  await page.evaluate(() => dispatchEvent(new StorageEvent('storage',{key:'sb-fixture-test-auth-token',newValue:null})));
  await expect(page.locator('#session-ended')).toBeVisible();
  await expect(page.locator('#metrics')).toHaveCount(0);
});
