import { test, expect } from './lib/base.ts';

const enquiry = async (page: import('@playwright/test').Page) => {
  await page.goto('/advertise');
  await page.getByLabel('Work email').fill('partner@example.org');
  await page.getByLabel('Your name').fill('Test Person');
  await page.locator('[name=org_name]').fill('on');
  await page.getByLabel('Interested in').selectOption('sponsored_listing');
};

test('enquiry needs a valid receipt and preserves answers on malformed replies', async ({page})=>{
  let hits = 0;
  const sent: string[] = [];
  await page.route('**/api/enquiry', async route=>{
    sent.push(route.request().postDataJSON().org_name);
    const replies = ['null','{}','{"reference":"S-90"}','{"reference":"E-77"}'];
    await route.fulfill({status:202, contentType:'application/json', body: replies[hits++]});
  });
  await enquiry(page);
  const send = page.getByRole('button',{name:'Send enquiry'});
  for (let i=0;i<3;i++) {
    await send.click();
    await expect(send).toBeEnabled();
    await expect(page.locator('[name=org_name]')).toHaveValue('on');
    await expect(page.locator('#enq [data-msg]')).toContainText('could not confirm');
  }
  await send.click();
  await expect(page.locator('#enq [data-msg]')).toContainText('E-77');
  await expect(page.locator('[name=org_name]')).toHaveValue('');
  expect(sent).toEqual(['on','on','on','on']);
});

test('repeat report events while sending only create one request', async ({page})=>{
  let hits = 0;
  await page.route('**/api/report', async route=>{
    hits++;
    await new Promise(r=>setTimeout(r,300));
    await route.fulfill({status:202,json:{status:'received'}});
  });
  await page.goto('/p/fixture-open-scholarship#report');
  await page.getByLabel('Something else').check();
  await page.locator('form[data-report]').evaluate((form: HTMLFormElement)=>{
    form.requestSubmit();
    form.requestSubmit();
  });
  await expect(page.locator('[data-report-msg]')).toContainText('Thank you');
  expect(hits).toBe(1);
});

test('edits made during an enquiry are not lost when the first send completes', async ({page})=>{
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/enquiry', async route=>{
    await gate;
    await route.fulfill({status:202,json:{reference:'E-901'}});
  });
  await enquiry(page);
  await page.getByRole('button',{name:'Send enquiry'}).click();
  await page.getByLabel('Message').fill('additional details');
  release();
  await expect(page.locator('#enq [data-msg]')).toContainText('E-901');
  await expect(page.getByLabel('Message')).toHaveValue('additional details');
  await expect(page.locator('#enq [data-msg]')).toContainText('not included');
});

test('a failed verification download can recover without retyping or making a premature request', async ({page})=>{
  let hits = 0;
  await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js', r=>r.abort(), {times:1});
  await page.route('**/api/enquiry', async route=>{
    hits++;
    expect(route.request().postDataJSON().turnstile).toBe('fixture-enquiry');
    await route.fulfill({status:202,json:{reference:'E-9'}});
  });
  await enquiry(page);
  const send = page.getByRole('button',{name:'Send enquiry'});
  await expect(page.locator('#enq [data-msg]')).toContainText('Verification could not load');
  await send.click();
  await expect(page.locator('[name=cf-turnstile-response]')).toHaveValue('fixture-enquiry');
  expect(hits).toBe(0);
  await expect(page.locator('[name=org_name]')).toHaveValue('on');
  await send.click();
  await expect(page.locator('#enq [data-msg]')).toContainText('E-9');
  expect(hits).toBe(1);
});
