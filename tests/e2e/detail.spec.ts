// S3 Listing detail /p/{slug} (docs/05-screens.md).
import { test, expect, doc, watDays, known, BUILT_AT } from './lib/base.ts';

/** "Fri 12 Feb 2027, 23:59 WAT": written independently of packages/catalogue. */
function wat(iso: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} WAT`;
}
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const deadlineDd = (page: any) => page.locator('dt', { hasText: 'Deadline' }).locator('xpath=following-sibling::dd[1]');

test.describe('S3 open listing', () => {
  const d = doc('fixture-open-scholarship');
  test.beforeEach(async ({ page }) => { await page.goto(`/p/${d.programme_slug}`); });

  test('head, breadcrumb, heading, subtitle', async ({ page }) => {
    await expect(page).toHaveTitle(`${d.programme_name} (${d.label}) · Grantbase`);
    await expect(page.locator('main > p.muted').first()).toHaveText('Browse › Scholarship');
    await expect(page.locator('h1')).toHaveText(d.programme_name);
    await expect(page.locator('h1 + p')).toHaveText(`${d.label} · ${d.org_name}`);
  });

  test('deploy-verification meta and Event JSON-LD', async ({ page }) => {
    await expect(page.locator('meta[name=gb-version]')).toHaveAttribute('content', String(d.version_id));
    const hash = await page.locator('meta[name=gb-hash]').getAttribute('content');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent())!);
    expect(ld['@type']).toBe('Event');
    expect(ld.name).toBe(d.programme_name);
  });

  test('deadline is explicit WAT with countdown beside it', async ({ page }) => {
    const dd = deadlineDd(page);
    expect(norm(await dd.innerText())).toContain(wat(d.deadline_at));
    expect(norm(await dd.innerText())).toMatch(/\d{2}:\d{2} WAT/);
    await expect(dd.locator('.badge')).toHaveCount(1);
  });

  test('countdown badge reads "Closes in N days"', async ({ page }) => {
    known('QA-02', 'detail badge says "N days left", spec says "Closes in N days"');
    await expect(deadlineDd(page).locator('.badge')).toHaveText(`Closes in ${watDays(d.deadline_at)} days`);
  });

  test('facts: what you get, who can apply, cost, last checked', async ({ page }) => {
    await expect(page.locator('dl')).toContainText('What you get');
    await expect(page.locator('dl')).toContainText(d.benefit);
    await expect(page.locator('dl')).toContainText('Who can apply');
    await expect(page.locator('dl dt', { hasText: 'Cost to apply' }).locator('xpath=following-sibling::dd[1]')).toHaveText('Free to apply');
    await expect(page.locator('dl dt', { hasText: 'Last checked' })).toHaveCount(1);
  });

  test('"Who can apply" uses plain language, not raw codes', async ({ page }) => {
    known('QA-09', 'levels/states are printed as raw codes ("200L, 300L · residents of LA, OG"; "any")');
    const txt = norm(await page.locator('dt', { hasText: 'Who can apply' }).locator('xpath=following-sibling::dd[1]').innerText());
    expect(txt).not.toMatch(/\bLA\b|\bOG\b/); // state codes should be names
  });

  test('"Last checked" date has no weekday/zero-padding noise ("3 Jan 2027")', async ({ page }) => {
    known('QA-09', 'Last checked prints "Sun 29 Nov 2026" / padded day; spec example is "3 Jan 2027"');
    const txt = norm(await page.locator('dt', { hasText: 'Last checked' }).locator('xpath=following-sibling::dd[1]').innerText());
    expect(txt).toMatch(/^\d{1,2} [A-Z][a-z]{2} \d{4}/);
  });

  test('apply link goes to /go/{cycleId}?s=web and discloses the destination', async ({ page }) => {
    const a = page.getByRole('link', { name: 'Apply on the official site' });
    await expect(a).toHaveAttribute('href', `/go/${d.cycle_id}?s=web`);
    await expect(page.locator('aside')).toContainText('You will leave Grantbase for fixture-open-scholarship.example.org. Grantbase never charges you.');
    await a.click();
    await page.waitForURL(/\/go\//);
    expect(new URL(page.url()).pathname).toBe(`/go/${d.cycle_id}`);
  });

  test('destination host shown is the apply_url host when one exists', async ({ page }) => {
    const o = doc('fixture-organic-listing');
    await page.goto(`/p/${o.programme_slug}`);
    await expect(page.locator('aside')).toContainText('You will leave Grantbase for apply.fixture-organic-listing.example.org.');
    await expect(page.locator('aside a.btn')).toHaveAttribute('href', `/go/${o.cycle_id}?s=web`);
  });

  test('Save while signed out goes to /account?next=/p/{slug}&save={id}', async ({ page }) => {
    await page.getByRole('button', { name: 'Save and remind me' }).click();
    await page.waitForURL(/\/account\?/);
    const u = new URL(page.url());
    expect(u.pathname).toBe('/account');
    expect(u.searchParams.get('next')).toBe(`/p/${d.programme_slug}`);
    expect(u.searchParams.get('save')).toBe(d.cycle_id);
  });

  test('save message region is role=status', async ({ page }) => {
    await expect(page.locator('#save-msg')).toHaveAttribute('role', 'status');
  });

  test('evidence block quotes the official page', async ({ page }) => {
    const s = page.locator('section', { hasText: 'Where this information comes from' });
    await expect(s).toContainText('Applications close on the date shown (fictional quote).');
    await expect(s).toContainText('fixture-open-scholarship.example.org');
    await expect(s).toContainText('checked 2026-11-28');
  });

  test('trust line in footer', async ({ page }) => {
    await expect(page.locator('footer')).toContainText('Grantbase never charges you to find or apply for an opportunity.');
  });
});

test.describe('S3 deadline variants', () => {
  test('closing today / tomorrow countdown', async ({ page }) => {
    await page.goto('/p/fixture-closing-today');
    await expect(deadlineDd(page).locator('.badge')).toHaveText('Closes today');
    await page.goto('/p/fixture-closing-tomorrow');
    await expect(deadlineDd(page).locator('.badge')).toHaveText('Closes tomorrow');
  });

  test('rolling: spec copy and "Rolling" badge', async ({ page }) => {
    await page.goto('/p/fixture-rolling-training');
    await expect(deadlineDd(page)).toContainText('Rolling: applications reviewed as they arrive');
    known('QA-02', 'detail badge for rolling says "Rolling deadline", spec says "Rolling"');
    await expect(deadlineDd(page).locator('.badge')).toHaveText('Rolling');
  });

  test('not announced: copy and no false "Rolling" badge', async ({ page }) => {
    await page.goto('/p/fixture-no-deadline');
    await expect(deadlineDd(page)).toContainText('Not announced');
    known('QA-03', 'no-deadline listing shows a "Rolling deadline" badge next to "Not announced"');
    await expect(deadlineDd(page)).not.toContainText('Rolling');
  });
});

test.describe('S3 closed listing', () => {
  const d = doc('fixture-closed-grant');
  test.beforeEach(async ({ page }) => { await page.goto(`/p/${d.programme_slug}`); });

  test('banner copy, role=status, digest link', async ({ page }) => {
    const b = page.locator('p.card[role=status]');
    await expect(b).toBeVisible();
    await expect(b).toHaveText(`Applications have closed. ${d.programme_name} usually runs every year. Get the weekly digest to hear when it reopens.`);
    await expect(b.getByRole('link', { name: 'Get the weekly digest' })).toHaveAttribute('href', '/subscribe');
  });

  test('Apply and Save are hidden; deadline still dated', async ({ page }) => {
    await expect(page.getByRole('link', { name: /Apply on the official site/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Save and remind me/ })).toHaveCount(0);
    expect(norm(await deadlineDd(page).innerText())).toContain(wat(d.deadline_at));
  });
});

test.describe('S3 fee warning', () => {
  test('danger badge with fee note; free listings say "Free to apply"', async ({ page }) => {
    const d = doc('fixture-fee-competition');
    await page.goto(`/p/${d.programme_slug}`);
    const dd = page.locator('dt', { hasText: 'Cost to apply' }).locator('xpath=following-sibling::dd[1]');
    await expect(dd.locator('.badge.danger')).toHaveText(`Fee: ${d.fee_note}`);
    expect(await dd.locator('.badge').evaluate((e) => getComputedStyle(e).color)).toBe('rgb(161, 38, 13)');
    await expect(dd).not.toContainText('Free to apply');
  });
});

test.describe('S3 report a problem', () => {
  const d = doc('fixture-open-scholarship');
  test.beforeEach(async ({ page }) => { await page.goto(`/p/${d.programme_slug}#report`); });

  test('radio options and labels exactly as spec', async ({ page }) => {
    const labels = (await page.locator('[data-report] fieldset label').allInnerTexts()).map(norm);
    expect(labels).toEqual(['The deadline is wrong', 'The link is broken or goes somewhere else', 'Who can apply is wrong', 'This looks like a scam or asks for money', 'Something else']);
    await expect(page.locator('[data-report] label', { hasText: 'Details (optional)' }).locator('textarea')).toHaveCount(1);
    await expect(page.locator('[data-report-msg]')).toHaveAttribute('role', 'status');
  });

  test('success 202, 429 and other-error copy; body carries cycle id and field', async ({ page }) => {
    let body: any;
    const answer = (status: number) => page.route('**/api/report', async (r) => { body = r.request().postDataJSON(); await r.fulfill({ status, json: {} }); });
    await answer(202);
    await page.getByLabel('This looks like a scam or asks for money').check();
    await page.getByRole('button', { name: 'Send report' }).click();
    await expect(page.locator('[data-report-msg]')).toHaveText('Thank you. An editor will check this within 2 working days.');
    expect(body.cycle_id).toBe(d.cycle_id);
    expect(body.field).toBe('scam');
    await page.unroute('**/api/report');
    await answer(429);
    await page.getByLabel('The deadline is wrong').check();
    await page.getByRole('button', { name: 'Send report' }).click();
    await expect(page.locator('[data-report-msg]')).toHaveText('Too many reports from your connection. Try again in a minute.');
    await page.unroute('**/api/report');
    await answer(500);
    await page.getByRole('button', { name: 'Send report' }).click();
    await expect(page.locator('[data-report-msg]')).toHaveText('We could not send that. Please try again.');
  });

  test('offline: message says answers are kept; sending state disables button', async ({ page, context }) => {
    known('QA-10', 'report form has no "Sending…" state and no offline handling (fetch rejection is unhandled, no message shown)');
    await page.getByLabel('The deadline is wrong').check();
    await page.locator('[data-report] textarea').fill('keep me');
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Send report' }).click();
    await expect(page.locator('[data-report-msg]')).toHaveText('You seem to be offline. Your answers are still here; try again when you are connected.');
    await expect(page.locator('[data-report] textarea')).toHaveValue('keep me');
  });
});

test.describe('S3 islands: check my fit', () => {
  const d = doc('fixture-open-scholarship');
  test('no profile: prompt copy and profile link', async ({ page }) => {
    await page.goto(`/p/${d.programme_slug}`);
    await page.locator('#fit summary').click();
    const box = page.locator('[data-fit]');
    await expect(box).toContainText('Add your level, course and state on your profile to check your fit. It stays on this device.');
    await expect(box.getByRole('link', { name: 'profile' })).toHaveAttribute('href', '/account#profile');
  });

  test('with a stored profile a verdict badge appears and never promises eligibility', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('gb.profile', JSON.stringify({ level: '200L', state_of_origin: 'LA', citizenship: ['NG'] })));
    await page.goto(`/p/${d.programme_slug}`);
    await page.locator('#fit summary').click();
    const txt = norm(await page.locator('[data-fit]').innerText());
    expect(txt).toMatch(/You meet the listed criteria|Nothing rules you out|Check the official page|Doesn't match your profile/);
    expect(txt).not.toMatch(/you are eligible|you will (be accepted|win|get)|guarantee/i);
    expect(txt).toMatch(/official page|organiser/i);
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    test('static content is complete; Save and Check my fit degrade to a link', async ({ page }) => {
      await page.goto(`/p/${d.programme_slug}`);
      await expect(page.locator('h1')).toHaveText(d.programme_name);
      await expect(page.getByRole('link', { name: 'Apply on the official site' })).toHaveAttribute('href', `/go/${d.cycle_id}?s=web`);
      await expect(page.locator('footer')).toContainText('Grantbase never charges you');
      known('QA-11', 'with JS off "Save and remind me" is a dead <button> and "Check my fit" opens an empty panel; spec: islands degrade to a sign-in prompt or a link');
      const save = page.locator('aside').getByText('Save and remind me');
      expect(await save.evaluate((e) => e.tagName)).toBe('A');
      await page.locator('#fit summary').click();
      await expect(page.locator('[data-fit]')).not.toBeEmpty();
    });
  });
});

test('unknown slug is a 404', async ({ page }) => {
  const r = await page.goto('/p/does-not-exist');
  expect(r?.status()).toBe(404);
  void BUILT_AT;
});
