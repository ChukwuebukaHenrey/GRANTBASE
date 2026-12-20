import type { Page } from '@playwright/test';
import type { PublicDoc } from '../../packages/catalogue/src/index.ts';
import { test, expect, isolate, seedSession, doc } from './lib/base.ts';

const now = new Date('2027-02-04T10:00:00Z');
const day = 86_400_000;
const created = '2027-01-12T10:00:00.123456Z';
const at = (offset: number) => new Date(now.getTime() + offset).toISOString();
type Application = { doc: PublicDoc; stage: string };

function application(slug: string, stage: string, changes: Partial<PublicDoc>): Application {
  return { doc: { ...doc(slug), status: 'published', deadline_on: null, ...changes }, stage };
}

async function openTracker(page: Page, records: Application[], beforeWrite?: () => Promise<void>) {
  await page.clock.install({ time: now });
  await isolate(page, true);
  await seedSession(page);
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/save\?/, async route => {
    const request = route.request();
    if (request.method() === 'PATCH') {
      await beforeWrite?.();
      const id = new URL(request.url()).searchParams.get('cycle_id');
      const record = records.find(record => id === 'eq.' + record.doc.cycle_id)!;
      record.stage = request.postDataJSON().application_stage;
      return route.fulfill({ json: { application_stage: record.stage } });
    }
    return route.fulfill({ json: records.map(({doc,stage}) => ({ cycle_id: doc.cycle_id, application_stage: stage, created_at: created })) });
  });
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/v_public_cycle\?/, route =>
    route.fulfill({ json: records.map(({doc}) => ({doc})) }));
  await page.goto('/tracker');
  return page.getByRole('group', { name: 'Filter applications' });
}

test('tracker prioritises open applications and keeps deadline filters in both layouts', async ({ page }) => {
  const closed = application('fixture-closed-grant', 'considering', { deadline_at: at(-day) });
  const urgentDeadline = 120_000;
  const urgent = application('fixture-open-scholarship', 'considering', { deadline_at: at(urgentDeadline) });
  const dateOnly = application('fixture-usd-conference', 'preparing', { deadline_at: null, deadline_on: '2027-02-06' });
  const submitted = application('fixture-fee-competition', 'submitted', { deadline_at: at(2 * day) });
  const later = application('fixture-organic-listing', 'considering', { deadline_at: at(8 * day) });
  const stale = application('fixture-rolling-training', 'preparing', {
    deadline_at: null, rolling: false, open_when_checked: true, last_checked_at: at(-8 * day)
  });
  const filters = await openTracker(page, [closed, urgent, dateOnly, submitted, later, stale]);
  const stage = (key: string) => page.locator(`[data-stage=${key}]`);
  const visibleTitles = () => page.locator('#lanes .ticket:visible h3');
  await expect(stage('considering').locator('h3')).toHaveText([
    urgent.doc.programme_name, later.doc.programme_name, closed.doc.programme_name
  ]);
  await expect(page.locator('#tracker-results')).toHaveText('6 applications.');
  await expect(filters.getByRole('button', {name:'Closing soon'}).locator('span')).toHaveText('2');
  await expect(filters.getByRole('button', {name:'Closed or needs recheck'}).locator('span')).toHaveText('2');

  await filters.getByRole('button', {name:'Closing soon'}).click();
  await expect(visibleTitles()).toHaveText([urgent.doc.programme_name, dateOnly.doc.programme_name]);
  await expect(stage('submitted').locator('[data-size]')).toHaveText('0');
  await expect(stage('preparing').locator('.date:visible')).toContainText('time not stated');
  await page.getByRole('button', {name:'List', exact:true}).click();
  await expect(visibleTitles()).toHaveText([urgent.doc.programme_name, dateOnly.doc.programme_name]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  const link = page.getByRole('link', {name:urgent.doc.programme_name, exact:true});
  const back = page.locator('.crumbs a').first();
  await link.click();
  await expect(back).toHaveText('Applications');
  await expect(back).toHaveAttribute('href', '/tracker');
  await back.click();
  await expect(page.getByRole('button', {name:'List', exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(filters.getByRole('button', {name:'Closing soon'})).toHaveAttribute('aria-pressed','true');
  await expect(link).toBeFocused();

  await filters.getByRole('button', {name:'Closed or needs recheck'}).click();
  await expect(visibleTitles()).toHaveText([closed.doc.programme_name, stale.doc.programme_name]);
  await expect(page.locator('#lanes .ticket:visible .date')).toHaveText(['Closed', 'Registration needs rechecking']);

  const soon = filters.getByRole('button', {name:'Closing soon'});
  await soon.click();
  await link.click();
  await expect(back).toHaveText('Applications');
  await page.clock.fastForward(urgentDeadline + 1000);
  await back.click();
  await expect(soon).toHaveAttribute('aria-pressed','true');
  await expect(soon).toBeFocused();
  await expect(visibleTitles()).toHaveText([dateOnly.doc.programme_name]);
});

test('submitting an urgent application updates the count and returns focus to the active filter', async ({ page }) => {
  const urgent = application('fixture-open-scholarship', 'preparing', { deadline_at: at(day) });
  const filters = await openTracker(page, [urgent]);
  const soon = filters.getByRole('button', {name:'Closing soon'});
  await soon.click();
  const stage = page.getByRole('combobox', {name:'Stage for ' + urgent.doc.programme_name});
  await stage.focus();
  await stage.selectOption('submitted');
  await expect(page.locator('#tracker-note')).toContainText('moved to Submitted');
  await expect(page.locator('#tracker-results')).toHaveText('No unfinished applications close in the next seven days.');
  await expect(soon.locator('span')).toHaveText('0');
  await expect(soon).toBeFocused();
  await filters.getByRole('button', {name:'All applications'}).click();
  await expect(page.locator('[data-stage=submitted]').getByRole('combobox')).toHaveValue('submitted');
});

test('deadline filters refresh during a pending stage change', async ({ page }) => {
  const urgent = application('fixture-open-scholarship', 'considering', { deadline_at: at(30_000) });
  const later = application('fixture-organic-listing', 'considering', { deadline_at: at(7 * day + 15_000) });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const filters = await openTracker(page, [urgent, later], () => pending);
  const soon = filters.getByRole('button', {name:'Closing soon'});
  const closed = filters.getByRole('button', {name:'Closed or needs recheck'});
  const stage = page.getByRole('combobox', {name:'Stage for ' + urgent.doc.programme_name});
  await soon.click();
  await expect(soon.locator('span')).toHaveText('1');
  await page.clock.fastForward(16_000);
  await expect(soon.locator('span')).toHaveText('2');
  await stage.selectOption('preparing');
  try {
    await expect(stage).toBeDisabled();
    await page.clock.fastForward(15_000);
    await expect(soon.locator('span')).toHaveText('1');
    await expect(closed.locator('span')).toHaveText('1');
    await closed.click();
    await expect(stage).toBeDisabled();
    await expect(page.locator('#lanes .ticket:visible .date')).toHaveText('Closed');
  } finally {
    finish();
  }
  await expect(page.locator('[data-stage=preparing]').getByRole('combobox')).toHaveValue('preparing');
  await expect(stage).toBeEnabled();
  await expect(closed).toHaveAttribute('aria-pressed','true');
  await expect(closed).toBeFocused();
});
