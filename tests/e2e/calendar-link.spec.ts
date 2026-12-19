import { test, expect, isolate, seedSession, doc } from './lib/base.ts';

test('a replacement needs confirmation and a failed status lookup never replaces a private feed', async ({page}) => {
  await isolate(page, true);
  await seedSession(page);
  const d = doc('fixture-open-scholarship');
  const tokens:string[] = [];
  let failed = false;
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/save')) return route.fulfill({json:[{cycle_id:d.cycle_id,application_stage:'considering'}]});
    if (path.endsWith('/v_public_cycle')) return route.fulfill({json:[{doc:d}]});
    if (path.endsWith('/my_settings')) return route.fulfill(failed ? {status:403,json:{message:'Unknown'}} : {json:{calendar:!!tokens.length}});
    if (path.endsWith('/create_calendar_token')) {
      tokens.push(route.request().postDataJSON().p_token);
      return route.fulfill({status:204});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/saved');
  const create=page.locator('#mkcal'), output=page.locator('#calout');
  await create.click();
  await expect(output).toContainText('/cal/');
  expect(tokens[0]).toMatch(/^[A-Za-z0-9_-]{22}$/);
  await expect(output).toContainText(tokens[0]+'.ics');
  page.once('dialog', d => d.dismiss());
  await create.click();
  await expect(create).toBeEnabled();
  expect(tokens.length).toBe(1);
  page.once('dialog', d => d.accept());
  await create.click();
  await expect(create).toBeEnabled();
  expect(tokens.length).toBe(2);
  expect(tokens[0]).not.toBe(tokens[1]);
  await expect(output).toContainText(tokens[1]+'.ics');
  failed=true;
  await create.click();
  await expect(output).toContainText('Could not confirm');
  expect(tokens.length).toBe(2);
});
