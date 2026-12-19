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
