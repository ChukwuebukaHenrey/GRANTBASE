import { test, expect, isolate, seedSession, doc } from './lib/base.ts';

test('tracker invites guests to sign in without exposing saved records', async ({ page }) => {
  await page.goto('/tracker');
  await expect(page.locator('#tracker-add')).toHaveAttribute('href', '/account?next=/tracker');
  await expect(page.locator('#lanes .ticket')).toHaveCount(0);
});

test('tracker persists a private stage change and restores the last saved value on conflict', async ({ page }) => {
  await isolate(page, true);
  await seedSession(page);
  const d = doc('fixture-open-scholarship');
  const created = '2026-11-02T08:03:24.123456+00:00';
  let stage = 'considering';
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/v_public_cycle\?/, r => r.fulfill({json:[{doc:d}]}));
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/save\?/, r => {
    const req = r.request();
    const params = new URL(req.url()).searchParams;
    expect(params.get('member_id')).toBe('eq.u1');
    if (req.method() === 'PATCH') {
      expect(params.get('created_at')).toBe('eq.' + created);
      expect(params.get('cycle_id')).toBe('eq.' + d.cycle_id);
      expect(params.get('application_stage')).toBe('eq.' + stage);
      if (stage === 'preparing') return r.fulfill({status:409, json:{message:'Changed in another tab'}});
      stage = req.postDataJSON().application_stage;
      return r.fulfill({json:{application_stage:stage}});
    }
    expect(params.get('select')).toContain('created_at');
    return r.fulfill({json:[{cycle_id:d.cycle_id,application_stage:stage,created_at:created}]});
  });
  await page.goto('/tracker');
  await page.locator('[data-stage=considering] select').selectOption('preparing');
  await expect(page.locator('#tracker-note')).toContainText('moved to Preparing');
  await page.reload();
  const select = page.locator('[data-stage=preparing] select');
  await expect(select).toHaveValue('preparing');
  await select.selectOption('submitted');
  await expect(page.locator('#tracker-note')).toContainText('wasn’t saved');
  await expect(select).toHaveValue('preparing');
  await expect(select).toBeFocused();
});
