// Digest subscription recovery and consent regressions.
import { test, expect, STAGING_URL } from './lib/base.ts';

test.describe('weekly digest subscription', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/subscribe'); });

  test('does not submit without explicit adult consent', async ({ page }) => {
    let hits = 0;
    await page.route('**/api/subscribe', route => { hits++; return route.fulfill({ status: 202, json: { status: 'check_your_email' } }); });
    await expect(page.getByLabel('How often should we email you?')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Privacy notice' })).toHaveAttribute('href', '/privacy');
    await page.getByLabel('Email address').fill('reader@example.org');
    await page.getByRole('button', { name: 'Subscribe' }).click();
    expect(hits).toBe(0);
    await expect(page.getByLabel(/I am 18 or older/)).not.toBeChecked();
    await expect(page.locator('#sub [data-msg]')).not.toContainText('Open the link');
  });

  test('shows double opt-in next step and prevents duplicate taps while sending', async ({ page }) => {
    let hits = 0;
    let release!: () => void;
    const busy = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/subscribe', async route => {
      hits++;
      await busy;
      await route.fulfill({ status: 202, json: { status: 'check_your_email' } });
    });
    await page.getByLabel('Email address').fill('reader@example.org');
    await page.getByLabel(/I am 18 or older/).check();
    const button = page.getByRole('button', { name: 'Subscribe' });
    await button.click();
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await expect(page.locator('#sub [data-msg]')).toHaveText('Sending…');
    await button.evaluate((el: HTMLButtonElement) => el.form!.requestSubmit());
    release();
    await expect(page.locator('#sub [data-msg]')).toContainText('Open the link in your email, then choose Confirm subscription.');
    await expect(page.locator('#sub [data-msg]')).toHaveAttribute('role', 'status');
    expect(hits).toBe(1);
  });

  test('offline retry keeps address and consent available', async ({ page, context }) => {
    await page.getByLabel('Email address').fill('reader@example.org');
    await page.getByLabel(/I am 18 or older/).check();
    await context.setOffline(true);
    const button = page.getByRole('button', { name: 'Subscribe' });
    await button.click();
    await expect(page.locator('#sub [data-msg]')).toHaveText('You seem to be offline. Your answers are still here; try again when you are connected.');
    await expect(page.getByLabel('Email address')).toHaveValue('reader@example.org');
    await expect(page.getByLabel(/I am 18 or older/)).toBeChecked();
    await expect(button).toBeEnabled();
    await context.setOffline(false);
  });

  test('malformed 202 receipt asks the visitor to wait and preserves their entry', async ({ page }) => {
    await page.route('**/api/subscribe', route => route.fulfill({ status: 202, json: { status: 'unexpected' } }));
    await page.getByLabel('Email address').fill('reader@example.org');
    await page.getByLabel(/I am 18 or older/).check();
    await page.getByRole('button', { name: 'Subscribe' }).click();
    await expect(page.locator('#sub [data-msg]')).toContainText('could not confirm receipt');
    await expect(page.getByLabel('Email address')).toHaveValue('reader@example.org');
    await expect(page.getByLabel(/I am 18 or older/)).toBeChecked();
  });
});

test.describe('staging digest frequency', () => {
  test.beforeEach(async ({ page }) => { await page.goto(`${STAGING_URL}/subscribe`); });

  test('links to staging privacy information for both digest frequencies', async ({ page }) => {
    await page.getByRole('link', { name: 'Privacy notice' }).click();
    await expect(page).toHaveURL(`${STAGING_URL}/privacy#digest-frequency`);
    await expect(page.locator('#digest-frequency')).toContainText('both weekly and daily subscriptions');
    await expect(page.locator('#digest-frequency')).toContainText('unsubscribe link in any digest email');
  });

  test('requires fresh consent after selecting another frequency', async ({ page }) => {
    const frequency = page.getByLabel('How often should we email you?');
    const consent = page.getByLabel(/I am 18 or older/);
    const button = page.getByRole('button', { name: 'Subscribe' });
    const requests: unknown[] = [];
    await page.route('**/api/subscribe', route => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({ status: 202, json: { status: 'check_your_email' } });
    });

    await expect(frequency).toHaveValue('');
    await expect(consent).not.toBeChecked();
    await expect(page.getByText(/up to one email per day/)).toBeVisible();
    const details = page.locator('#digest-frequency-details');
    await expect(details).toContainText('we rotate recipients, so you may get fewer emails');
    await expect(details.getByRole('link', { name: 'See all opportunities' })).toHaveAttribute('href', '/discover');
    await expect(page.getByText(/To change your frequency, unsubscribe/)).toBeVisible();
    await page.getByLabel('Email address').fill('reader@example.org');
    await consent.check();
    await button.click();
    await expect(frequency).toBeFocused();
    expect(requests).toEqual([]);

    await frequency.selectOption('weekly');
    await page.getByLabel(/Send me the Grantbase weekly digest/).check();
    await frequency.selectOption('daily');
    const dailyConsent = page.getByLabel(/Send me the Grantbase daily digest/);
    await expect(dailyConsent).not.toBeChecked();
    await button.click();
    expect(requests).toEqual([]);

    await dailyConsent.check();
    await button.click();
    await expect(page.locator('#sub [data-msg]')).toContainText('Open the link in your email, then choose Confirm subscription.');
    expect(requests).toEqual([{ email: 'reader@example.org', cadence: 'daily', consent: true, turnstile: 'fixture-subscribe' }]);
    await expect(frequency).toHaveValue('');
    await expect(consent).not.toBeChecked();
    await expect(page.getByLabel(/at the frequency I selected/)).toBeVisible();
  });
});
