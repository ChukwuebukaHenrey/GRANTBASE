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
  await expect(page.locator('#cal-feedback')).toContainText('Could not confirm');
  await expect(output).toContainText(tokens[1]+'.ics');
  expect(tokens.length).toBe(2);
});

test('a private calendar link can be copied or selected manually and is cleared on sign-out', async ({page}) => {
  await isolate(page,true);
  await seedSession(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{
      writeText: async (value:string) => { (window as any).__copy = value; },
    }});
  });
  const d = doc('fixture-open-scholarship');
  let token='';
  await page.route(/fixture-test\.supabase\.co\/rest\/v1\//, route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/save')) return route.fulfill({json:[{cycle_id:d.cycle_id,application_stage:'considering'}]});
    if (path.endsWith('/v_public_cycle')) return route.fulfill({json:[{doc:d}]});
    if (path.endsWith('/my_settings')) return route.fulfill({json:{calendar:false}});
    if (path.endsWith('/create_calendar_token')) {
      token=route.request().postDataJSON().p_token;
      return route.fulfill({status:204});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/saved');
  if(page.viewportSize()!.width<900){
    await page.getByRole('link',{name:'Sync calendar'}).click();
    await expect(page.locator('#mkcal')).toBeInViewport();
  }
  const btn=page.getByRole('button',{name:'Copy private link'});
  await expect(btn).toBeHidden();
  await page.locator('#mkcal').click();
  await btn.click();
  const url=new URL(page.url()).origin+'/cal/'+token+'.ics';
  expect(await page.evaluate(()=>(window as any).__copy)).toBe(url);
  await expect(page.locator('#cal-feedback')).toHaveText('Private link copied.');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined}));
  await btn.click();
  await expect(page.locator('#cal-feedback')).toContainText('manually');
  expect(await page.evaluate(()=>window.getSelection()?.toString())).toBe(url);
  const storage=await page.evaluate(()=>JSON.stringify([sessionStorage,localStorage,history.state]));
  expect(storage).not.toContain(token);
  await page.evaluate(()=>{
    const channel=new BroadcastChannel('sb-fixture-test-auth-token');
    channel.postMessage({event:'SIGNED_OUT',session:null});
    channel.close();
  });
  await expect(page.locator('#calout')).toHaveText('');
  await expect(btn).toBeHidden();
  await expect(page.locator('#list li')).toHaveCount(0);
  await expect(page.locator('#state')).toContainText('Sign in');
});
