import { test, expect, isolate, seedSession } from './lib/base.ts';

test('an unconfirmed account deletion stays on the account page without promising success or an unowned inbox', async ({page}) => {
  await isolate(page, true);
  await seedSession(page);
  let calls = 0;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/rpc\/delete_me$/, async route => {
    calls++;
    await pending;
    await route.fulfill({ status: 403, json: { message: 'Rejected' } });
  });
  await page.goto('/account');
  await page.locator('details.danger-zone summary').click();
  const remove = page.locator('#del');
  page.once('dialog', dialog => dialog.accept());
  await remove.click();
  await expect(remove).toBeDisabled();
  release();
  await expect(page.locator('#delete-msg')).toContainText('couldn’t confirm deletion');
  await expect(remove).toBeEnabled();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.locator('#me')).not.toContainText('@grantbase.ng');
  expect(calls).toBe(1);
});
