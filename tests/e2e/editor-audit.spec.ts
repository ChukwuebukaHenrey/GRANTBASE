import { type Page, type Route } from '@playwright/test';
import { test, expect, isolate, seedSession } from './lib/base.ts';

const id = '20000000-0000-4000-9000-000000000004';
const cycle = {
  id, programme_id: 'p1', status: 'in_review', label: '2027', official_url: 'https://example.org/apply', deadline_at: '2027-01-17T14:30:54.523156Z', risk_score: 76,
  programme: { name: 'Training award', slug: 'training-award', type: 'scholarship', official_home_url: 'https://example.org/',
    summary: 'Free tuition for eligible applicants enrolled at a participating university.', disciplines: ['general', 'arts'] },
};
const evidence = [{ field: 'deadline', quote: 'Apply by 17 January 2027.', url: cycle.official_url }];

async function staff(page: Page, onRequest: (route: Route, name: string) => Promise<void> | undefined, role = 'admin') {
  await isolate(page, true);
  await seedSession(page);
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, async route => {
    const key = new URL(route.request().url()).pathname.split('/').pop()!;
    const handled = onRequest(route, key);
    if (handled) return handled;
    const tables: Record<string, unknown> = {
      staff: [{ role }], opp_type: [{ code: 'scholarship', label: 'Scholarship' }], discipline: [{code:'arts',label:'Arts'}, { code:'general', label:'General' }],
      cycle: [cycle], load_editor_draft: { cycle, evidence, revision: 'old' },
    };
    return route.fulfill({ json: tables[key] ?? [] });
  });
  await page.goto('/admin');
  await expect(page.locator('#app')).toBeVisible();
  await expect(page.locator('#staff-role')).toHaveText(role === 'admin' ? 'Staff · Admin' : 'Staff · Editor');
}

async function queue(page: Page, key: string) {
  if (key !== 'new' && await page.locator('#queue-picker').isVisible()) {
    await page.locator('#queue-picker').selectOption(key);
  } else await page.locator('[data-q=' + key + ']').click();
}

test('staff queue protects unsaved edits, supports both screen sizes and reflects roles', async ({ page }) => {
  await staff(page, () => undefined, 'editor');
  await expect(page.locator('.staff-mode a')).toHaveAttribute('href','/discover');
  await expect(page.locator('#queue-picker option[value=hackathons]')).toHaveCount(0);
  await expect(page.locator('[data-q=source_feeds]')).toBeHidden();
  expect(await page.locator('.queues').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await queue(page, 'new');
  const name = page.locator('#ed input[name=name]');
  await name.fill('Unfinished idea');
  await expect(page.locator('#draft-status')).toBeVisible();
  page.once('dialog', d => d.dismiss());
  await queue(page, 'reports');
  await expect(name).toHaveValue('Unfinished idea');
  await expect(page.locator('#queue-picker')).toHaveValue('new');
  page.once('dialog', d => d.accept());
  await queue(page, 'reports');
  await expect(page.locator('#queue')).toHaveText('No open reports.');
  await expect(page.locator('#editor')).toBeHidden();
});

test('failed report and submission reads expose Retry, never an empty state', async ({ page }) => {
  const failed = new Set<string>();
  await staff(page, (r,key) => {
    if (!['report','submission'].includes(key) || failed.has(key)) return;
    failed.add(key);
    // A PostgREST error returned on a 4xx is final, unlike a 503 which the client retries.
    return r.fulfill({status:403, json:{message:'denied'}});
  });
  for (const [key,empty] of [['reports','No open reports.'],['submissions','No new submissions.']]) {
    await queue(page, key);
    const list = page.locator('#queue');
    await expect(list.getByRole('alert')).toContainText('Could not load');
    await expect(list).not.toContainText(empty);
    await list.getByRole('button', {name:'Try again'}).click();
    await expect(list).toHaveText(empty);
  }
});

test('editor pages through the review queue with stable ordering', async ({ page }) => {
  await staff(page, (r,key) => {
    if (key !== 'cycle') return;
    const params = new URL(r.request().url()).searchParams;
    const next = params.get('id') === 'gt.' + id.slice(0,-2) + '24';
    const rows = Array.from({length:26}, (_,i) => ({...cycle,id:id.slice(0,-2) + String(i).padStart(2,'0')}));
    return r.fulfill({json: next ? rows.slice(25) : rows.slice(0,25),
      headers:{'access-control-expose-headers':'content-range','content-range':next ? '0-0/1' : '0-24/26'}});
  });
  const nav = page.getByRole('navigation',{name:'Queue pages'});
  await expect(nav).toContainText('1–25 of 26');
  await nav.getByRole('button',{name:'Next'}).click();
  await expect(nav).toContainText('26–26 of 26');
  await expect(page.locator('#queue .card')).toHaveCount(1);
  await nav.getByRole('button',{name:'Previous'}).click();
  await expect(nav).toContainText('1–25 of 26');
});

test('editor rejects a stale revision without losing evidence and checks before publishing', async ({ page }) => {
  const saves: Record<string,unknown>[] = [];
  let published: unknown;
  let withdrawn: unknown;
  await staff(page, (r,key) => {
    if (key === 'load_editor_draft' && saves.length) {
      return r.fulfill({json:{cycle,evidence,revision:'latest'}});
    }
    if (key === 'save_editor_draft') {
      saves.push(r.request().postDataJSON());
      if (saves.length === 1) return r.fulfill({status:409, json:{message:'GB080 conflict'}});
      return r.fulfill({json:{cycle_id:id, programme_id:'p1', revision:'saved'}});
    }
    if (key === 'withdraw_editor_draft') {
      withdrawn = r.request().postDataJSON();
      return r.fulfill({status:409,json:{message:'GB080 conflict'}});
    }
    if (key === 'publish_editor_draft') {
      published = r.request().postDataJSON();
      return r.fulfill({json:{version_id:9, revision:'published'}});
    }
  });
  await page.locator('#queue [data-open]').first().click();
  await page.locator('#ed input[name=name]').fill('Edited opportunity');
  await page.getByRole('button',{name:'Save draft'}).click();
  await expect(page.locator('#ed-msg')).toContainText('changed elsewhere');
  await expect(page.locator('[name=ev_quote]')).toHaveValue(evidence[0].quote);
  await expect(page.locator('#draft-status')).toBeVisible();
  expect(saves[0]).toMatchObject({p_cycle_id:id,p_revision:'old', p_evidence:evidence,
    p_cycle:{deadline_at:cycle.deadline_at,risk_score:cycle.risk_score}, p_programme:{disciplines:cycle.programme.disciplines}});
  page.once('dialog', d => d.accept());
  await page.locator('#close-editor').click();
  await page.locator('#queue [data-open]').first().click();
  await expect(page.locator('#ed input[name=name]')).toHaveValue(cycle.programme.name);
  await expect(page.locator('#publish')).toBeDisabled();
  for (const checkbox of await page.locator('.checklist input').all()) await checkbox.check();
  await expect(page.locator('#publish')).toBeEnabled();
  await page.locator('#publish').click();
  await expect(page.locator('#ed-msg')).toContainText('Version 9 approved');
  expect(saves[1]).toMatchObject({p_cycle_id:id,p_revision:'latest',p_evidence:evidence});
  expect(published).toEqual({p_cycle_id:id, p_revision:'saved',p_confirm_open:false});
  page.once('dialog', d => d.accept('Incorrect eligibility'));
  await page.locator('#withdraw').click();
  await expect(page.locator('#ed-msg')).toContainText('changed elsewhere');
  expect(withdrawn).toEqual({p_cycle_id:id,p_revision:'published',p_reason:'Incorrect eligibility'});
  await expect(page.locator('#publish')).toBeDisabled();
});

async function openSavedDraft(page: Page, onRequest: (route: Route, name: string) => Promise<void> | undefined, role = 'admin') {
  const writes: { name: string; body: unknown }[] = [];
  const draft = { ...cycle, status: 'draft', risk_score: 0 };
  await staff(page, (route, name) => {
    if (name === 'cycle' && new URL(route.request().url()).searchParams.get('status') === 'eq.draft') {
      return route.fulfill({ json: [draft] });
    }
    if (['publish_reviewed_listing', 'publish_editor_draft', 'save_editor_draft'].includes(name)) {
      writes.push({ name, body: route.request().postDataJSON() });
    }
    return onRequest(route, name) ?? (name === 'load_editor_draft'
      ? route.fulfill({ json: { cycle: draft, evidence, revision: 'saved-review' } })
      : undefined);
  }, role);
  await queue(page, 'draft');
  await page.locator('#queue [data-open]').first().click();
  const checklist = page.getByRole('region', { name: 'Publishing checklist' });
  await expect(checklist).toBeVisible();
  return { writes, checklist, publishNow: checklist.getByRole('button', { name: 'Publish now', exact: true }) };
}

test('an admin can publish a saved draft with one request and an unticked checklist', async ({ page }) => {
  let published = false;
  let finishPublish = () => {};
  const pending = new Promise<void>(resolve => { finishPublish = resolve; });
  const { writes, checklist, publishNow } = await openSavedDraft(page, (route, name) => {
    if (name === 'load_editor_draft' && published) return route.fulfill({ json: {
      cycle: { ...cycle, status: 'published' }, evidence, revision: 'published-review',
    } });
    if (name !== 'publish_reviewed_listing') return;
    return pending.then(() => {
      published = true;
      return route.fulfill({ json: {
        status: 'published', title: cycle.programme.name, slug: cycle.programme.slug, cycle_id: id, version_id: 29,
      } });
    });
  });
  await expect(checklist.locator('input:checked')).toHaveCount(0);
  await expect(page.locator('#publish')).toBeDisabled();
  await expect(publishNow).toBeEnabled();
  try {
    await publishNow.dblclick();
    await expect(page.locator('#ed')).toHaveAttribute('aria-busy', 'true');
    await expect(page.locator('#publish-now')).toBeDisabled();
  } finally {
    finishPublish();
  }
  await expect(page.locator('#ed-msg')).toContainText(/Version 29.*rebuild/i);
  await expect(page.locator('#ed-title')).toContainText('published');
  await expect(page.locator('#publish-now')).toBeHidden();
  expect(writes).toEqual([{ name: 'publish_reviewed_listing', body: { p_cycle_id: id, p_revision: 'saved-review' } }]);
});

test('a refused quick publication leaves the saved draft available for review', async ({ page }) => {
  const reason = 'Resolve open feedback before publishing.';
  let blocked = true;
  const { writes, publishNow } = await openSavedDraft(page, (route, name) => {
    if (name !== 'publish_reviewed_listing') return;
    return blocked ? route.fulfill({ json: { status: 'blocked', reason } })
      : route.fulfill({ status: 403, json: { message: 'denied' } });
  });
  await publishNow.click();
  await expect(page.locator('#ed-msg')).toHaveText(reason);
  blocked = false;
  await publishNow.click();
  await expect(page.locator('#ed-msg')).toContainText('Could not confirm publication');
  await expect(page.locator('#ed input[name=name]')).toHaveValue(cycle.programme.name);
  await expect(publishNow).toBeEnabled();
  await expect(page.locator('#publish')).toHaveText('Publish');
  expect(writes.map(write => write.name)).toEqual(['publish_reviewed_listing', 'publish_reviewed_listing']);
});

test('unsaved changes disable Publish now', async ({ page }) => {
  const { writes, publishNow } = await openSavedDraft(page, () => undefined);
  await expect(publishNow).toBeEnabled();
  await page.locator('#ed input[name=name]').fill('Unsaved opportunity');
  await expect(page.locator('#draft-status')).toBeVisible();
  await expect(publishNow).toBeDisabled();
  expect(writes).toEqual([]);
});

test('editors can open a saved draft without the admin Publish now action', async ({ page }) => {
  const { writes, publishNow } = await openSavedDraft(page, () => undefined, 'editor');
  await expect(page.locator('#ed input[name=name]')).toHaveValue(cycle.programme.name);
  await expect(publishNow).toBeHidden();
  expect(writes).toEqual([]);
});

test('a draft never drops an unavailable organisation', async ({ page }) => {
  await staff(page, (r,key) => {
    if (key === 'load_editor_draft') return r.fulfill({json:{
      cycle:{...cycle,programme:{...cycle.programme,org_id:'missing'}},evidence,revision:'current',
    }});
  });
  await page.locator('#queue [data-open]').first().click();
  await expect(page.locator('#review-load')).toContainText('unavailable editor settings');
  await expect(page.locator('#editor')).toBeHidden();
});

test('an account switch removes an open draft and allows leaving the old session', async ({ page }) => {
  await staff(page, () => undefined);
  await queue(page, 'new');
  await page.locator('#ed input[name=name]').fill('Private draft');
  await page.evaluate(() => {
    const channel = new BroadcastChannel('sb-fixture-test-auth-token');
    channel.postMessage({event:'SIGNED_IN',session:{user:{id:'u2'}}});
    channel.close();
  });
  await expect(page.locator('#session-ended')).toContainText('switched accounts');
  await expect(page.locator('#app')).toHaveCount(0);
  await page.getByRole('link', { name: 'Grantbase home' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('editor fields wrap, support keyboard selection, limit to five and reset on a new listing', async ({page}) => {
  const labels = ['Arts', 'Open to all disciplines', 'Medicine and health', 'Law and legal studies',
    'Business, finance and entrepreneurship', 'Humanities and languages', 'Natural sciences'];
  await staff(page, (r,key) => key === 'discipline' ? r.fulfill({json:labels.map((label,i) => ({
    label,code:['arts','general','medicine_health','law','business','humanities','sciences'][i],
  }))}) : undefined);
  await page.locator('#queue [data-open]').first().click();
  const trigger = page.locator('#disc summary');
  const inputs = page.locator('#disc-options input');
  await expect(trigger).toContainText('Arts · Open to all disciplines');
  await trigger.press('Enter');
  await expect(inputs.nth(1)).toBeChecked();
  await inputs.nth(2).press('Space');
  await page.getByText(labels[3],{exact:true}).click();
  await inputs.nth(4).check();
  await expect(page.locator('#disc-count')).toHaveText('5 of 5 selected');
  await expect(inputs.nth(5)).toBeDisabled();
  await expect(inputs.nth(3)).toBeEnabled();
  await inputs.nth(3).uncheck();
  await expect(inputs.nth(5)).toBeEnabled();
  await inputs.nth(5).check();
  await expect(page.locator('#draft-status')).toBeVisible();
  expect(await page.locator('#disc').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await inputs.nth(5).press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText(labels[5]);
  page.once('dialog', d => d.accept());
  await page.locator('#close-editor').click();
  await queue(page, 'new');
  await expect(trigger).toHaveText('Choose one to five fields');
  await expect(page.locator('#disc-options input:checked')).toHaveCount(0);
  await expect(inputs.nth(5)).toBeEnabled();
});

test('empty fields prompt the editor and focus the first choice', async ({page}) => {
  await staff(page, () => undefined);
  await page.locator('#queue [data-open]').first().click();
  await page.locator('#disc summary').click();
  for (const input of await page.locator('#disc-options input').all()) await input.uncheck();
  await page.locator('#disc summary').click();
  await page.getByRole('button',{name:'Save draft'}).click();
  await expect(page.locator('#ed-msg')).toContainText('Select one to five');
  await expect(page.locator('#disc-options input').first()).toBeFocused();
});
