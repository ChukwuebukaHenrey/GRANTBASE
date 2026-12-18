import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../../functions/go/[cycle].ts';
import { freeToApply } from '../../packages/catalogue/src/index.ts';

test('an unresolved fee is never marked free', () => {
  assert.equal(freeToApply({ fee_required: false, fee_note: 'Check the organiser’s website.' }), null);
  assert.equal(freeToApply({ fee_required: false }), true);
  assert.equal(freeToApply({ fee_required: true }), false);
});

test('staging accepts only the live, validated organiser URL and fails closed', async t => {
  const cycle = '11111111-1111-4111-8111-111111111111';
  const env = { PUBLIC_SUPABASE_URL: 'https://gucafmihsysrqftdeico.supabase.co', PUBLIC_SUPABASE_ANON_KEY: 'fixture' };
  const run = (host = 'grantbase-staging.pages.dev', method = 'GET') => onRequest({
    request: new Request('https://' + host + '/go/' + cycle + '?url=https://other.example', { method }), env, params: { cycle },
  });
  const url = 'https://fund.example/apply';
  let response = Response.json({ url, domain: 'fund.example' });
  const mock = t.mock.method(globalThis, 'fetch', async () => response);
  assert.equal((await run('grantbase.ng')).status, 404);
  assert.equal((await run(undefined, 'POST')).status, 405);
  assert.equal(mock.mock.callCount(), 0);
  const ok = await run();
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get('Location'), url);
  assert.equal(ok.headers.get('Cache-Control'), 'no-store');
  response = Response.json({ url: 'https://other.example', domain: 'fund.example' });
  assert.equal((await run()).status, 410);
  response = Response.json(null);
  assert.equal((await run()).status, 410);
  response = new Response(null, { status: 502 });
  assert.equal((await run()).status, 503);
});
