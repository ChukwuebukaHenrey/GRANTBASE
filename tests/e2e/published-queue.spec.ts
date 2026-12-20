import type { Page } from '@playwright/test';
import {test,expect,isolate,seedSession} from './lib/base.ts';

const id='11111111-2222-4333-8444-555555555555';
const link='/admin?cycle='+id;
const catalogue='/admin?queue=catalogue';
const draftId='11111111-2222-4333-8444-555555555556';
const reviewId='11111111-2222-4333-8444-555555555557';
const closingDate='2037-01-22';
const source='https://example.org/registration';
async function load(page:Page, path:string, mode:'dated'|'registration'|'editor'|'closed'|'catalogue'|'unexpected'='dated', viaLogin=false) {
  await isolate(page,true);
  if (!viaLogin) await seedSession(page);
  const checked=mode==='registration';
  const cycle={
    id,programme_id:'p1',label:'2037',status:mode==='closed'?'closed':'published',
    deadline_on:checked?null:closingDate,deadline_at:null,open_when_checked:checked,rolling:false,
    official_url:source, funding_level:'partial', fee_required:false,
    programme:{name:'Annual grant',slug:'annual-grant',type:'grant',disciplines:['general'],
      official_home_url:source,summary:'Small grants for student projects in participating universities.'},
  };
  const pending=[
    {...cycle,id:draftId,status:'draft',label:'Draft intake',deadline_on:'2037-01-28'},
    {...cycle,id:reviewId,status:'in_review',label:'Review intake',deadline_on:'2037-01-20'},
  ];
  const evidence=[{field:checked?'open_status':'deadline',url:source,
    quote:checked?'Registration is open.':'Apply by January 22, 2037.'}];
  const writes: {name:string;body:Record<string, unknown>}[]=[];
  const pages:URLSearchParams[]=[];
  const opened:string[]=[];
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, async route=>{
    const req=route.request();
    const url=new URL(req.url());
    const name=url.pathname.split('/').pop()!;
    if (name==='cycle' && req.method()==='HEAD')
      return route.fulfill({status:200,headers:{'content-range':'*/0','access-control-expose-headers':'content-range'}});
    if (name==='cycle' && req.method()==='GET') {
      pages.push(url.searchParams);
      if (url.searchParams.get('status')==='in.(draft,in_review)') {
        const data=mode==='unexpected' ? [...pending,cycle] : pending;
        return route.fulfill({json:data,headers:{'access-control-expose-headers':'content-range',
          'content-range':'0-'+(data.length-1)+'/'+data.length}});
      }
      if(url.searchParams.get('status')!=='eq.published') return route.fulfill({json:[]});
      const next=url.searchParams.get('offset')==='25';
      return route.fulfill({
        json:next?[cycle]:Array.from({length:25},(_,n)=>({...cycle,id:n===0?id:id.slice(0,-2)+String(n).padStart(2,'0')})),
        headers:{'access-control-expose-headers':'content-range','content-range':next?'25-25/26':'0-24/26'},
      });
    }
    const requested=name==='load_editor_draft' ? req.postDataJSON().p_cycle_id : undefined;
    if (name==='load_editor_draft') opened.push(requested);
    if(req.method()!=='GET' && !['load_editor_draft','editor_eligibility_coverage'].includes(name))
      writes.push({name,body:req.postDataJSON()});
    const tables:Record<string,unknown>={
      staff:[{role:['editor','catalogue','unexpected'].includes(mode)?'editor':'admin'}],opp_type:[{code:'grant',label:'Grant'}],
      discipline:[{code:'general',label:'General'}],
      load_editor_draft:{cycle:pending.find(row=>row.id===requested)??cycle,revision:'before',evidence},
      save_editor_draft:{cycle_id:id,programme_id:'p1',revision:'saved'},
      publish_editor_draft:{version_id:18,revision:'published'},
    };
    return route.fulfill({json:tables[name]??[]});
  });
  if (viaLogin) {
    await page.goto(path+'&noise=ignored');
    const signIn=page.locator('#gate a');
    await expect(signIn).toHaveAttribute('href','/account?next='+encodeURIComponent(path));
    await signIn.click();
    await page.route(/fixture-test\.supabase\.co\/auth\/v1\/verify/,r=>r.fulfill({json:{
      access_token:'a.b.c',refresh_token:'r',token_type:'bearer',expires_in:3600,
      user:{id:'u1',email:'tester@example.org',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'},
    }}));
    await page.fill('#magic input[name=email]','tester@example.org');
    await page.check('#magic input[name=adult]');
    await page.click('#send-code');
    await page.fill('#verify-code input[name=code]','012345');
    await page.click('#confirm-code');
  } else await page.goto(path);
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
  await expect(page).toHaveURL('/admin?queue=published');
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

async function expectQueue(page:Page, queue:string) {
  await expect(page.locator('#queue-picker')).toHaveValue(queue);
  await expect(page.locator('[data-q="'+queue+'"]')).toHaveAttribute('aria-current','page');
  if (queue==='published') await expect(page.locator('#queue [data-open]').first()).toHaveAttribute('href',link);
  else await expect(page.locator('#queue')).toContainText('Nothing here');
  await expect(page.locator('#editor')).toBeHidden();
}

for (const [queue,next] of [['draft','in_review'],['in_review','published'],['published','draft']]) {
  test(queue+' queue survives staff sign-in and the next queue survives refresh',async({page})=>{
    const path='/admin?queue='+queue;
    const {pages,writes,opened}=await load(page,path,'dated',true);
    await expect(page).toHaveURL(path);
    await expectQueue(page,queue);
    const picker=page.locator('#queue-picker');
    const shortcuts=page.locator('#queue-shortcuts');
    if (await picker.isVisible()) {
      await expect(shortcuts.locator('a[href="'+catalogue+'"]')).toBeVisible();
      await expect(shortcuts.locator('a[href="'+path+'"]')).toBeHidden();
      await shortcuts.locator('a[href="/admin?queue='+next+'"]').click();
    } else {
      await expect(shortcuts).toBeHidden();
      await page.locator('[data-q="'+next+'"]').click();
    }
    await expect(page).toHaveURL('/admin?queue='+next);
    await expectQueue(page,next);
    await page.reload();
    await expectQueue(page,next);
    expect(pages.map(params=>params.get('status'))).toEqual(['eq.'+queue,'eq.'+next,'eq.'+next]);
    expect(opened).toEqual([]);
    expect(writes).toEqual([]);
  });
}

test('malformed links and a restricted queue never open records or read the published queue',async({page})=>{
  const invalid=['published','draft&queue=published','draft&cycle=invalid','reports','catalogue&cycle='+id];
  const {pages,writes,opened}=await load(page,'/admin?queue='+invalid[0],'editor');
  for (const query of invalid) {
    if (query!==invalid[0]) await page.goto('/admin?queue='+query);
    await expect(page).toHaveURL('/admin');
    await expectQueue(page,'in_review');
  }
  expect(pages.map(params=>params.get('status'))).toEqual(invalid.map(()=>'eq.in_review'));
  expect(opened).toEqual([]);
  expect(writes).toEqual([]);
});

test('Catalogue review combines private queues and returns to both after opening each listing',async({page})=>{
  const {pages,writes,opened}=await load(page,catalogue,'catalogue',true);
  const queue=page.locator('#queue');
  await expect(page).toHaveURL(catalogue);
  await expect(page.locator('#queue-title')).toHaveText('Catalogue review');
  await expect(page.locator('#queue-picker')).toHaveValue('catalogue');
  await expect(queue).toContainText('2 of 2 listings');
  await expect(queue.locator('[data-open]')).toHaveText(['Annual grant (Review intake)','Annual grant (Draft intake)']);
  await expect(page.locator('#queue-shortcuts a[href="/admin?queue=published"]')).toHaveCount(0);
  expect(opened).toEqual([]);
  for (const [cycleId,status] of [[reviewId,'in_review'],[draftId,'draft']]) {
    const target='/admin?cycle='+cycleId+'&queue='+status;
    const entry=queue.locator('[data-open="'+cycleId+'"]');
    await expect(entry).toHaveAttribute('href',target);
    await entry.click();
    await expect(page).toHaveURL(target);
    await expect(page.locator('#editor')).toBeVisible();
    await expect(page.locator('#queue-shortcuts')).toBeHidden();
    await expect(page.locator('.checklist :checked')).toHaveCount(0);
    await page.locator('#close-editor').click();
    await expect(page).toHaveURL(catalogue);
    await expect(queue).toContainText('2 of 2 listings');
  }
  expect(pages.map(params=>params.get('status'))).toEqual(Array(3).fill('in.(draft,in_review)'));
  expect(opened).toEqual([reviewId,draftId]);
  expect(writes).toEqual([]);
});

test('Catalogue review rejects an unexpected published row without exposing the batch',async({page})=>{
  const {pages,writes,opened}=await load(page,catalogue,'unexpected');
  await expect(page.locator('#queue').getByRole('alert')).toContainText('Could not load this queue');
  await expect(page.locator('#queue [data-open]')).toHaveCount(0);
  expect(pages.map(params=>params.get('status'))).toEqual(['in.(draft,in_review)']);
  expect(opened).toEqual([]);
  expect(writes).toEqual([]);
});
