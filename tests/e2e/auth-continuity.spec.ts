import { test, expect, doc } from './lib/base.ts';
import type { Page } from '@playwright/test';

const d = doc('fixture-open-scholarship');
const path = `/p/${d.programme_slug}/${d.cycle_id}`;
const email = 'tester@example.org';

async function mock(page: Page, options: { google?: boolean; closed?: boolean; failedSave?: boolean; failConsent?: boolean } = {}) {
  const user = { id: 'u1', email, aud: 'authenticated', app_metadata: { provider: options.google ? 'google' : 'email' }, user_metadata: {} };
  const session = { access_token: 'a.b.c', refresh_token:'r', token_type:'bearer', expires_in:3600, user };
  const calls = { saves:0, choices:0 };
  await page.route(/fixture-test\.supabase\.co/, r => {
    const req = r.request();
    const url = new URL(req.url());
    const endpoint = url.pathname.split('/').pop();
    if (endpoint === 'settings') return r.fulfill({ json: { external:{ google:!!options.google } } });
    if (endpoint === 'user') return r.fulfill({ json: user });
    if (endpoint === 'verify' || endpoint === 'token') return r.fulfill({ json:session });
    if (endpoint === 'authorize') {
      const redirect = new URL(url.searchParams.get('redirect_to')!);
      redirect.searchParams.set('code', 'test-pkce');
      return r.fulfill({status:302, headers:{ location:redirect.href }});
    }
    if (endpoint === 'my_settings') return r.fulfill({json:{reminders:false}});
    if (endpoint === 'member') return r.fulfill({json:[]});
    if (endpoint === 'finish_google_signup') return r.fulfill({json:req.postDataJSON().p_confirm_adult?'complete':'cancelled'});
    if (endpoint === 'set_reminder_consent') {
      calls.choices++;
      if (options.failConsent) return r.fulfill({status:400,json:{message:'error'}});
    }
    if (endpoint === 'v_public_cycle') return r.fulfill({json:[{doc:d, status: options.closed ? 'closed' : 'published'}]});
    if (endpoint === 'save' && req.method() === 'POST') {
      calls.saves++;
      expect(req.postDataJSON()).toEqual({member_id:'u1',cycle_id:d.cycle_id});
      expect(req.headers().prefer).toContain('resolution=ignore-duplicates');
      if (options.failedSave && calls.saves === 1) return r.fulfill({status:400,json:{message:'error'}});
    }
    return r.fulfill({json:[]});
  });
  return calls;
}
async function start(page:Page) {
  await page.goto(path);
  await page.locator('[data-save]').click();
  await expect(page.locator('#save-pending')).toBeVisible();
  await page.check('#magic input[name=adult]');
}
async function requestCode(page:Page) {
  await page.fill('input[name=email]', email);
  await page.click('#send-code');
  await expect(page.locator('#verify-code')).toBeVisible();
}
async function verify(page:Page,token='123456') {
  await page.fill('input[name=code]',token);
  await page.click('#confirm-code');
  await page.waitForURL('**'+path);
}
for (const code of ['123456','12345678']) {
  test('guest Save survives ' + code.length + '-digit verification exactly once',async ({page})=>{
    const calls=await mock(page);
    await start(page); await requestCode(page); await verify(page,code);
    await expect(page.locator('#save-msg')).toContainText('Saved. Email reminders are off.');
    await expect(page.locator('#save-msg a[href="/tracker"]')).toBeVisible();
    await page.reload();
    expect(calls).toEqual({saves:1,choices:0});
  });
}
test('a crafted account URL alone cannot save a listing',async ({page})=>{
  const calls=await mock(page);
  await page.goto('/account?next='+encodeURIComponent(path)+'&save='+d.cycle_id);
  await page.check('#magic input[name=adult]');
  await requestCode(page);await verify(page);
  await page.waitForLoadState('networkidle');
  expect(calls.saves).toBe(0);
});
test('a closed cycle after OTP cannot be saved',async ({page})=>{
  const calls=await mock(page,{closed:true});
  await start(page);await requestCode(page);await verify(page);
  await expect(page.locator('#save-msg')).toContainText('no longer open');
  expect(calls.saves).toBe(0);
});
test('a save failure offers an explicit retry',async ({page})=>{
  const calls=await mock(page,{failedSave:true});
  await start(page);await requestCode(page);await verify(page);
  await expect(page.locator('#save-msg')).toContainText('Tap Save to try again');
  await page.locator('[data-save]').click();
  await expect(page.locator('[data-save]')).toHaveClass(/is-saved/);
  expect(calls.saves).toBe(2);
});
test('the sign-in button waits for the callback script on a slow connection', async ({page})=>{
  await mock(page);
  let resume!: () => void;
  const loading = new Promise<void>(resolve => { resume = resolve; });
  await page.route(url => url.pathname.startsWith('/_astro/') && url.pathname.endsWith('.js'), async route => {
    await loading;
    await route.continue();
  });
  await page.goto('/auth/callback?token_hash=abc&type=email&next=/saved', {waitUntil:'commit'});
  const signIn = page.getByRole('button', {name:'Sign me in'});
  try {
    await expect(signIn).toBeVisible();
    await expect(signIn).toBeDisabled();
  } finally { resume(); }
  await signIn.click();
  await expect(page.locator('#continue')).toBeVisible();
});
test('an email link opened in another tab requires Continue before consent or save', async ({page})=>{
  await mock(page);await start(page);await page.check('input[name=reminders]');await requestCode(page);
  const other=await page.context().newPage();
  const calls=await mock(other);
  await other.goto('/auth/callback?token_hash=abc&type=email&next=/saved');
  await other.click('#go');
  await expect(other.locator('#continue')).toHaveText('Continue and save opportunity');
  expect(calls).toEqual({saves:0,choices:0});
  await other.click('#continue');
  await expect(other.locator('[data-save]')).toHaveClass(/is-saved/);
  expect(calls).toEqual({saves:1,choices:1});
});
for (const accept of [true,false]) {
  test('Google signup '+(accept?'finishes':'cancels')+' guest save',async ({page})=>{
    const calls=await mock(page,{google:true});
    await start(page);await page.click('#google-login');
    await page.click('#go');await page.click('#continue');
    await expect(page.locator('#google-signup')).toBeVisible();
    expect(calls.saves).toBe(0);
    if (accept) {
      await page.check('#google-confirm input');
      await page.click('#complete-google');
      await expect(page.locator('[data-save]')).toHaveClass(/is-saved/);
      expect(calls.saves).toBe(1);
    } else {
      await page.click('#cancel-google');
      await page.waitForURL('**/account');
      expect(calls.saves).toBe(0);
    }
  });
}
test('a failed opt-in does not hide a successful save and offers settings',async ({page})=>{
  const calls=await mock(page,{failConsent:true});
  await start(page);await page.check('input[name=reminders]');await requestCode(page);await verify(page);
  await expect(page.locator('#consent-error a[href="/notifications"]')).toBeVisible();
  await expect(page.locator('[data-save]')).toHaveClass(/is-saved/);
  expect(calls).toEqual({saves:1,choices:1});
  await page.reload();
  await expect(page.locator('#consent-error')).toBeHidden();
});
test('signing out clears profile and discovery information on a shared device',async ({page})=>{
  await mock(page);
  await start(page);await requestCode(page);await verify(page);
  await expect(page.locator('[data-save]')).toHaveClass(/is-saved/);
  await page.goto('/account');
  await expect(page.locator('#out')).toBeVisible();
  await page.evaluate(()=>{
    localStorage.setItem('gb.profile','{}');
    localStorage.setItem('gb.discovery','{}');
  });
  await page.click('#out');
  await page.waitForURL(url=>url.pathname==='/');
  expect(await page.evaluate(()=>['gb.profile','gb.discovery','gb.profile-owner'].map(k=>localStorage.getItem(k)))).toEqual([null,null,null]);
});
