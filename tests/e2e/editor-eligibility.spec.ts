import type { Page } from '@playwright/test';
import { test, expect, isolate, seedSession } from './lib/base.ts';

const cycle = {
  id:'test-cycle', programme_id:'programme', status:'in_review', label:'2027',
  official_url:'https://example.org/apply', deadline_on:'2027-08-01',
  programme:{name:'Science award', slug:'science-award', type:'scholarship',
    summary:'Support and tuition for eligible students studying natural sciences.',
    disciplines:['general'], official_home_url:'https://example.org/'},
};
const proof = {id:27, field:'eligibility', url:cycle.official_url, quote:'Applicants must be Nigerian citizens.'};
const rule = {kind:'pred', id:'eligibility-27', pred:{field:'citizenship',value:['NG']},
  evidence:{url:proof.url,quote:proof.quote,retrieved_at:'2026-04-04T12:00:00Z'}};

async function mount(page: Page, mode: 'empty'|'review'|'legacy'|'failed'|'changed', recovery?: 'closed'|'quarantined') {
  const listing = recovery ? {...cycle,status:recovery,open_when_checked:recovery==='quarantined',
    deadline_on:recovery==='quarantined'? null : '2024-01-01'} : cycle;
  const calls: {name:string;body:unknown}[] = [];
  let verified = mode === 'changed', proposed = mode !== 'empty', revision = 'initial';
  await isolate(page,true);
  await seedSession(page);
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//,route => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!;
    if (recovery && name==='cycle') {
      const query = new URL(route.request().url()).searchParams;
      const pending = query.get('eligibility_spec.verified')==='eq.false' &&
        query.get('eligibility_spec.evidence_id')==='not.is.null' && query.get('status')?.includes(recovery);
      return route.fulfill({json:pending && !verified ? [listing] : []});
    }
    if (mode === 'failed' && ['eligibility_spec','editor_eligibility_coverage'].includes(name))
      return route.fulfill({status:403,json:{message:'unavailable'}});
    if (['verify_editor_eligibility','propose_editor_eligibility','publish_editor_draft'].includes(name)) {
      const body = route.request().postDataJSON();
      calls.push({name,body});
      if (body.p_field !== 'citizenship') return route.fulfill({status:400,json:{message:'GB085 differs'}});
      proposed = true;
      verified = name.startsWith('verify');
      revision = 'refreshed';
      return route.fulfill({json:{revision,verified,rule,evidence_id:27,version:1}});
    }
    const spec = mode === 'legacy' ? {rule:{kind:'all',children:[rule]},verified:false} : {
      rule,verified,evidence_id:27,encoded_by:mode === 'empty' ? 'u1' : 'u2',version:1,
    };
    const tables: Record<string,unknown> = {
      staff:[{role:'editor'}], opp_type:[{code:'scholarship',label:'Scholarship'}],
      discipline:[{code:'general',label:'General'}], cycle:[cycle],
      load_editor_draft:{cycle:listing,evidence:[
        mode === 'changed' ? {...proof,quote:'Applicants must live in Lagos.'} : proof,
        {id:28,field:'deadline',url:cycle.official_url,quote:'Applications close on 1 August 2027.'},
      ],revision},
      eligibility_spec:proposed ? [spec] : [],
      editor_eligibility_coverage:{published:6,verified:2,pending:proposed && !verified ? 1 : 0},
      save_editor_draft:{revision,cycle_id:cycle.id,programme_id:'programme'},
    };
    return route.fulfill({json:tables[name] ?? []});
  });
  await page.goto('/admin');
  if (recovery) {
    await expect(page.locator('#app')).toBeVisible();
    if (await page.locator('#queue-picker').isVisible()) await page.locator('#queue-picker').selectOption('rules');
    else await page.locator('[data-q=rules]').click();
  }
  await page.locator('#queue [data-open]').first().click();
  await expect(page.locator('#editor')).toBeVisible();
  return calls;
}
async function enter(page: Page, field='citizenship', value='NG') {
  await page.locator('#rule-field').selectOption(field);
  await page.locator('#rule-evidence').selectOption('27');
  await expect(page.locator('#rule-source')).toHaveAttribute('href',proof.url);
  await page.locator('#rule-values input[value="'+value+'"]').check();
  await page.locator('#rule-save').click();
}
test('a proposal needs independent review before publication',async ({page}) => {
  const calls = await mount(page,'empty');
  await expect(page.locator('#eligibility-coverage')).toContainText('2 of 6 published');
  await enter(page);
  await expect(page.locator('#rule-status')).toContainText('Another staff member');
  await expect(page.locator('#rule-save')).toHaveText('Correct proposal');
  expect(calls).toEqual([{name:'propose_editor_eligibility',body:{
    p_field:'citizenship',p_values:['NG'],p_cycle_id:cycle.id,p_revision:'initial',p_evidence_id:27,
  }}]);
  for (const input of await page.locator('.checklist input').all()) await input.check();
  await page.locator('#publish').click();
  await expect(page.locator('#ed-msg')).toContainText('Resolve the eligibility review');
  expect(calls).toHaveLength(1);
});
test('the second editor enters values independently and can retry disagreement',async ({page}) => {
  const calls = await mount(page,'review');
  await expect(page.locator('#rule-save')).toHaveText('Verify independently');
  await expect(page.locator('#rule-field')).toHaveValue('');
  await enter(page,'level','300L');
  await expect(page.locator('#rule-reason')).toContainText('Verification failed');
  await expect(page.locator('#rule-status')).toContainText('Pending verification');
  await enter(page);
  await expect(page.locator('#rule-status')).toContainText('Verified rule');
  expect(calls.map(item=>item.name)).toEqual(['verify_editor_eligibility','verify_editor_eligibility']);
});
test('a complex rule is never flattened into one predicate',async ({page}) => {
  await mount(page,'legacy');
  await expect(page.locator('#rule-status')).toContainText('cannot replace');
  await expect(page.locator('#rule-controls')).toBeHidden();
});
for (const status of ['closed','quarantined'] as const) {
  test('a pending correction remains reviewable while ' + status, async ({page}) => {
    const calls = await mount(page,'review',status);
    await expect(page.locator('#rule-save')).toHaveText('Verify independently');
    await enter(page);
    await expect(page.locator('#rule-status')).toContainText('Verified rule');
    await expect(page.locator('#rule-controls')).toBeHidden();
    await expect(page.locator('#ed-title')).toContainText(status);
    await expect(page.locator('#eligibility-coverage')).toContainText('0 awaiting');
    expect(calls.map(item=>item.name)).toEqual(['verify_editor_eligibility']);
  });
}
test('a failed eligibility lookup is separate from missing rules',async ({page}) => {
  await mount(page,'failed');
  await expect(page.locator('#eligibility-coverage')).toContainText('unavailable');
  await expect(page.locator('#rule-status')).toContainText('Rule unavailable');
  await expect(page.locator('#rule-controls')).toBeHidden();
});

test('a changed quote cannot inherit verification from an older rule',async ({page}) => {
  await mount(page,'changed');
  await expect(page.locator('#rule-status')).toContainText('Evidence changed');
  await expect(page.locator('#rule-save')).toHaveText('Propose rule');
  await expect(page.locator('[data-review=rules]')).not.toContainText('Verified rule');
});
