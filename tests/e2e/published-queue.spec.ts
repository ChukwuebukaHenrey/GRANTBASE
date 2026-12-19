import type { Page } from '@playwright/test';
import {test,expect,isolate,seedSession} from './lib/base.ts';

const id='11111111-2222-4333-8444-555555555555';
const link='/admin?cycle='+id;
const closingDate='2037-01-22';
const source='https://example.org/registration';
async function load(page:Page, path:string, mode:'dated'|'registration'|'editor'|'closed'='dated') {
  await isolate(page,true);
  await seedSession(page);
  const checked=mode==='registration';
  const cycle={
    id,programme_id:'p1',label:'2037',status:mode==='closed'?'closed':'published',
    deadline_on:checked?null:closingDate,deadline_at:null,open_when_checked:checked,rolling:false,
    official_url:source, funding_level:'partial', fee_required:false,
    programme:{name:'Annual grant',slug:'annual-grant',type:'grant',disciplines:['general'],
      official_home_url:source,summary:'Small grants for student projects in participating universities.'},
  };
  const evidence=[{field:checked?'open_status':'deadline',url:source,
    quote:checked?'Registration is open.':'Apply by January 22, 2037.'}];
  const writes: {name:string;body:Record<string, unknown>}[]=[];
  const pages:URLSearchParams[]=[];
  const opened:string[]=[];
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, async route=>{
    const req=route.request();
    const url=new URL(req.url());
    const name=url.pathname.split('/').pop()!;
    if (name==='cycle') {
      pages.push(url.searchParams);
      if(url.searchParams.get('status')!=='eq.published') return route.fulfill({json:[]});
      const next=url.searchParams.get('offset')==='25';
      return route.fulfill({
        json:next?[cycle]:Array.from({length:25},(_,n)=>({...cycle,id:n===0?id:id.slice(0,-2)+String(n).padStart(2,'0')})),
        headers:{'access-control-expose-headers':'content-range','content-range':next?'25-25/26':'0-24/26'},
      });
    }
    if (name==='load_editor_draft') opened.push(req.postDataJSON().p_cycle_id);
    if(req.method()!=='GET' && !['load_editor_draft','editor_eligibility_coverage'].includes(name))
      writes.push({name,body:req.postDataJSON()});
    const tables:Record<string,unknown>={
      staff:[{role:mode==='editor'?'editor':'admin'}],opp_type:[{code:'grant',label:'Grant'}],
      discipline:[{code:'general',label:'General'}],
      load_editor_draft:{cycle,revision:'before',evidence},
      save_editor_draft:{cycle_id:id,programme_id:'p1',revision:'saved'},
      publish_editor_draft:{version_id:18,revision:'published'},
    };
    return route.fulfill({json:tables[name]??[]});
  });
  await page.goto(path);
  await expect(page.locator('#app')).toBeVisible();
  return {writes,pages,opened};
}

test('Published supports paging, direct links and private draft saves without inventing a time',async({page})=>{
  const {pages,writes}=await load(page,'/admin');
  if(await page.locator('#queue-picker').isVisible()) await page.locator('#queue-picker').selectOption('published');
  else await page.locator('[data-q=published]').click();
  const nav=page.getByRole('navigation',{name:'Queue pages'});
  await expect(nav).toContainText('1–25 of 26');
  await nav.getByRole('button',{name:'Next'}).click();
  await expect(nav).toContainText('26–26 of 26');
  expect(pages.at(-1)?.get('order')).toContain('id.asc');
  const entry=page.locator('#queue [data-open]').first();
  await expect(entry).toHaveAttribute('href',link);
  await entry.click();
  await expect(page).toHaveURL(link);
  await expect(page.locator('[name=deadline_on]')).toHaveValue(closingDate);
  await expect(page.locator('[name=deadline_local]')).toHaveValue('');
  expect(writes).toEqual([]);
  await page.locator('[name=benefit]').fill('Project funding');
  await page.getByRole('button',{name:'Save draft'}).click();
  await expect(page.locator('#ed-msg')).toContainText('existing version stays public');
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({name:'save_editor_draft',body:{p_cycle_id:id,p_revision:'before',
    p_cycle:{deadline_on:closingDate,deadline_at:null,rolling:false,open_when_checked:false}}});
  await page.locator('#close-editor').click();
  await expect(page).toHaveURL('/admin');
  await expect(nav).toContainText('26–26 of 26');
});

test('direct link opens read-only and changes an open registration to date only after review',async({page})=>{
  const {writes,opened}=await load(page,link,'registration');
  const open=page.locator('[name=open_when_checked]');
  await expect(open).toBeChecked();
  expect(opened).toEqual([id]);
  expect(writes).toEqual([]);
  await open.uncheck();
  await page.locator('[name=deadline_on]').fill(closingDate);
  const publish=page.getByRole('button',{name:'Publish changes'});
  const review=async()=>{for(const box of await page.locator('.checklist input').all()) await box.check();};
  await review();
  await publish.click();
  await expect(page.locator('#ed-msg')).toContainText('deadline quote');
  expect(writes).toEqual([]);
  await page.locator('[name=ev_field]').selectOption('deadline');
  await page.locator('[name=ev_quote]').fill('Apply by January 22, 2037.');
  await expect(publish).toBeDisabled();
  await review();
  page.once('dialog',d=>d.dismiss());
  await publish.click();
  expect(writes).toEqual([]);
  page.once('dialog',d=>d.accept());
  await publish.click();
  await expect(page.locator('#ed-msg')).toContainText('Version 18 approved');
  expect(writes).toHaveLength(2);
  expect(writes[0]).toMatchObject({name:'save_editor_draft',body:{p_cycle_id:id,p_revision:'before',
    p_cycle:{deadline_on:closingDate,deadline_at:null,rolling:false,open_when_checked:false},
    p_evidence:[{field:'deadline',url:source,quote:'Apply by January 22, 2037.'}]}});
  expect(writes[1]).toEqual({name:'publish_editor_draft',body:{p_cycle_id:id,p_revision:'saved',p_confirm_open:false}});
});

test('editor role cannot enter the administrator queue through a link',async({page})=>{
  const {opened,writes}=await load(page,link,'editor');
  await expect(page.locator('#queue')).toContainText('Nothing here');
  await expect(page.locator('[data-q=published]')).toBeHidden();
  await expect(page.locator('#queue-picker option[value=published]')).toHaveCount(0);
  expect(opened).toEqual([]);
  expect(writes).toEqual([]);
});

test('a stale direct link never opens a closed listing for republishing',async({page})=>{
  const {writes}=await load(page,link,'closed');
  await expect(page.locator('#review-load')).toContainText('no longer published');
  await expect(page.locator('#editor')).toBeHidden();
  expect(writes).toEqual([]);
});

test('staff sign-in keeps a valid review link and drops unrelated query parameters', async ({page}) => {
  for (const [path, destination] of [[link+'&q=ignored', link], ['/admin?cycle=unrecognised', '/admin']]) {
    await page.goto(path);
    const gate = page.locator('#gate');
    await expect(page.locator('h1:visible')).toHaveCount(1);
    await expect(gate.getByRole('heading', {name:'Editor console'})).toBeVisible();
    const next = gate.getByRole('link', {name:'Sign in'});
    await next.click();
    await expect(page).toHaveURL('/account?next='+encodeURIComponent(destination));
    await expect(page.locator('#signin')).toBeVisible();
  }
});
