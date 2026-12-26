// S9 /subscribe, S10 /submit, S11 /advertise and the shared form states table (docs/05-screens.md).
import { test, expect, known, FORBIDDEN_TEXT, STAGING_URL, SPONSORED_URL } from './lib/base.ts';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
interface FormDef { path: string; id: string; endpoint: string; h1: string; button: string; fill: (p: any) => Promise<Record<string, unknown>>; success: string; ref?: string }
const FORMS: FormDef[] = [
  { path: '/subscribe', id: '#sub', endpoint: '**/api/subscribe', h1: 'Get the weekly digest', button: 'Subscribe',
    fill: async (p) => { await p.getByLabel('Email address').fill('reader@example.org'); await p.getByLabel(/I am 18 or older/).check(); return { email: 'reader@example.org', consent: true }; },
    success: "Open the link in your email, then choose Confirm subscription. If it isn't there in 5 minutes, check Spam or Promotions." },
  { path: '/submit', id: '#submit', endpoint: '**/api/submit', h1: 'Submit an opportunity', button: 'Send for review', ref: 'S-123',
    fill: async (p) => { await p.locator('[name=title]').fill('Fixture Prize (TEST)'); await p.locator('[name=org_name]').fill('Fixture Org (TEST)');
      await p.locator('[name=official_url]').fill('https://prize.example.org/apply'); await p.locator('[name=contact_email]').fill('reader@example.org');
      return { title: 'Fixture Prize (TEST)', org_name: 'Fixture Org (TEST)', official_url: 'https://prize.example.org/apply', contact_email: 'reader@example.org' }; },
    success: 'Thank you. Your reference is S-123. We review submissions within 5 working days and will email you if we publish it.' },
  { path: '/advertise', id: '#enq', endpoint: '**/api/enquiry', h1: 'Reach students who are actively looking', button: 'Send enquiry', ref: 'E-7',
    fill: async (p) => { await p.locator('[name=org_name]').fill('Fixture Org (TEST)'); await p.getByLabel('Your name').fill('Test Person'); await p.getByLabel('Work email').fill('partner@example.org');
      await p.getByLabel('Interested in').selectOption('sponsored_listing');
      return { org_name: 'Fixture Org (TEST)', contact_name: 'Test Person', contact_email: 'partner@example.org', product: 'sponsored_listing' }; },
    success: 'Thanks. Your reference is E-7. We reply within 2 working days.' },
];

for (const F of FORMS) {
  test.describe(`${F.path}`, () => {
    test.beforeEach(async ({ page }) => { await page.goto(F.path); });

    test('heading, button and status region', async ({ page }) => {
      await expect(page.locator('h1')).toHaveText(F.h1);
      await expect(page.locator(`${F.id} button[type=submit]`)).toHaveText(F.button);
      await expect(page.locator(`${F.id} [data-msg]`)).toHaveAttribute('role', 'status');
    });

    test('every field has a visible, associated label', async ({ page }) => {
      const bad = await page.locator(`${F.id} input:not([type=hidden]), ${F.id} select, ${F.id} textarea`).evaluateAll((els) => els.filter((e: any) => {
        const l = e.labels?.[0]; if (!l) return true;
        const r = l.getBoundingClientRect(); const cs = getComputedStyle(l);
        return !(l.textContent || '').trim() || r.width < 5 || r.height < 5 || cs.visibility === 'hidden';
      }).map((e: any) => e.name || e.id));
      expect(bad, `fields without a visible label: ${bad}`).toEqual([]);
    });

    test('empty submit is blocked with native validation (no request) and focuses the first invalid field', async ({ page }) => {
      let hit = 0; await page.route(F.endpoint, (r) => { hit++; r.fulfill({ status: 202, json: {} }); });
      await page.locator(`${F.id} button[type=submit]`).click();
      await page.waitForTimeout(300);
      expect(hit).toBe(0);
      expect(await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.matches(':invalid'))).toBe(true);
    });

    test('success shows the spec copy in role=status and clears the form', async ({ page }) => {
      let body: any; await page.route(F.endpoint, (r) => { body = r.request().postDataJSON(); r.fulfill({ status: 202, json: F.ref ? { reference: F.ref } : { status: 'check_your_email' } }); });
      const expected = await F.fill(page);
      await page.locator(`${F.id} button[type=submit]`).click();
      await expect(page.locator(`${F.id} [data-msg]`)).toHaveText(F.success);
      for (const [k, v] of Object.entries(expected)) expect(body[k]).toBe(v);
      await expect(page.locator(`${F.id} input[type=email]`).first()).toHaveValue('');
    });

    test('sending state: button disabled and "Sending…"', async ({ page }) => {
      await page.route(F.endpoint, async (r) => { await new Promise((x) => setTimeout(x, 1200)); await r.fulfill({ status: 202, json: {} }); });
      await F.fill(page);
      await page.locator(`${F.id} button[type=submit]`).click();
      await expect(page.locator(`${F.id} [data-msg]`)).toHaveText('Sending…');
      await expect(page.locator(`${F.id} button[type=submit]`)).toBeDisabled();
    });

    test('422 shows the server message', async ({ page }) => {
      await page.route(F.endpoint, (r) => r.fulfill({ status: 422, json: { error: { message: 'A valid email and ticked consent are required.' } } }));
      await F.fill(page);
      await page.locator(`${F.id} button[type=submit]`).click();
      await expect(page.locator(`${F.id} [data-msg]`)).toHaveText('A valid email and ticked consent are required.');
    });

    for (const [status, copy] of [[403, 'Please complete the verification check.'], [429, 'Too many requests. Try again in a minute.'], [503, 'We could not save that right now. Please try again shortly.']] as const) {
      test(`${status} shows the shared-state copy (error body without a message) (QA-13)`, async ({ page }) => {
        await page.route(F.endpoint, (r) => r.fulfill({ status, json: {} }));
        await F.fill(page);
        await page.locator(`${F.id} button[type=submit]`).click();
        await expect(page.locator(`${F.id} [data-msg]`)).toHaveText(copy);
      });
    }

    test('offline: spec message, answers kept, button usable again', async ({ page, context }) => {
      await F.fill(page);
      const before = await page.locator(`${F.id} input`).evaluateAll((els: any[]) => els.filter((e) => e.type !== 'checkbox').map((e) => e.value));
      await context.setOffline(true);
      await page.locator(`${F.id} button[type=submit]`).click();
      await expect(page.locator(`${F.id} [data-msg]`)).toHaveText('You seem to be offline. Your answers are still here; try again when you are connected.');
      const after = await page.locator(`${F.id} input`).evaluateAll((els: any[]) => els.filter((e) => e.type !== 'checkbox').map((e) => e.value));
      expect(after).toEqual(before);
      await expect(page.locator(`${F.id} button[type=submit]`)).toBeEnabled();
      await context.setOffline(false);
    });

    test('server 5xx without JSON keeps the answers', async ({ page }) => {
      await page.route(F.endpoint, (r) => r.fulfill({ status: 500, body: 'oops' }));
      await F.fill(page);
      const before = await page.locator(`${F.id} input`).evaluateAll((els: any[]) => els.filter((e) => e.type !== 'checkbox').map((e) => e.value));
      await page.locator(`${F.id} button[type=submit]`).click();
      await expect(page.locator(`${F.id} [data-msg]`)).not.toHaveText('');
      expect(await page.locator(`${F.id} input`).evaluateAll((els: any[]) => els.filter((e) => e.type !== 'checkbox').map((e) => e.value))).toEqual(before);
    });
  });
}

test.describe('/subscribe copy (S9)', () => {
  test('intro, consent wording and privacy line', async ({ page }) => {
    await page.goto('/subscribe');
    await expect(page.locator('main')).toContainText('Every Thursday morning: new scholarships, internships, fellowships and competitions, and everything closing in the next 7 days. One email a week, no account needed.');
    await expect(page.locator('label', { hasText: 'I am 18 or older' })).toHaveText(/I am 18 or older\. Send me the Grantbase weekly digest\. I can unsubscribe at any time\./);
    await expect(page.getByLabel(/I am 18 or older/)).toHaveAttribute('required', '');
    await expect(page.locator('main')).toContainText('We use your email only to send the digest. We never sell or share it.');
  });
});

test.describe('/submit copy (S10)', () => {
  test('intro, fields and note', async ({ page }) => {
    await page.goto('/submit');
    await expect(page.locator('main')).toContainText("Know a scholarship, internship or competition Nigerian students should see? Send us the official link. An editor checks every submission against the organiser's own page before it appears. Listing is free and always will be.");
    for (const l of ['I am', 'Opportunity name', 'Organisation', 'Official link (https)', 'Deadline, if you know it', 'Your email', 'Anything else']) await expect(page.locator('#submit label', { hasText: l }).first()).toBeVisible();
    expect(await page.locator('#submit select[name=kind] option').count()).toBe(3);
    await expect(page.locator('main')).toContainText("We only publish opportunities that are free to apply for, or that state any fee clearly. We will not publish anything we can't confirm on the organiser's own website.");
  });
  test('official link must be https', async ({ page }) => {
    let hit = 0; await page.route('**/api/submit', (r) => { hit++; r.fulfill({ status: 202, json: {} }); });
    await page.goto('/submit');
    await page.locator('[name=title]').fill('X'); await page.locator('[name=org_name]').fill('Y');
    await page.locator('[name=official_url]').fill('http://insecure.example.org'); await page.locator('[name=contact_email]').fill('a@example.org');
    await page.getByRole('button', { name: 'Send for review' }).click();
    await page.waitForTimeout(300);
    expect(hit).toBe(0);
  });
});

test.describe('/advertise copy (S11)', () => {
  test('sections: what you can and cannot buy, measurement statement, enquiry', async ({ page }) => {
    await page.goto('/advertise');
    await expect(page.locator('main')).toContainText('Paid placements are currently unavailable.');
    await expect(page.getByRole('heading', { name: 'What you can buy' })).toHaveCount(0);
    const buy = page.locator('h2', { hasText: 'Sponsorship options under consideration' }).locator('xpath=following-sibling::ul[1]');
    for (const x of ['Featured event', 'Sponsored listing', 'Digest slot']) await expect(buy).toContainText(x);
    const no = page.locator('h2', { hasText: "What you can't buy" }).locator('xpath=following-sibling::ul[1]');
    await expect(no).toContainText('organic rankings');
    await expect(no).toContainText("haven't verified");
    await expect(no).toContainText('Student contact details');
    await expect(page.locator('main')).toContainText('Application data stays with the organiser.');
    await expect(page.locator('main')).not.toContainText('We report views');
    await expect(page.locator('main').getByRole('link', { name: 'Advertising policy' })).toHaveAttribute('href', '/about/advertising-policy');
  });

  test('only the separately enabled fixture offers placements', async ({page}) => {
    await page.goto(SPONSORED_URL + '/advertise');
    await expect(page.getByRole('heading', {name:'What you can buy'})).toBeVisible();
    await expect(page.locator('main')).not.toContainText('Paid placements are currently unavailable.');
  });

  test('staging sponsors can choose a placement and send an enquiry from its card', async ({ page }) => {
    await page.goto(`${STAGING_URL}/advertise`);
    const placement = page.getByLabel('Interested in');
    const requests: unknown[] = [];
    await page.route('**/api/enquiry', route => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({ status: 202, json: { reference: 'E-7' } });
    });

    await page.getByRole('link', { name: 'Ask about sponsorship' }).click();
    await expect(page).toHaveURL(`${STAGING_URL}/advertise#enquiry`);
    await expect(page.getByText(/reply by email with pricing and availability/)).toBeVisible();
    await expect(placement).toHaveValue('');
    await page.getByLabel('Organisation').fill('Fixture Org (TEST)');
    await page.getByLabel('Your name').fill('Test Person');
    await page.getByLabel('Work email').fill('partner@example.org');
    await page.getByRole('button', { name: 'Send enquiry' }).click();
    await expect(placement).toBeFocused();
    expect(requests).toEqual([]);

    await page.getByRole('link', { name: 'Sponsored listing' }).click();
    await expect(page.getByRole('heading', { name: 'Ask about pricing' })).toBeFocused();
    await expect(placement).toHaveValue('sponsored_listing');
    await page.getByRole('button', { name: 'Send enquiry' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Your reference is E-7' })).toBeVisible();
    expect(requests).toEqual([{
      product: 'sponsored_listing', org_name: 'Fixture Org (TEST)', contact_name: 'Test Person',
      contact_email: 'partner@example.org', message: '', turnstile: 'fixture-enquiry',
    }]);
  });
});

test.describe('forms without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  for (const F of FORMS) test(`${F.path} static content renders and the form is present`, async ({ page }) => {
    await page.goto(F.path);
    await expect(page.locator('h1')).toHaveText(F.h1);
    await expect(page.locator(`${F.id} button[type=submit]`)).toBeVisible();
    await expect(page.locator(`${F.id} button[type=submit]`)).toBeDisabled();
    await expect(page.locator(F.id)).toHaveAttribute('method', 'post');
  });
});

test.describe('forms: Turnstile data-action per Worker route (GB-F-038)', () => {
  for (const [path, action] of [['/subscribe', 'subscribe'], ['/submit', 'submit'], ['/advertise', 'enquiry']] as const) {
    test(`${path} widget declares data-action="${action}"`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('.cf-turnstile')).toHaveAttribute('data-action', action);
    });
  }
  test('forms are template-free', async ({ page }) => {
    for (const p of ['/subscribe', '/submit', '/advertise']) { await page.goto(p); expect(await page.locator('body').innerText()).not.toMatch(FORBIDDEN_TEXT); }
  });
});
void known;
