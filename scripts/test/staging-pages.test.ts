import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../../apps/worker/src/staging-pages.ts';

test('staging routes are restricted to the Pages host, paths and methods', async () => {
  let calls = 0;
  const env = { STAGING_EDGE: { fetch: async () => { calls++; return new Response(null, {status:202}); } } };
  const send = (path: string, method = 'GET', host = 'grantbase-staging.pages.dev') =>
    onRequest({request:new Request('https://' + host + path, {method}), env});
  assert.equal((await send('/api/submit', 'POST', 'grantbase.ng')).status, 404);
  assert.equal((await send('/api/other','POST')).status, 404);
  assert.equal((await send('/api/subscribe')).status, 405);
  assert.equal((await send('/confirm?token=invalid')).status, 400);
  const form = await send('/u/abcdefghijklmnopqrstuv');
  assert.equal(form.status, 200);
  assert.match(await form.text(), /method="post"/);
  assert.equal(calls, 0);
  for (const path of ['/api/submit','/api/report','/api/enquiry','/api/subscribe']) {
    assert.equal((await send(path,'POST')).status, 202);
  }
  assert.equal(calls, 4);
});

test('a missing or failed staging service never produces a confirmation or an ICS feed', async () => {
  for (const path of ['/confirm?token=abcdefghijklmnopqrstuv', '/cal/abcdefghijklmnopqrstuv.ics']) {
    const request = new Request('https://grantbase-staging.pages.dev'+path);
    for (const env of [{}, { STAGING_EDGE:{fetch:async()=>new Response(null, {status:503})} }]) {
      const r = await onRequest({request, env});
      assert.equal(r.status, 503);
      assert.equal(r.headers.get('Cache-Control'), 'no-store');
    }
  }
});

test('only staging calendar links use the Pages origin and keep private events intact', async () => {
  const { buildIcs } = await import('../../apps/worker/src/ics.ts');
  const origin = 'https://grantbase-staging.pages.dev';
  const slug = 'engineering-' + 'programme-'.repeat(9) + 'award';
  const body = buildIcs([{
    title: 'Research ₦500,000', label: '2027', deadline_at:'2027-02-12T22:59:00Z',
    deadline_tz:'Africa/Lagos', url:'https://grantbase.ng/p/' + slug,
  }], origin);
  const response = await onRequest({
    request: new Request(origin + '/cal/abcdefghijklmnopqrstuv.ics'),
    env:{ STAGING_EDGE:{fetch:async()=>new Response(body,{headers:{'Content-Type':'text/calendar; charset=utf-8'}})} },
  });
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  const text = await response.text();
  const lines = text.replace(/\r\n /g,'').split('\r\n');
  assert.ok(lines.includes('URL:' + origin + '/p/' + slug));
  assert.ok(lines.includes('DESCRIPTION:Check the official page before applying. ' + origin + '/p/' + slug));
  assert.ok(lines.includes('DTSTART:20270212T225900Z'));
  assert.ok(lines.includes(body.split('\r\n').find(l=>l.startsWith('UID:'))!));
  assert.ok(text.split('\r\n').every(l=>Buffer.byteLength(l)<=75));
});

test('the calendar endpoint rejects malformed or mislabeled upstream responses', async () => {
  for (const type of ['text/html','text/calendar']) {
    const r = await onRequest({
      request:new Request('https://grantbase-staging.pages.dev/cal/abcdefghijklmnopqrstuv.ics'),
      env:{STAGING_EDGE:{fetch:async()=>new Response('invalid',{headers:{'Content-Type':type}})}},
    });
    assert.equal(r.status,503);
    assert.equal(r.headers.get('cache-control'),'no-store');
  }
});

test('only authenticated email webhook requests reach the staging Worker and unsuccessful events can retry',async()=>{
  let calls=0;
  const post=(path:string,headers:Record<string,string>,status=200,method='POST')=>onRequest({
    request:new Request('https://grantbase-staging.pages.dev'+path,{method,headers}),
    env:{ STAGING_EDGE:{fetch:async req=>{
      calls++;
      assert.equal(req.headers.get('Authorization'),'Bearer test-only');
      return Response.json({suppressed:0},{status});
    }}},
  });
  const url='/webhooks/email', header={Authorization:'Bearer test-only'};
  assert.equal((await post(url,{})).status,401);
  assert.equal((await post(url+'?key=query-only',header)).status,401);
  assert.equal((await post(url,header,200,'GET')).status,405);
  assert.equal((await post('/webhooks/paystack',header)).status,404);
  assert.equal(calls,0);
  assert.equal((await post(url,header,401)).status,401);
  assert.equal((await post(url,header,503)).status,503);
  assert.equal((await post(url,header)).status,200);
  assert.equal(calls,3);
});
