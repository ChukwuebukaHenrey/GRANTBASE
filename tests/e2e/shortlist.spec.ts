import { test, expect, isolate, seedSession, doc } from './lib/base.ts';

test('Saved walks private saves in bounded batches and flags unavailable listings', async ({ page }) => {
  await isolate(page, true);
  await seedSession(page);
  const sample = doc('fixture-open-scholarship');
  const rows = Array.from({ length: 51 }, (_, i) => ({
    cycle_id: `00000000-0000-4000-8000-${String(i).padStart(12,'0')}`, application_stage: 'considering'
  }));
  const lengths:number[] = [];
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/save\?/, r => {
    const params = new URL(r.request().url()).searchParams;
    expect(params.get('member_id')).toBe('eq.u1');
    expect(params.get('order')).toBe('cycle_id.asc');
    expect(params.get('limit')).toBe('50');
    const cursor = params.get('cycle_id');
    if (cursor) expect(cursor).toBe('gt.' + rows[49].cycle_id);
    return r.fulfill({json: cursor ? rows.slice(50) : rows.slice(0,50)});
  });
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/v_public_cycle\?/, r => {
    const filter = new URL(r.request().url()).searchParams.get('cycle_id')!;
    const ids = filter.slice(4, -1).split(',');
    lengths.push(ids.length);
    return r.fulfill({json: ids.filter(id=>id !== rows[3].cycle_id).map(id=>({doc:{
      ...sample, cycle_id: id, programme_name: 'Programme ' + id.slice(-2), programme_slug: 'p-' + id
    }}))});
  });
  await page.goto('/saved');
  await expect(page.locator('#list li')).toHaveCount(50);
  await expect(page.locator('#list')).toContainText('Programme 50');
  await expect(page.locator('#state')).toContainText('One saved listing is no longer available.');
  expect(lengths).toEqual([50,1]);
});

test('tracker can retry a failed save lookup without showing an empty account', async ({page}) => {
  await isolate(page,true);
  await seedSession(page);
  let fail = true;
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\/save\?/, r => r.fulfill(
    fail ? {status:403,json:{message:'Denied'}} : {json:[]}
  ));
  await page.goto('/tracker');
  await expect(page.locator('#desk-error')).toBeVisible();
  fail = false;
  await page.locator('#desk-retry').click();
  await expect(page.locator('#desk-error')).toBeHidden();
  await expect(page.locator('#desk-load')).toBeHidden();
});
