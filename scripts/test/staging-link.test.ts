import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../../functions/go/[cycle].ts';

const origin = 'https://grantbase-staging.pages.dev';
const cycle = '12341234-1234-4234-8234-1234567890ab';
const env = { PUBLIC_SUPABASE_URL: 'https://gucafmihsysrqftdeico.supabase.co', PUBLIC_SUPABASE_ANON_KEY: 'fixture' };
function check(referrer: string, method='GET') {
  const request = new Request(origin+'/go/'+cycle,{ method, headers: { Referer:referrer } });
  return onRequest({params:{cycle}, request, env});
}

test('Apply offers a safe retry and listing return when the status check fails', async t => {
  t.mock.method(globalThis,'fetch', async () => new Response(null,{status:503}));
  const r = await check(origin + '/p/test-fund?ignored=1');
  const body = await r.text();
  assert.equal(r.status,503);
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.match(body,/href="\/p\/test-fund"/);
  assert.ok(body.includes('href="/go/'+cycle+'?s=web"'));
  assert.doesNotMatch(body,/ignored/);
  const path = '/p/test-fund/' + cycle;
  assert.ok((await (await check(origin + path)).text()).includes('href="' + path + '"'));
  assert.match(await (await check(origin + path.slice(0, -1) + 'f')).text(), /href="\/discover"/);
  assert.match(await (await check('https://example.test/p/test')).text(),/href="\/discover"/);
  assert.equal(await (await check('', 'HEAD')).text(),'');
});

test('Apply blocks withdrawn records and excludes untrusted return paths', async t => {
  t.mock.method(globalThis,'fetch', async () => Response.json(null));
  const r=await check(origin + '/account');
  const body=await r.text();
  assert.equal(r.status,410);
  assert.doesNotMatch(body,/Try again|account/);
  assert.match(body,/Browse opportunities/);
});

test('Apply follows only a currently approved destination', async t => {
  t.mock.method(globalThis,'fetch', async () => Response.json({url:'https://example.org/apply',domain:'example.org'}));
  const r=await check('');
  assert.equal(r.status,302);
  assert.equal(r.headers.get('location'),'https://example.org/apply');
});
