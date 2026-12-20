import type { Page } from '@playwright/test';
import { test, expect, isolate, seedSession } from './lib/base.ts';

async function openDraft(page: Page, mode: 'admin'|'editor'|'conflict'|'mismatch') {
  await isolate(page, true);
  await seedSession(page);
  const writes: {query: URLSearchParams; body: Record<string, unknown>}[] = [];
  const org = { id:'org1', name:'Example Trust', official_domain:'example.org', verified_at:null };
  const cycle = {
    id:'c1', programme_id:'p1', status:'draft', label:'Current',
    official_url: mode === 'mismatch' ? 'https://other.example/apply' : 'https://example.org/apply', rolling:true,
    programme: { name:'Travel award', slug:'travel-award', type:'grant', org_id:org.id,
      official_home_url:'https://example.org/', disciplines:['general'],
      summary:'Grant covering travel costs to an undergraduate research meeting.' },
  };
  let reads = 0;
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const key = url.pathname.split('/').pop()!;
    if (key === 'organisation' && request.method() === 'PATCH') {
      writes.push({query:url.searchParams, body:request.postDataJSON()});
      if (mode === 'conflict') return route.fulfill({status:406,json:{message:'No rows matched'}});
      return route.fulfill({json:{...org,verified_at:new Date().toISOString(),verified_by:'u1'}});
    }
    if (key === 'load_editor_draft') reads++;
    const tables: Record<string, unknown> = {
      staff:[{role:mode === 'editor' ? 'editor' : 'admin'}], organisation:[org],
      opp_type:[{code:'grant',label:'Grant'}], discipline:[{code:'general',label:'General'}], cycle:[cycle],
      load_editor_draft:{cycle,revision:'revision-'+reads,
        evidence:[{field:'deadline',quote:'Apply any time.',url:cycle.official_url}]},
    };
    return route.fulfill({json:tables[key] ?? []});
  });
  await page.goto('/admin');
  // The local fixture build normally uses localhost. Exercise its staging-specific requirement.
  await page.locator('#org-review').evaluate(node => { node.dataset.required='true'; });
  await expect(page.locator('#app')).toBeVisible();
  if (await page.locator('#queue-picker').isVisible()) await page.locator('#queue-picker').selectOption('draft');
  else await page.locator('[data-q=draft]').click();
  await page.locator('#queue [data-open]').first().click();
  await expect(page.locator('#org-status')).toContainText('example.org');
  return {writes, reads:()=>reads};
}

test('domain verification checks consent, matches the unchanged domain and reloads the revision', async ({page}) => {
  const {writes, reads} = await openDraft(page,'admin');
  for (const checkbox of await page.locator('.checklist input').all()) await checkbox.check();
  const publish = page.locator('#publish');
  await expect(publish).toBeDisabled();
  const verify = page.getByRole('button',{name:'Verify domain'});
  let prompt = '';
  page.once('dialog',async d=>{ prompt=d.message(); await d.dismiss(); });
  await verify.click();
  expect(prompt).toContain('Example Trust owns example.org');
  expect(writes).toHaveLength(0);
  page.once('dialog',d=>d.accept());
  await verify.click();
  await expect(page.locator('#org-status')).toHaveText('Verified domain · example.org');
  expect(writes).toHaveLength(1);
  expect(Object.fromEntries(writes[0].query)).toMatchObject({id:'eq.org1',name:'eq.Example Trust',
    official_domain:'eq.example.org',verified_at:'is.null'});
  expect(Object.keys(writes[0].body)).toEqual(['verified_at']);
  expect(reads()).toBe(2);
  await expect(verify).toBeHidden();
  await expect(page.locator('#check-total')).toHaveText('0 of 6 reviewed');
  for (const checkbox of await page.locator('.checklist input').all()) await checkbox.check();
  await expect(publish).toBeEnabled();
});

test('a changed organisation cannot be marked verified by a stale response', async ({page}) => {
  const {writes,reads} = await openDraft(page,'conflict');
  page.once('dialog',d=>d.accept());
  await page.locator('#verify-org').click();
  await expect(page.locator('#org-status')).toContainText('Reload the page');
  expect(writes).toHaveLength(1);
  expect(reads()).toBe(1);
  await expect(page.locator('#publish')).toBeDisabled();
});

for (const mode of ['editor','mismatch','admin'] as const) {
  test('domain check unavailable for ' + (mode==='admin' ? 'unsaved edits' : mode), async ({page}) => {
    const {writes} = await openDraft(page,mode);
    if (mode === 'admin') await page.locator('#ed [name=name]').fill('Edited award');
    if (mode === 'editor') await expect(page.locator('#verify-org')).toBeHidden();
    else await expect(page.locator('#verify-org')).toBeDisabled();
    expect(writes).toHaveLength(0);
  });
}
