// S6 Saved and S7 Account islands (signed out, and signed in with a mocked Supabase), no-JS degradation.
import { test, expect, seedSession, isolate, doc, known } from './lib/base.ts';

test.describe('S6 /saved signed out', () => {
  test('sign-in prompt copy and link', async ({ page }) => {
    await page.goto('/saved');
    await expect(page.locator('h1')).toHaveText('Saved opportunities');
    const s = page.locator('#state');
    await expect(s).toHaveAttribute('role', 'status');
    await expect(s).toContainText('Sign in to see what you saved and get deadline reminders.');
    await expect(s.getByRole('link', { name: 'Sign in with email' })).toHaveAttribute('href', '/account?next=/saved');
  });
  test('page is noindex', async ({ page }) => {
    await page.goto('/saved');
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
  });
  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    test('offers a sign-in link instead of "Loading…" forever', async ({ page }) => {
      known('QA-11', 'with JS off /saved shows "Loading your saved opportunities…" forever; spec: islands degrade to a sign-in prompt or a link');
      await page.goto('/saved');
      await expect(page.locator('main').getByRole('link', { name: /sign in/i })).toHaveCount(1);
    });
  });
});

test.describe('S6 /saved signed in (mocked API)', () => {
  test.beforeEach(async ({ page }) => { await isolate(page, true); await seedSession(page); });
  const rest = (page: any, saves: unknown, status = 200, docs: unknown = []) => page.route(/fixture-test\.supabase\.co\/rest\/v1\//, (r: any) =>
    r.request().url().includes('/save') ? r.fulfill({ status, json: saves }) : r.fulfill({ json: docs }));

  test('empty state', async ({ page }) => {
    await rest(page, []);
    await page.goto('/saved');
    await expect(page.locator('#state')).toContainText("You haven't saved anything yet. Tap Save and remind me on any listing.");
    await expect(page.locator('#state').getByRole('link', { name: 'Browse opportunities' })).toHaveAttribute('href', '/browse');
  });
  test('error state', async ({ page }) => {
    await rest(page, { message: 'boom' }, 500);
    await page.goto('/saved');
    await expect(page.locator('#state')).toContainText('We could not load your saved list. Check your connection and refresh.');
  });
  test('list item, calendar card', async ({ page }) => {
    const d = doc('fixture-open-scholarship');
    await rest(page, [{ cycle_id: d.cycle_id, remind_days: [7, 2] }], 200, [{ cycle_id: d.cycle_id, programme_slug: d.programme_slug, status: 'published', deadline_at: d.deadline_at, doc: d }]);
    await page.goto('/saved');
    const li = page.locator('#list li');
    await expect(li.locator('a')).toHaveText(`${d.programme_name} (${d.label})`);
    await expect(li.locator('a')).toHaveAttribute('href', `/p/${d.programme_slug}`);
    await expect(li).toContainText(/Deadline .*\d{2}:\d{2} WAT/);
    await expect(li.getByRole('button', { name: 'Remove' })).toBeVisible();
    const cal = page.locator('#cal');
    await expect(cal.locator('h2')).toHaveText('Add deadlines to your calendar');
    await expect(cal).toContainText("Get a private calendar link that updates when deadlines change. Anyone with the link can see your saved deadlines, so don't share it.");
    await expect(cal.getByRole('button', { name: 'Create calendar link' })).toBeVisible();
  });
});

test.describe('S7 /account signed out', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/account'); });

  test('copy, fields and labels', async ({ page }) => {
    await expect(page.locator('h1:visible')).toHaveText('Sign in or create an account');
    const f = page.locator('#magic');
    await expect(page.locator('#signin')).toContainText("We'll email you a sign-in link. No password needed.");
    await expect(f.getByLabel('Email address')).toBeVisible();
    await expect(f.getByLabel('I am 18 or older')).toHaveAttribute('required', '');
    await expect(f).toContainText('Accounts are for people aged 18 and over. You can still browse and get the weekly digest without one.');
    const rem = f.getByLabel('Email me deadline reminders for opportunities I save (7 and 2 days before)');
    await expect(rem).toBeChecked();
    await expect(f).toContainText('By continuing you agree to the terms and confirm you have read the privacy notice.');
    await expect(f.getByRole('button', { name: 'Email me a sign-in link' })).toBeVisible();
    await expect(page.locator('#magic-msg')).toHaveAttribute('role', 'status');
  });

  test('18+ must be ticked (no request otherwise)', async ({ page }) => {
    let hit = 0; await page.route(/auth\/v1\/otp/, (r) => { hit++; r.fulfill({ json: {} }); });
    await page.getByLabel('Email address').fill('a@example.org');
    await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await page.waitForTimeout(300);
    expect(hit).toBe(0);
  });

  test('success and error copy', async ({ page }) => {
    let body: any;
    await page.route(/auth\/v1\/otp/, (r) => { body = r.request().postDataJSON(); r.fulfill({ json: {} }); });
    await page.getByLabel('Email address').fill('a@example.org');
    await page.getByLabel('I am 18 or older').check();
    await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await expect(page.locator('#magic-msg')).toHaveText('Check your email for a sign-in link. It works once and expires in 1 hour.');
    expect(body.email).toBe('a@example.org');
    expect(JSON.stringify(body)).toContain('is_adult');
    await page.unroute(/auth\/v1\/otp/);
    await page.route(/auth\/v1\/otp/, (r) => r.fulfill({ status: 500, json: { msg: 'x' } }));
    await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await expect(page.locator('#magic-msg')).toHaveText('We could not send the link. Check the address and try again in a minute.');
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    test('shows something usable', async ({ page }) => {
      known('QA-11', 'with JS off /account renders no content at all (both sections are `hidden`); spec: degrade to a sign-in prompt or a link');
      await page.goto('/account');
      await expect(page.locator('main h1:visible')).toHaveCount(1);
    });
  });
});

test.describe('S7 /account signed in (mocked API)', () => {
  test.beforeEach(async ({ page }) => { await isolate(page, true); await seedSession(page); await page.goto('/account'); });

  test('cards and copy', async ({ page }) => {
    await expect(page.locator('#who')).toHaveText('Signed in as tester@example.org');
    await expect(page.locator('#reminders h2')).toHaveText('Deadline reminders');
    await expect(page.locator('#profile h2')).toHaveText('Your profile (for "Check my fit")');
    await expect(page.locator('#profile')).toContainText('Saved on this device only. We use it to tell you which listed requirements you match. It is never shared with organisers.');
    await expect(page.locator('section.card h2', { hasText: 'Sign out or delete' })).toBeVisible();
  });
  test('reminder toggle messages and profile save', async ({ page }) => {
    const rem = page.locator('#rem');
    await rem.check();
    await expect(page.locator('#rem-msg')).toHaveText('Reminders on.');
    await rem.uncheck();
    await expect(page.locator('#rem-msg')).toHaveText('Reminders off. We will not email you about deadlines.');
    await page.locator('#pf select[name=level]').selectOption('200L');
    await page.getByRole('button', { name: 'Save profile on this device' }).click();
    await expect(page.locator('#pf-msg')).toHaveText('Saved on this device.');
  });
  test('delete asks for confirmation with the spec text', async ({ page }) => {
    let msg = '';
    page.once('dialog', (d) => { msg = d.message(); d.dismiss(); });
    await page.locator('summary', { hasText: 'Delete my account' }).click();
    await expect(page.locator('details')).toContainText('It cannot be undone.');
    await page.getByRole('button', { name: 'Delete my account permanently' }).click();
    await expect.poll(() => msg).toBe('Delete your Grantbase account permanently?');
  });
});
