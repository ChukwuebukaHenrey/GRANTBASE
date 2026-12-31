import {test,expect,isolate,seedSession} from './lib/base.ts';

const id='11111111-2222-4333-8444-555555555555';
const cycleUrl = '/admin?cycle=' + id;
for (const queue of ['draft','in_review','quarantined']) {
  test(queue + ' link opens the exact listing for staff without changing its review state', async ({page}) => {
    const link = cycleUrl + '&queue=' + queue;
    await page.goto(link + '&noise=1');
    await expect(page.locator('#gate a')).toHaveAttribute('href','/account?next=' + encodeURIComponent(link));
    await isolate(page,true);
    if (queue!=='quarantined') await seedSession(page);
    const cycle = { id,programme_id:'p',status:queue,label:'2027',deadline_on:'2027-01-10',
      programme:{name:'Community scholarship',slug:'community',disciplines:['general'],type:'scholarship',
        summary:'A programme for undergraduate students across Nigeria.',official_home_url:'https://example.org/'},
      official_url:'https://example.org/2027' };
    const writes:string[]=[];
    const opened:string[]=[];
    await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, async r=>{
      const req=r.request();
      const url=new URL(req.url());
      const table=url.pathname.split('/').pop()!;
      // Only the read-only staff incident count may use HEAD on this view.
      if (table==='cycle' && req.method()==='HEAD') {
        expect(url.searchParams.get('select')).toBe('id');
        expect(url.searchParams.get('status')).toBe('eq.quarantined');
        expect(req.headers()['prefer']).toContain('count=exact');
        expect(req.postData()).toBeNull();
        return r.fulfill({status:200,headers:{'content-range':'*/0','access-control-expose-headers':'content-range'}});
      }
      if (table==='load_editor_draft') opened.push(req.postDataJSON().p_cycle_id);
      else if (table!=='editor_eligibility_coverage' && req.method()!=='GET') writes.push(table);
      const rows:Record<string,unknown>={
        staff:[{role:'editor'}],cycle:url.searchParams.get('status')==='eq.'+queue?[cycle]:[],
        opp_type:[{code:'scholarship',label:'Scholarship'}],discipline:[{code:'general',label:'General'}],
        load_editor_draft:{cycle,revision:'v1',evidence:[]},
      };
      return r.fulfill({json:rows[table]??[]});
    });
    if (queue==='quarantined') {
      const email='tester@example.org';
      await page.route(/fixture-test\.supabase\.co\/auth\/v1\/verify/,route=>route.fulfill({json:{
        access_token:'a.b.c',refresh_token:'r',token_type:'bearer',expires_in:3600,
        user:{id:'u1',email,aud:'authenticated',app_metadata:{provider:'email'},user_metadata:{}},
      }}));
      await page.locator('#gate a').click();
      await page.check('#magic input[name=adult]');
      await page.fill('input[name=email]',email);
      await page.click('#send-code');
      await page.fill('input[name=code]','123456');
      await page.click('#confirm-code');
      await expect(page).toHaveURL(link);
    } else await page.goto(link);
    await expect(page.locator('#ed-title')).toContainText('Community scholarship');
    await expect(page.locator('#queue [data-open]')).toHaveAttribute('href',link);
    await expect(page.locator('.checklist :checked')).toHaveCount(0);
    await expect(page.locator('#publish')).toBeDisabled();
    expect(opened).toEqual([id]);
    await page.locator('#close-editor').click();
    await expect(page).toHaveURL('/admin?queue='+queue);
    await page.reload();
    await expect(page.locator('#queue [data-open]')).toHaveAttribute('href',link);
    await expect(page.locator('#editor')).toBeHidden();
    expect(opened).toEqual([id]);
    cycle.status='published';
    await page.goto(link);
    await expect(page.locator('#review-load')).toContainText('listing has moved');
    await expect(page.locator('#editor')).toBeHidden();
    expect(writes).toEqual([]);
  });
}

test('a quarantined feedback link never loads listing data for a non-staff account',async({page})=>{
  await isolate(page,true);
  await seedSession(page);
  const tables:string[]=[];
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//,async route=>{
    tables.push(new URL(route.request().url()).pathname.split('/').pop()!);
    return route.fulfill({json:[]});
  });
  await page.goto(cycleUrl+'&queue=quarantined');
  await expect(page.locator('#gate-status')).toContainText('does not have staff access');
  await expect(page.locator('#editor')).toBeHidden();
  expect(tables).toEqual(['staff']);
});

test('unsupported and ambiguous queue links cannot become sign-in return paths',async({page})=>{
  for(const path of [cycleUrl+'&queue=catalogue', cycleUrl+'&queue=reports', cycleUrl+'&queue=draft&queue=in_review', cycleUrl+'&cycle='+id,
      '/admin?queue=reports', '/admin?queue=draft&queue=published', '/admin?queue=draft&cycle=']) {
    await page.goto(path);
    await expect(page.locator('#gate a')).toHaveAttribute('href','/account?next=%2Fadmin');
  }
});
