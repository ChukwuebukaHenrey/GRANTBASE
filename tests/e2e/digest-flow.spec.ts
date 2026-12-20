// Focused weekly digest subscription recovery and consent regressions.
import { test, expect } from './lib/base.ts';

test.describe('weekly digest subscription', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/subscribe'); });

  test('does not submit without explicit adult consent', async ({ page }) => {
    let hits = 0;
    await page.route('**/api/subscribe', route => { hits++; return route.fulfill({ status: 202, json: { status: 'check_your_email' } }); });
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
