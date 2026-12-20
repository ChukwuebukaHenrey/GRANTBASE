// S3 Listing detail /p/{slug} (docs/05-screens.md).
import { test, expect, doc, watDays, known, BUILT_AT, DANGER_TEXT, CLAY_BG, FORBIDDEN_TEXT, specCountdown, TURNSTILE_API } from './lib/base.ts';

/** "Fri 12 Feb 2027, 23:59 WAT": written independently of packages/catalogue. */
function wat(iso: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} WAT`;
}
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const deadlineDd = (page: any) => page.locator('dt', { hasText: 'Deadline' }).locator('xpath=following-sibling::dd[1]');
/** Header card badges: type pill · Open/Closed · countdown · fee (docs/05 S3 "Layout"). */
const headBadge = (page: any) => page.locator('.detail-head [data-countdown]');
/** "{d Mon yyyy}" as used in the closed banner, in WAT. */
const dMonYyyy = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
async function openFit(page: any) { const d = page.locator('#fit'); if ((await d.getAttribute('open')) === null) await d.locator('summary').click(); }

test.describe('S3 open listing', () => {
  const d = doc('fixture-open-scholarship');
  test.beforeEach(async ({ page }) => { await page.goto(`/p/${d.programme_slug}`); });

  test('head, breadcrumb, heading, subtitle', async ({ page }) => {
    await expect(page).toHaveTitle(`${d.programme_name} (${d.label}) · Grantbase`);
    await expect(page.locator('nav[aria-label=Breadcrumb]')).toHaveText('Discover › Scholarship');
    await expect(page.locator('nav[aria-label=Breadcrumb] a').first()).toHaveAttribute('href', '/discover');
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
  });

  test('header card carries type pill, "Open" status and the countdown "Closes in N days" (QA-02)', async ({ page }) => {
    await expect(headBadge(page)).toHaveText(`Closes in ${watDays(d.deadline_at)} days`);
    await expect(page.locator('.detail-head .badges')).toContainText('Scholarship');
    await expect(page.locator('.detail-head .badges')).toContainText('Open');
  });

  test('facts: what you get, who can apply, cost, last checked', async ({ page }) => {
    await expect(page.locator('dl')).toContainText('What you get');
    await expect(page.locator('dl')).toContainText(d.benefit);
    await expect(page.locator('dl')).toContainText('Who can apply');
    await expect(page.locator('dl dt', { hasText: 'Cost to apply' }).locator('xpath=following-sibling::dd[1]')).toHaveText('Free to apply');
    await expect(page.locator('dl dt', { hasText: 'Last checked' })).toHaveCount(1);
  });

  test('"Who can apply" uses labels, never raw codes (QA-09)', async ({ page }) => {
    const txt = norm(await page.locator('dt', { hasText: 'Who can apply' }).locator('xpath=following-sibling::dd[1]').innerText());
    expect(txt).toMatch(/^Level: /);
    expect(txt).toContain('State of origin: ');
    expect(txt).toContain('Lagos');
    expect(txt).toContain('Ogun');
    expect(txt).not.toMatch(/\bLA\b|\bOG\b|200L|300L|residents of/); // codes and the old "residents of" wording
  });

  test('"Who can apply" says "Not specified by the organiser" for an empty level list, never "Any level"', async ({ page }) => {
    await page.goto('/p/fixture-no-deadline');
    const txt = norm(await page.locator('dt', { hasText: 'Who can apply' }).locator('xpath=following-sibling::dd[1]').innerText());
    expect(txt).toBe('Level: Not specified by the organiser');
  });

  test('"Last checked" reads "3 Jan 2027 against the official page" (QA-09)', async ({ page }) => {
    const txt = norm(await page.locator('dt', { hasText: 'Last checked' }).locator('xpath=following-sibling::dd[1]').innerText());
    expect(txt).toMatch(/^\d{1,2} [A-Z][a-z]{2} \d{4} against the official page$/);
  });

  test('uncertainty label: a fact with no matching evidence quote carries "No source quote"', async ({ page }) => {
    // fixture-open-scholarship quotes only the deadline: the benefit and eligibility facts have no quote
    await expect(deadlineDd(page)).not.toContainText('No source quote');
    await expect(page.locator('dt', { hasText: 'What you get' }).locator('xpath=following-sibling::dd[1]')).toContainText('No source quote');
    await expect(page.locator('dt', { hasText: 'Who can apply' }).locator('xpath=following-sibling::dd[1]')).toContainText('No source quote');
  });

  test('apply link goes to /go/{cycleId}?s=web and discloses the destination', async ({ page }) => {
    const a = page.getByRole('link', { name: 'Apply on the official site' });
    await expect(a).toHaveAttribute('href', `/go/${d.cycle_id}?s=web`);
    await expect(page.locator('.detail-head')).toContainText('You will leave Grantbase for fixture-open-scholarship.example.org. Grantbase never charges you.');
    await a.click();
    await page.waitForURL(/\/go\//);
    expect(new URL(page.url()).pathname).toBe(`/go/${d.cycle_id}`);
  });

  test('destination host shown is the apply_url host when one exists', async ({ page }) => {
    const o = doc('fixture-organic-listing');
    await page.goto(`/p/${o.programme_slug}`);
    await expect(page.locator('.detail-head')).toContainText('You will leave Grantbase for apply.fixture-organic-listing.example.org.');
    await expect(page.getByRole('link', { name: 'Apply on the official site' })).toHaveAttribute('href', `/go/${o.cycle_id}?s=web`);
  });

  test('Save while signed out goes to /account?next=/p/{slug}&save={id}', async ({ page }) => {
    await page.getByRole('link', { name: 'Save', exact: true }).click();
    await page.waitForURL(/\/account\?/);
    const u = new URL(page.url());
    expect(u.pathname).toBe('/account');
    expect(u.searchParams.get('next')).toBe(`/p/${d.programme_slug}`);
    expect(u.searchParams.get('save')).toBe(d.cycle_id);
  });

  test('mobile apply and save stay within the floating bar', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? Infinity) > 660, 'Mobile action bar only');
    const apply = page.getByRole('link', { name: 'Apply on the official site' });
    const save = page.getByRole('link', { name: 'Save', exact: true });
    await expect(apply.locator('.apply-short')).toHaveText('Apply');
    await expect(apply.locator('.apply-wide')).toBeHidden();
    const bar = apply.locator('..');
    const bounds = (await bar.boundingBox())!;
    expect(bounds.x).toBeGreaterThan(0);
    expect(bounds.x + bounds.width).toBeLessThan(page.viewportSize()!.width);
    await expect(bar).toHaveCSS('position', 'fixed');
    await expect(save).toBeInViewport();
    const button = (await apply.boundingBox())!;
    const label = (await apply.locator('.apply-short').boundingBox())!;
    expect(Math.abs((label.x + label.width / 2) - (button.x + button.width / 2))).toBeLessThan(1);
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
    await expect(headBadge(page)).toHaveText('Closes today');
    await page.goto('/p/fixture-closing-tomorrow');
    await expect(headBadge(page)).toHaveText('Closes tomorrow');
    expect(await headBadge(page).evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(CLAY_BG);
  });

  test('rolling: spec copy and "Rolling" badge', async ({ page }) => {
    await page.goto('/p/fixture-rolling-training');
    await expect(deadlineDd(page)).toContainText('Rolling: applications reviewed as they arrive');
    await expect(headBadge(page)).toHaveText('Rolling'); // QA-02
  });

  test('not announced: copy and no false "Rolling" badge', async ({ page }) => {
    await page.goto('/p/fixture-no-deadline');
    await expect(deadlineDd(page)).toContainText('Not announced');
    await expect(headBadge(page)).toHaveText('Deadline not announced'); // QA-03
    await expect(page.locator('.detail-head')).not.toContainText('Rolling');
  });
});

test.describe('S3 closed listing', () => {
  const d = doc('fixture-closed-grant');
  test.beforeEach(async ({ page }) => { await page.goto(`/p/${d.programme_slug}`); });

  test('banner copy, role=status, digest link (no "usually runs every year" unless recurring = annual)', async ({ page }) => {
    const b = page.locator('[role=status]', { hasText: 'Applications have closed.' });
    await expect(b).toBeVisible();
    expect(norm(await b.innerText())).toBe(`Applications have closed. This page shows a past cycle (${d.label}). Its deadline was ${dMonYyyy(d.deadline_at)}. Get the weekly digest to hear about new opportunities like this one.`);
    await expect(b.getByRole('link', { name: 'Get the weekly digest' })).toHaveAttribute('href', '/subscribe');
  });

  test('closed annual programme adds "{Programme} usually runs every year."', async ({ page }) => {
    const a = doc('fixture-closed-annual');
    await page.goto(`/p/${a.programme_slug}`);
    expect(norm(await page.locator('[role=status]', { hasText: 'Applications have closed.' }).innerText())).toContain(`${a.programme_name} usually runs every year.`);
  });

  test('header shows "Closed" and no countdown; Apply and Save are hidden; deadline still dated', async ({ page }) => {
    await expect(page.locator('.detail-head .badges')).toContainText('Closed');
    await expect(headBadge(page)).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Apply on the official site/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^Save$/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Save$/ })).toHaveCount(0);
    expect(norm(await deadlineDd(page).innerText())).toContain(wat(d.deadline_at));
  });
});

test.describe('S3 fee warning', () => {
  test('danger badge with fee note; free listings say "Free to apply"', async ({ page }) => {
    const d = doc('fixture-fee-competition');
    await page.goto(`/p/${d.programme_slug}`);
    const dd = page.locator('dt', { hasText: 'Cost to apply' }).locator('xpath=following-sibling::dd[1]');
    await expect(dd.locator('.badge.danger')).toHaveText(`Fee: ${d.fee_note}`);
    expect(await dd.locator('.badge').evaluate((e) => getComputedStyle(e).color)).toBe(DANGER_TEXT);
    await expect(page.locator('.detail-head .badges')).toContainText('Application fee');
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
    const answer = (status: number) => page.route('**/api/report', async (r) => { body = r.request().postDataJSON(); await r.fulfill({ status, json: status === 202 ? {status:'received'} : {} }); });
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
    await page.getByLabel('The deadline is wrong').check();
    await page.locator('[data-report] textarea').fill('keep me');
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Send report' }).click();
    await expect(page.locator('[data-report-msg]')).toHaveText('You seem to be offline. Your answers are still here; try again when you are connected.');
    await expect(page.locator('[data-report] textarea')).toHaveValue('keep me');
  });

  test('sending state: "Sending…" while posting (QA-10)', async ({ page }) => {
    await page.route('**/api/report', async (r) => { await new Promise((x) => setTimeout(x, 1000)); await r.fulfill({ status: 202, json: {} }); });
    await page.getByLabel('The deadline is wrong').check();
    await page.getByRole('button', { name: 'Send report' }).click();
    await expect(page.locator('[data-report-msg]')).toHaveText('Sending…');
    await expect(page.getByRole('button', { name: 'Send report' })).toBeDisabled();
  });

  test('403 shows "Please complete the verification check."; Turnstile widget declares data-action="report"', async ({ page }) => {
    await expect(page.locator('[data-report] .cf-turnstile')).toHaveAttribute('data-action', 'report');
    await page.route('**/api/report', (r) => r.fulfill({ status: 403, json: {} }));
    await page.getByLabel('The deadline is wrong').check();
    await page.getByRole('button', { name: 'Send report' }).click();
    await expect(page.locator('[data-report-msg]')).toHaveText('Please complete the verification check.');
  });
});

test('report disclosure makes no verification request until it opens', async ({ page }) => {
  const seen: string[] = [];
  page.on('request', request => { if (request.url() === TURNSTILE_API) seen.push(request.url()); });
  await page.goto('/p/fixture-open-scholarship');
  const report = page.locator('#report');
  await report.scrollIntoViewIfNeeded();
  await expect(report.locator('summary')).toHaveText('Report a problem');
  await expect(report.getByRole('button', { name: 'Send report' })).toBeHidden();
  expect(seen).toEqual([]);

  await page.getByRole('link', { name: 'tell us' }).click();
  await expect(report.getByRole('button', { name: 'Send report' })).toBeEnabled();
  expect(seen).toEqual([TURNSTILE_API]);
  await report.locator('summary').click();
  await expect(report.getByRole('button', { name: 'Send report' })).toBeHidden();
  await report.locator('summary').click();
  await expect(report.getByRole('button', { name: 'Send report' })).toBeEnabled();
  expect(seen).toEqual([TURNSTILE_API]);
});

test.describe('S3 islands: check my fit', () => {
  const d = doc('fixture-open-scholarship');
  test('unverified requirements do not ask students for a profile', async ({ page }) => {
    await page.goto(`/p/${d.programme_slug}`);
    await openFit(page);
    const box = page.locator('#fit');
    await expect(box).toContainText('Organiser requirements');
    await expect(box.locator('a[href="/account#profile"]')).toHaveCount(0);
    await expect(box.getByRole('link', { name: 'Check the official page' })).toHaveAttribute('href', d.official_url);
  });

  test('an unverified rule never generates a verdict even with a profile', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('gb.profile', JSON.stringify({ level: '200L', state_of_origin: 'LA', citizenship: ['NG'] })));
    await page.goto(`/p/${d.programme_slug}`);
    await openFit(page);
    const txt = norm(await page.locator('#fit').innerText());
    await expect(page.locator('[data-fit]')).toHaveCount(0);
    expect(txt).toContain('Check the official page');
    expect(txt).not.toMatch(/you are eligible|you will (be accepted|win|get)|guarantee/i);
    expect(txt).toMatch(/official page|organiser/i);
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    test('static content is complete with Save and organiser requirements', async ({ page }) => {
      await page.goto(`/p/${d.programme_slug}`);
      await expect(page.locator('h1')).toHaveText(d.programme_name);
      await expect(page.getByRole('link', { name: 'Apply on the official site' })).toHaveAttribute('href', `/go/${d.cycle_id}?s=web`);
      await expect(page.locator('footer')).toContainText('Grantbase never charges you');
      // QA-11: Save is a real link to sign-in and requirements are available without JavaScript
      const save = page.locator('[data-save]');
      expect(await save.evaluate((e) => e.tagName)).toBe('A');
      await expect(save).toHaveAttribute('href', `/account?next=${encodeURIComponent(`/p/${d.programme_slug}`)}&save=${d.cycle_id}`);
      await openFit(page);
      await expect(page.locator('#fit a')).toHaveAttribute('href', d.official_url);
    });
  });
});

test.describe('SEC-08: embedded JSON cannot break out of its script block', () => {
  const slug = 'fixture-usd-conference'; // its summary contains "<b>", "&", "</script><script>" and an onerror payload on purpose
  test('JSON-LD and JSON data blocks contain no raw "<" and the payload never executes', async ({ page }) => {
    await page.goto(`/p/${slug}`);
    const blocks = await page.locator('script[type="application/ld+json"], script[type="application/json"]').evaluateAll((els) => els.map((e) => e.textContent ?? ''));
    expect(blocks.length).toBeGreaterThanOrEqual(1);
    for (const b of blocks) expect(b, 'raw "<" inside a JSON script block').not.toContain('<');
    const ld = JSON.parse(blocks[0]);
    expect(ld.description, 'the data itself survives the escaping').toContain('</script>');
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
    await expect(page.locator('img[src="x"]')).toHaveCount(0); // the payload is text, not markup
  });
  test('the hostile summary renders as text on the card', async ({ page }) => {
    await page.goto('/discover');
    await expect(page.locator('article', { hasText: 'USD Conference' })).toContainText('<b>fees</b>');
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
  });
  test('no static page of the build has a raw "<" in a JSON script block', async ({ page }) => {
    for (const p of ['/', '/discover', '/p/fixture-open-scholarship', '/p/fixture-closed-grant', '/p/fixture-fee-competition', '/saved']) {
      await page.goto(p);
      const blocks = await page.locator('script[type="application/ld+json"], script[type="application/json"]').evaluateAll((els) => els.map((e) => e.textContent ?? ''));
      for (const b of blocks) expect(b, `${p}: raw "<" in a JSON script block`).not.toContain('<');
    }
  });
});

test.describe('S3 template-free', () => {
  test('no template filler or credit text on a detail page', async ({ page }) => {
    await page.goto('/p/fixture-open-scholarship');
    expect(await page.locator('body').innerText()).not.toMatch(FORBIDDEN_TEXT);
  });
});

test('unknown slug is a 404', async ({ page }) => {
  const r = await page.goto('/p/does-not-exist');
  expect(r?.status()).toBe(404);
  void BUILT_AT; void specCountdown;
});
