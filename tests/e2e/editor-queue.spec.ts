import type { Page } from '@playwright/test';
import { test, expect, isolate, seedSession } from './lib/base.ts';

const programme = {name:'Study grant',type:'grant',disciplines:['general'],slug:'study-grant'};
const today = {id:'date',status:'in_review',programme,label:'Cohort A',deadline_on:'2031-01-02',risk_score:40};
const review = [
  ...Array.from({length:97}, (_,i) => ({...today,id:'later-'+i,label:'Later '+i,deadline_on:'2031-01-10'})),
  {...today,id:'tomorrow',label:'Cohort B',deadline_at:'2031-01-02T23:30:00Z',deadline_on:null},
  {...today,id:'earlier',label:'Past',deadline_at:'2031-01-01T23:00:00Z',deadline_on:null},
  {...today,id:'check',label:'Registration',open_when_checked:true,deadline_on:null},
  today,
];
const weekly = [
  {id:'later',last_checked_at:'2031-01-01T01:00:00Z'},
  {id:'next',last_checked_at:'2030-12-25T23:01:00Z'},
  {id:'past',last_checked_at:'2030-12-25T23:00:00Z'},
  {id:'missing',last_checked_at:null},
].map(row => ({...row,programme,label:row.id,status:row.id === 'past' ? 'quarantined' : 'published',open_when_checked:true}));
const quarantined = {...today,id:'quarantined',label:'Quarantined cohort',status:'quarantined'};

async function mount(page: Page, mode: 'review'|'weekly'|'failure'|'focus'|'duplicate'|'quarantine'|'quarantine-empty'|'quarantine-failure') {
  await isolate(page,true);
  await page.clock.install({time:new Date('2031-01-01T23:00:00Z')});
  await seedSession(page);
  const writes: string[] = [];
  let fail = mode === 'failure';
  let incidentFail = mode === 'quarantine-failure';
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, route => {
    const req = route.request();
    const url = new URL(req.url());
    const key = url.pathname.split('/').pop()!;
    if (key === 'cycle') {
      const params = url.searchParams;
      if (params.get('status') === 'eq.quarantined') {
        if (req.method() === 'HEAD') {
          if (incidentFail) { incidentFail = false; return route.fulfill({status:403,body:''}); }
          const count = mode === 'quarantine' ? 1 : 0;
          return route.fulfill({status:200,body:'',headers:{'access-control-expose-headers':'content-range','content-range':`*/${count}`}});
        }
        const data = mode === 'quarantine' ? [quarantined] : [];
        return route.fulfill({json:data,headers:{'access-control-expose-headers':'content-range','content-range':data.length ? '0-0/1' : '*/0'}});
      }
      const rows = params.get('open_when_checked') === 'eq.true' ? weekly : mode === 'weekly' ? [] :
        mode === 'focus' ? [...review, ...[1,2,3].map(minute => ({
          ...today,id:'timed-'+minute,deadline_on:null,deadline_at:'2031-01-01T23:0'+minute+':00Z',
        }))] : review;
      const cursor = params.get('id');
      const start = cursor ? rows.findIndex(row => 'gt.' + row.id === cursor) + 1 : 0;
      if (cursor) expect(start).toBe(100);
      if (start && fail) {
        fail = false;
        return route.fulfill({status:403,json:{message:'unavailable'}});
      }
      const data = rows.slice(start,start + Number(params.get('limit')));
      if (start && mode === 'duplicate') data[0] = rows[start - 1];
      return route.fulfill({json:data,headers:{
        'access-control-expose-headers':'content-range',
        'content-range':data.length ? '0-' + (data.length - 1) + '/' + (rows.length - start) : '*/0',
      }});
    }
    if (req.method() !== 'GET' && !['load_editor_draft','editor_eligibility_coverage'].includes(key)) writes.push(key);
    const tables: Record<string, unknown> = {
      staff:[{role:mode === 'weekly' ? 'admin' : 'editor'}],opp_type:[{code:'grant',label:'Grant'}],
      discipline:[{code:'general',label:'General'}],load_editor_draft:{cycle:today,revision:'one',evidence:[]},
    };
    return route.fulfill({json:tables[key] ?? []});
  });
  await page.goto('/admin');
  return writes;
}

test('review sorts across batches in WAT and keeps the staff search on return', async ({page}) => {
  await page.emulateMedia({colorScheme:'dark'});
  const writes = await mount(page,'review');
  const queue = page.locator('#queue');
  const cards = queue.locator('.card');
  const filter = queue.getByLabel('Timing (WAT)');
  const search = queue.getByRole('searchbox');
  await expect(queue).toContainText('101 of 101 listings');
  await expect(cards.first()).toContainText('2 Jan 2031 (time not stated)');
  await expect(cards.first()).toContainText('Due today');
  await expect(cards.first()).toContainText('admin');
  await expect(cards.first()).not.toContainText('23:59');
  await expect(cards.nth(1)).toContainText('00:30 WAT');
  await expect(cards.nth(1)).toContainText('Due tomorrow');
  await expect(page.locator('#queue-picker option[value=registrations]')).toHaveCount(0);
  expect(await queue.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await search.focus();
  await expect(search).toHaveCSS('outline-style','solid');
  await expect(search).toHaveCSS('background-color',await filter.evaluate(el => getComputedStyle(el).backgroundColor));
  expect(await search.evaluate(el => getComputedStyle(el,'::placeholder').color))
    .toBe(await cards.first().locator('.muted').evaluate(el => getComputedStyle(el).color));
  await filter.selectOption('registration');
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('Check registration before publishing');
  await filter.selectOption('soon');
  await expect(cards).toHaveCount(2);
  await search.fill('coHORT a');
  await expect(cards).toHaveCount(1);
  await cards.getByRole('link').click();
  await expect(page.locator('#publish')).toBeDisabled();
  await expect(page.locator('#slug-preview').locator('..')).toHaveText('127.0.0.1:4321/p/study-grant');
  await page.locator('#close-editor').click();
  await expect(filter).toHaveValue('soon');
  await expect(search).toHaveValue('coHORT a');
  await search.fill('unmatched');
  await expect(queue).toContainText('No matching listings');
  await queue.getByRole('button',{name:'Reset'}).click();
  await expect(queue).toContainText('101 of 101 listings');
  expect(writes).toEqual([]);
});

test('weekly checks include missing and expired checks and update at seven days', async ({page}) => {
  const writes = await mount(page,'weekly');
  const queue = page.locator('#queue');
  await expect(queue).toHaveText('Nothing here.');
  const picker = page.locator('#queue-picker');
  if (await picker.isVisible()) await picker.selectOption('registrations');
  else await page.locator('[data-q=registrations]').click();
  const filter = queue.getByLabel('Timing (WAT)');
  await filter.selectOption('due');
  await expect(queue).toContainText('2 of 4 listings');
  await expect(queue.locator('.card').first()).toContainText('No check recorded');
  await expect(queue).toContainText('quarantined · recheck by 02/01/2031, 00:00:00 WAT');
  await page.clock.fastForward(61_000);
  await expect(queue).toContainText('3 of 4 listings');
  await expect(queue).not.toContainText('1970');
  await expect(queue).not.toContainText('verified',{ignoreCase:true});
  expect(writes).toEqual([]);
});

test('a failed second batch offers retry without incomplete counts', async ({page}) => {
  await mount(page,'failure');
  const queue = page.locator('#queue');
  await expect(queue.getByRole('alert')).toContainText('Could not load this queue');
  await expect(queue.locator('.card')).toHaveCount(0);
  await queue.getByRole('button',{name:'Try again'}).click();
  await expect(queue).toContainText('101 of 101 listings');
});

test('a duplicate cycle across batches fails even when the total is unchanged', async ({page}) => {
  await mount(page,'duplicate');
  const queue = page.locator('#queue');
  await expect(queue.getByRole('alert')).toContainText('Could not load this queue');
  await expect(queue.locator('.card')).toHaveCount(0);
  await expect(queue.getByRole('button',{name:'Try again'})).toBeVisible();
});

test('staff incident count links directly to quarantined listings', async ({page}) => {
  await mount(page,'quarantine');
  const indicator = page.getByRole('status').filter({hasText:'quarantined and awaiting review'});
  await expect(indicator).toContainText('1 listing quarantined and awaiting review.');
  const link = indicator.getByRole('link',{name:'Review quarantined listings'});
  await link.click();
  await expect(page.locator('[data-q=quarantined]')).toHaveAttribute('aria-current','page');
  await expect(page.locator('#queue')).toContainText('Quarantined cohort');
});

test('staff incident count handles zero and a failed check with retry', async ({page}) => {
  await mount(page,'quarantine-empty');
  const indicator = page.locator('#quarantine-incident');
  await expect(indicator).toContainText('No listings are quarantined and awaiting review.');
  await expect(indicator.getByRole('link')).toBeHidden();
});

test('staff incident count reports errors and can retry', async ({page}) => {
  await mount(page,'quarantine-failure');
  const indicator = page.locator('#quarantine-incident');
  await expect(indicator).toContainText('Could not check quarantined listings.');
  await indicator.getByRole('button',{name:'Try again'}).click();
  await expect(indicator).toContainText('No listings are quarantined and awaiting review.');
});

test('timed updates keep keyboard focus on a listing or pager, falling back to the filter', async ({page}) => {
  await mount(page,'focus');
  const queue = page.locator('#queue');
  const listing = queue.locator('[data-open=date]');
  const next = queue.getByRole('button',{name:'Next'});
  const filter = queue.getByLabel('Timing (WAT)');
  await listing.focus();
  await page.clock.fastForward(61_000);
  await expect(queue.locator('[data-open=timed-1]')).toHaveCount(0);
  await expect(listing).toBeFocused();
  await next.focus();
  await page.clock.fastForward(60_000);
  await expect(next).toBeFocused();
  await filter.selectOption('soon');
  await queue.locator('[data-open=timed-3]').focus();
  await page.clock.fastForward(60_000);
  await expect(queue.locator('[data-open=timed-3]')).toHaveCount(0);
  await expect(filter).toBeFocused();
});
