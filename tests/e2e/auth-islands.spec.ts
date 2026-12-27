// S6 Saved and S7 Account islands (signed out, and signed in with a mocked Supabase), no-JS degradation.
import { test, expect, seedSession, isolate, doc, known } from './lib/base.ts';

test.describe('S6 /saved signed out', () => {
  test('sign-in prompt copy and link', async ({ page }) => {
    await page.goto('/saved');
    await expect(page.locator('h1')).toHaveText('Saved opportunities');
    const s = page.locator('#state');
    await expect(s).toHaveAttribute('role', 'status');
    await expect(s).toContainText('Sign in to see what you saved and manage deadline reminders.');
    await expect(s.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/account?next=/saved');
  });
  test('page is noindex', async ({ page }) => {
    await page.goto('/saved');
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
  });
  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    test('offers the sign-in prompt and link instead of "Loading…" forever (QA-11)', async ({ page }) => {
      await page.goto('/saved');
      await expect(page.locator('#state')).toContainText('Sign in to see what you saved and manage deadline reminders.');
      await expect(page.locator('#state')).not.toContainText('Loading');
      await expect(page.locator('main').getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/account?next=/saved');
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
    await expect(page.locator('#state')).toContainText("You haven't saved anything yet. Tap Save on any open listing.");
    await expect(page.locator('#state').getByRole('link', { name: 'Browse opportunities' })).toHaveAttribute('href', '/discover');
  });
  test('error state', async ({ page }) => {
    await rest(page, { message: 'boom' }, 500);
    await page.goto('/saved');
    await expect(page.locator('#state')).toContainText('We could not load your saved list. Check your connection and refresh.');
  });
  test('list item, calendar card', async ({ page }) => {
    const d = doc('fixture-open-scholarship');
    await rest(page, [{ cycle_id: d.cycle_id, created_at: '2026-12-01T10:00:12.123456Z', remind_days: [7, 2] }], 200, [{ cycle_id: d.cycle_id, programme_slug: d.programme_slug, status: 'published', deadline_at: d.deadline_at, doc: d }]);
    await page.goto('/saved');
    const li = page.locator('#list li');
    await expect(li.locator('a')).toHaveText(`${d.programme_name} (${d.label})`);
    await expect(li.locator('a')).toHaveAttribute('href', `/p/${d.programme_slug}/${d.cycle_id}`);
    await expect(li).toContainText(/Deadline .*\d{2}:\d{2} WAT/);
    await expect(li.getByRole('button', { name: 'Remove' })).toBeVisible();
    const cal = page.locator('#cal');
    await expect(cal.locator('h2')).toHaveText('Add deadlines to your calendar');
    await expect(cal).toContainText("Get a private calendar link that updates when deadlines change. Anyone with the link can see your saved deadlines, so don't share it.");
    await expect(cal.getByRole('button', { name: 'Create calendar link' })).toBeVisible();
    await expect(page.locator('#list h2')).toHaveText('Upcoming deadlines');
    await li.getByRole('button', { name: 'Remove' }).click();
    await expect(page.locator('#list li')).toHaveCount(0);
    await expect(cal).toBeHidden();
    await expect(page.locator('#state a')).toHaveText('Browse opportunities');
  });
});

test.describe('S7 /account signed out', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/account'); });

  test('copy, fields and labels', async ({ page }) => {
    await expect(page.locator('h1:visible')).toHaveText('Sign in or create an account');
    const f = page.locator('#magic');
    await expect(page.locator('#signin')).toContainText("Sign in to save opportunities and manage deadline reminders.");
    await expect(f.getByLabel('Email address')).toBeVisible();
    await expect(f.getByLabel('I am 18 or older')).toHaveAttribute('required', '');
    await expect(f).toContainText('You can browse without an account. You must be 18 or older to create an account or subscribe to the weekly digest.')
    const rem = f.getByLabel('Turn on email reminders for saved opportunities with confirmed deadline times');
    await expect(rem).not.toBeChecked();
    await expect(f).toContainText('By continuing you agree to the terms and confirm you have read the privacy notice.');
    await expect(f.getByRole('button', { name: 'Email me a code' })).toBeVisible();
    await expect(page.locator('#magic-msg')).toHaveAttribute('role', 'status');
  });

  test('18+ must be ticked (no request otherwise)', async ({ page }) => {
    let hit = 0; await page.route(/auth\/v1\/otp/, (r) => { hit++; r.fulfill({ json: {} }); });
    await page.getByLabel('Email address').fill('a@example.org');
    await page.getByRole('button', { name: 'Email me a code' }).click();
    await page.waitForTimeout(300);
    expect(hit).toBe(0);
  });

  test('success and error copy', async ({ page }) => {
    let body: any;
    await page.route(/auth\/v1\/otp/, (r) => { body = r.request().postDataJSON(); r.fulfill({ json: {} }); });
    await page.getByLabel('Email address').fill('a@example.org');
    await page.locator('#magic').getByLabel('I am 18 or older').check();
    await page.getByRole('button', { name: 'Email me a code' }).click();
    await expect(page.locator('#magic-msg')).toHaveText('Check your inbox for the latest sign-in email.');
    expect(body.email).toBe('a@example.org');
    expect(JSON.stringify(body)).toContain('is_adult');
    await page.unroute(/auth\/v1\/otp/);
    await page.route(/auth\/v1\/otp/, (r) => r.fulfill({ status: 500, json: { msg: 'x' } }));
    await page.getByRole('button', { name: 'Send another code' }).click();
    await expect(page.locator('#magic-msg')).toHaveText('We couldn’t send a code. Check the email address and try again.');
  });

  test.describe('email code verification', () => {
    test.beforeEach(async ({ page }) => {
      await page.goto('/account?next=/saved');
      await page.getByLabel('Email address').fill('tester@example.org');
      await page.locator('#magic').getByLabel('I am 18 or older').check();
      await page.getByRole('button', { name: 'Email me a code' }).click();
      await expect(page.locator('#code-address')).toContainText('tester@example.org');
    });

    for (const token of ['012345', '00123456']) {
      test(`verifies a code with ${token.length} digits and returns to the requested page`, async ({ page }) => {
        let verification: unknown;
        await page.route(/auth\/v1\/verify/, route => {
          verification = route.request().postDataJSON();
          return route.fulfill({ json: {
            access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
            user: { id: 'u1', email: 'tester@example.org', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
          } });
        });
        await page.getByLabel('Sign-in code (6 or 8 digits)').fill(token);
        await page.getByRole('button', { name: 'Verify code' }).click();
        await expect(page).toHaveURL(/\/saved\/?$/);
        expect(verification).toMatchObject({ email: 'tester@example.org', token, type: 'email' });
      });
    }

    test('blocks invalid codes before contacting Supabase', async ({ page }) => {
      const requests: string[] = [];
      page.on('request', request => {
        if (request.url().includes('/auth/v1/verify')) requests.push(request.url());
      });
      const input = page.getByLabel('Sign-in code (6 or 8 digits)');
      for (const invalid of ['', '12345', '1234567', '123456789', '12a456', '123 4567']) {
        await input.fill(invalid);
        await page.getByRole('button', { name: 'Verify code' }).click();
        await expect(input).toHaveValue(invalid);
        await expect(input).toBeFocused();
        expect(await input.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
      }
      expect(requests).toHaveLength(0);
    });
  });

  test('Google appears when enabled and sends a PKCE request after the age checkbox', async ({ page }) => {
    await page.route(/auth\/v1\/settings/, route => route.fulfill({ json: { external: { google: true } } }));
    let authorization: URL | undefined;
    await page.route(/auth\/v1\/authorize/, route => {
      authorization = new URL(route.request().url());
      return route.fulfill({ status: 200, contentType: 'text/plain', body: 'Google login requested' });
    });
    await page.goto('/account?next=/admin');
    const google = page.getByRole('button', { name: 'Continue with Google' });
    await google.click();
    expect(authorization).toBeUndefined();
    await page.locator('#magic').getByLabel('I am 18 or older').check();
    await google.click();
    await expect(page.locator('body')).toHaveText('Google login requested');
    expect(authorization?.searchParams.get('provider')).toBe('google');
    expect(authorization?.searchParams.get('code_challenge')).toBeTruthy();
    const callback = new URL(authorization!.searchParams.get('redirect_to')!);
    expect(callback.pathname).toBe('/auth/callback');
    expect(callback.searchParams.get('next')).toBe('/admin');
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    test('explains that signing in needs JavaScript and links to the no-account paths (QA-11)', async ({ page }) => {
      await page.goto('/account');
      await expect(page.locator('main h1:visible')).toHaveCount(1);
      await expect(page.locator('main h1:visible')).toHaveText('Sign in or create an account');
      await expect(page.locator('main')).toContainText('Signing in needs JavaScript turned on in your browser. You can still browse opportunities and get the weekly digest without an account.');
      await expect(page.locator('main').getByRole('link', { name: 'browse opportunities' })).toHaveAttribute('href', '/discover');
      await expect(page.locator('main').getByRole('link', { name: 'get the weekly digest' })).toHaveAttribute('href', '/subscribe');
    });
  });
});

test.describe('S7 /account signed in (mocked API)', () => {
  test.beforeEach(async ({ page }) => { await isolate(page, true); await seedSession(page);
    await page.route(/rpc\/my_settings/, r => r.fulfill({json:{ reminders:false }}));
    await page.goto('/account'); });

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
    await page.locator('details.danger-zone summary', { hasText: 'Delete my account' }).click();
    await expect(page.locator('details.danger-zone')).toContainText('It cannot be undone.');
    await page.getByRole('button', { name: 'Delete my account permanently' }).click();
    await expect.poll(() => msg).toBe('Delete your Grantbase account permanently?');
  });
});

// S8 Finish signing in (docs/05 S8; SEC-05 / GB-F-019 open-redirect guard; login-CSRF confirmation step).
test.describe('S8 /auth/callback', () => {
  const SESSION = { access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'u1', aud: 'authenticated', email: 'tester@example.org', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } };
  const verifyOk = (page: any) => page.route(/fixture-test\.supabase\.co\/auth\/v1\/verify/, (r: any) => r.fulfill({ json: SESSION }));
  const sign = async (page: any, qs: string) => { await page.goto(`/auth/callback?token_hash=abc&type=email${qs}`); await page.getByRole('button', { name: 'Sign me in' }).click(); };

  test('first state: heading, one-tap button, noindex', async ({ page }) => {
    await page.goto('/auth/callback?token_hash=abc');
    await expect(page.locator('h1')).toHaveText('Finish signing in');
    await expect(page.locator('#msg')).toHaveText('Tap the button to sign in to Grantbase.');
    await expect(page.locator('#msg')).toHaveAttribute('role', 'status');
    await expect(page.getByRole('button', { name: 'Sign me in' })).toBeVisible();
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
  });

  test('confirmation step names the account and offers Continue / "This isn\'t me – sign out"; nothing is automatic', async ({ page }) => {
    await verifyOk(page);
    await page.goto('/auth/callback?token_hash=abc&next=/p/fixture-open-scholarship');
    await page.waitForTimeout(500);
    await expect(page.getByRole('link', { name: 'Continue' })).toBeHidden(); // no silent sign-in before the tap
    await page.getByRole('button', { name: 'Sign me in' }).click();
    await expect(page.locator('#msg')).toHaveText('You are signed in as tester@example.org.');
    await expect(page.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/p/fixture-open-scholarship');
    await expect(page.getByRole('button', { name: "This isn't me – sign out" })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/auth/callback'); // still waiting for the user
  });

  test('"This isn\'t me" signs out and says nothing was saved', async ({ page }) => {
    await verifyOk(page);
    let loggedOut = 0; await page.route(/fixture-test\.supabase\.co\/auth\/v1\/logout/, (r: any) => { loggedOut++; r.fulfill({ status: 204, body: '' }); });
    await sign(page, '');
    await page.getByRole('button', { name: "This isn't me – sign out" }).click();
    await expect(page.locator('#msg')).toHaveText('You are signed out. Back to sign in.');
    expect(loggedOut).toBeGreaterThan(0);
    await expect(page.getByRole('link', { name: 'Continue' })).toBeHidden();
  });

  test('OAuth code is exchanged once after the user taps Sign me in', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('sb-fixture-test-auth-token-code-verifier', JSON.stringify('fixture-google-verifier')));
    let exchanges = 0;
    await page.route(/auth\/v1\/token\?grant_type=pkce/, route => {
      exchanges++;
      expect(route.request().postDataJSON()).toMatchObject({ auth_code: 'fixture-oauth-code', code_verifier: 'fixture-google-verifier' });
      return route.fulfill({ json: SESSION });
    });
    await page.goto('/auth/callback?code=fixture-oauth-code&next=/admin');
    await expect(page.getByRole('button', { name: 'Sign me in' })).toBeVisible();
    expect(exchanges).toBe(0);
    await page.getByRole('button', { name: 'Sign me in' }).click();
    await expect(page.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/admin');
    expect(exchanges).toBe(1);
  });

  test('no token: "This link is missing the sign-in code. Back to sign in."', async ({ page }) => {
    await page.goto('/auth/callback');
    await expect(page.locator('#msg')).toHaveText('This link is missing the sign-in code. Back to sign in.');
    await expect(page.locator('#msg a')).toHaveAttribute('href', '/account');
  });

  test('expired link: "This sign-in link has expired or was already used. Back to sign in."', async ({ page }) => {
    await page.route(/fixture-test\.supabase\.co\/auth\/v1\/verify/, (r: any) => r.fulfill({ status: 403, json: { code: 403, error_code: 'otp_expired', msg: 'expired' } }));
    await sign(page, '');
    await expect(page.locator('#msg')).toHaveText('This sign-in link has expired or was already used. Back to sign in.');
    await expect(page.locator('#msg a')).toHaveAttribute('href', '/account');
  });

  // SEC-05: `next` must be a same-origin path. Every hostile spelling falls back to /saved.
  const HOSTILE: Array<[string, string]> = [
    ['//evil', '&next=%2F%2Fevil'], ['//evil (raw)', '&next=//evil'], ['/\\evil', '&next=%2F%5Cevil'], ['/%09/evil (encoded tab)', '&next=%2F%09%2Fevil'],
    ['/%09/evil (literal %09)', '&next=%2F%2509%2Fevil'], ['https://evil.example', '&next=https%3A%2F%2Fevil.example'], ['javascript:alert(1)', '&next=javascript%3Aalert(1)'],
    ['///evil', '&next=%2F%2F%2Fevil'], ['/%2f/evil', '&next=%2F%252f%2Fevil'],
  ];
  for (const [label, qs] of HOSTILE) {
    test(`next=${label} is refused: Continue goes to /saved`, async ({ page }) => {
      await verifyOk(page);
      await sign(page, qs);
      const cont = page.getByRole('link', { name: 'Continue' });
      await expect(cont).toBeVisible();
      const href = await cont.getAttribute('href');
      expect(href).toBe('/saved');
      expect(new URL(href!, page.url()).origin).toBe(new URL(page.url()).origin);
    });
  }
  test('a safe same-origin next (with query) is kept', async ({ page }) => {
    await verifyOk(page);
    await sign(page, '&next=%2Fp%2Ffixture-open-scholarship%3Fx%3D1');
    await expect(page.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/p/fixture-open-scholarship?x=1');
  });
});

test('a first-time Google user must finish signup before account settings appear', async ({ page }) => {
  await seedSession(page);
  await page.route(/auth\/v1\/user/, route => route.fulfill({ json: {
    id: 'u1', email: 'tester@example.org', app_metadata: { provider: 'google' }, user_metadata: {}, created_at: '2026-01-01T00:00:00Z',
  } }));
  await page.route(/rest\/v1\/member\?/, route => route.fulfill({ json: [] }));
  let adult: boolean | undefined;
  await page.route(/rest\/v1\/rpc\/finish_google_signup/, route => {
    adult = route.request().postDataJSON().p_confirm_adult;
    return route.fulfill({ json: 'complete' });
  });
  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'Finish creating your account' })).toBeVisible();
  await expect(page.locator('#me')).toBeHidden();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  expect(adult).toBeUndefined();
  await page.locator('#google-confirm').getByLabel('I am 18 or older').check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page).toHaveURL(/\/saved\/?$/);
  expect(adult).toBe(true);
});

test('the optional enrolment field stays local, survives edits and clears without losing citizenship', async ({ page }) => {
  await isolate(page, true);
  await seedSession(page);
  await page.goto('/account#profile');
  const status = page.getByLabel('Enrolment status (optional)');
  const country = page.locator('#pf input[name=citizenship]');
  const save = page.getByRole('button', { name: 'Save profile on this device' });
  await expect(status).toHaveValue('');
  await expect(country).toHaveValue('');
  await status.selectOption('postgraduate');
  await country.fill('Nigeria');
  await save.click();
  await expect(page.locator('#pf-msg')).toHaveText('Saved on this device.');
  await page.reload();
  await expect(status).toHaveValue('postgraduate');
  await expect(country).toHaveValue('NG');
  await country.fill('ZZ');
  await save.click();
  await expect(page.locator('#pf-msg')).toContainText('two-letter country code');
  await page.reload();
  await expect(country).toHaveValue('NG');
  await status.selectOption('');
  await save.click();
  await expect(page.locator('#pf-msg')).toHaveText('Saved on this device.');
  await page.reload();
  await expect(status).toHaveValue('');
  await expect(country).toHaveValue('NG');
});
