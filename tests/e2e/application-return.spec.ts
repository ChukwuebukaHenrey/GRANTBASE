import type { Page } from '@playwright/test';
import { test, expect, doc, isolate, seedSession } from './lib/base';

const listing = doc('fixture-open-scholarship');
const path = '/p/' + listing.programme_slug;
const created = '2026-01-07T10:00:00.123456+00:00';

async function visit(page: Page, stage: string | null = 'considering', conflict = false) {
  await isolate(page, true);
  await seedSession(page);
  const writes: { filters: URLSearchParams; body: unknown }[] = [];
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/save\?/, route => {
    const request = route.request();
    if (request.method() === 'PATCH') {
      const body = request.postDataJSON();
      writes.push({ filters: new URL(request.url()).searchParams, body });
      return route.fulfill({ json: conflict ? [] : [body] });
    }
    return route.fulfill({ json: stage ? [{ cycle_id: listing.cycle_id, member_id: 'u1', application_stage: stage, created_at: created }] : [] });
  });
  await page.route('**/go/**', r => r.fulfill({ contentType: 'text/html', body: 'Organiser' }));
  await page.goto(path);
  if (stage) await expect(page.locator('[data-save]')).toHaveClass(/is-saved/);
  await expect(page.locator('#apply-return')).toBeHidden();
  await page.locator('a.cta').click();
  await expect(page.locator('body')).toHaveText('Organiser');
  expect(new URL(page.url()).search).toBe('?s=web');
  expect(writes).toEqual([]);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(path + '$'));
  if (stage) await expect(page.locator('[data-save]')).toHaveClass(/is-saved/);
  return writes;
}

for (const next of ['submitted', 'preparing']) {
  test('Apply return: only an explicit choice sets ' + next, async ({ page }) => {
    const writes = await visit(page);
    const panel = page.locator('#apply-return');
    await expect(panel).toBeVisible();
    expect(await page.evaluate(() => history.state?.gbApply)).toBeUndefined();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect(writes).toEqual([]);
    await panel.locator('[data-stage=' + next + ']').click();
    await expect(panel.getByRole('status')).toHaveText('Marked as ' + next + ' in Applications.');
    expect(writes).toHaveLength(1);
    expect(writes[0].body).toEqual({ application_stage: next });
    for (const [key, value] of Object.entries({ member_id: 'u1', cycle_id: listing.cycle_id, application_stage: 'considering', created_at: created })) {
      expect(writes[0].filters.get(key)).toBe('eq.' + value);
    }
  });
}

test('Apply return: dismissal is private and does not reappear on reload', async ({ page }) => {
  const writes = await visit(page, 'preparing');
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(page.locator('#apply-return')).toBeHidden();
  await page.reload();
  await expect(page.locator('[data-save]')).toHaveClass(/is-saved/);
  await expect(page.locator('#apply-return')).toBeHidden();
  expect(writes).toEqual([]);
});

test('Apply return: another tab signing out clears the prompt', async ({ page, context }) => {
  const writes = await visit(page);
  await expect(page.locator('#apply-return')).toBeVisible();
  const other = await context.newPage();
  await isolate(other);
  await other.goto('/');
  await other.evaluate(() => localStorage.removeItem('sb-fixture-test-auth-token'));
  await expect(page.locator('[data-save]')).toHaveAttribute('aria-label', 'Save');
  const signIn = new URL(await page.locator('[data-save]').evaluate(link => (link as HTMLAnchorElement).href));
  expect(signIn.origin).toBe(new URL(page.url()).origin);
  expect(signIn.pathname).toBe('/account');
  expect(signIn.searchParams.get('next')).toBe(path);
  expect(signIn.searchParams.get('save')).toBe(listing.cycle_id);
  await expect(page.locator('#apply-return')).toBeHidden();
  expect(writes).toEqual([]);
});

test('Apply return: a newer save wins a concurrent stage change', async ({ page }) => {
  const writes = await visit(page, 'preparing', true);
  await page.getByRole('button', { name: 'Mark submitted' }).click();
  await expect(page.locator('#apply-return [role=status]')).toContainText('Your saved listing changed');
  expect(writes).toHaveLength(1);
  expect(writes[0].filters.get('application_stage')).toBe('eq.preparing');
});

test('Apply return: an already submitted listing does not prompt again', async ({ page }) => {
  const writes = await visit(page, 'submitted');
  await expect(page.locator('#apply-return')).toBeHidden();
  expect(writes).toEqual([]);
});

test('Apply return: an unsaved listing does not prompt', async ({ page }) => {
  const writes = await visit(page, null);
  await expect(page.locator('#apply-return')).toBeHidden();
  expect(writes).toEqual([]);
});
