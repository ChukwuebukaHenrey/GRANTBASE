import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import type { PreviewEdition } from '../../supabase/functions/dispatcher/daily-preview.ts';

// The deployment bundles these same package sources under dispatcher/lib.
const handler = new URL('../../supabase/functions/dispatcher/daily-preview.ts', import.meta.url);
const packages = new URL('../../packages/', import.meta.url);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === handler.href && specifier.startsWith('./lib/')) {
      return next(new URL(specifier.slice('./lib/'.length), packages).href, context);
    }
    return next(specifier, context);
  },
});
const { dailyPreview } = await import('../../supabase/functions/dispatcher/daily-preview.ts');
hooks.deregister();

const id = '00000000-0000-4000-8000-000000000042';
const actor = '00000000-0000-4000-8000-000000000043';
const sender = 'owner@example.invalid';
const token = 'a'.repeat(64);
const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString('hex');
const edition: PreviewEdition = {
  day: '2027-02-10', new: [id], closing: [], cycles: { [id]: {
    programme_name: 'Fixture fellowship', label: 'Open', rolling: true, status: 'published',
    page_url: 'https://grantbase.ng/p/fixture', go_url: 'https://grantbase.ng/go/' + id,
  } },
};
const request = (query = '', bearer = token) => new Request(
  'https://example.invalid/?digest=daily-preview&actor=' + actor + query, { method: 'POST',
    headers: { Authorization: 'Bearer ' + bearer }, body: JSON.stringify({ recipient: 'other@example.invalid' }) });

test('daily preview sends one labelled copy to its bound owner and ignores body overrides', async t => {
  let unused = true;
  const sink = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    assert.deepEqual(body.to, [{ email: sender }]);
    assert.match(body.subject, /^\[TEST PREVIEW\] Daily digest: 1 new/);
    for (const part of [body.htmlContent, body.textContent]) {
      assert.match(part, /TEST PREVIEW/);
      assert.match(part, /Fixture fellowship/);
      assert.ok(part.includes('https://grantbase-staging.pages.dev/go/' + id));
      assert.doesNotMatch(part, /unsubscribe|you subscribed|\/confirm\?|\/u\//i);
    }
    assert.equal(body.headers, undefined);
    return new Response(null, { status: 201 });
  });
  const reserveDirect = t.mock.fn(async () => true);
  const deps = { key: 'test', sender, liveEnabled: false, reserveDirect, take: async (h: string, a: string, s: string) => {
    if (!unused || h !== hash || a !== actor || s !== sender) return null;
    unused = false;
    return edition;
  } };
  assert.equal((await dailyPreview(request('&recipient=other'), deps)).status, 403);
  assert.equal((await dailyPreview(request('', 'x'), deps)).status, 403);
  assert.equal((await dailyPreview(request(), { ...deps, liveEnabled: true })).status, 403);
  assert.equal((await dailyPreview(request(), { ...deps, sender: 'other@example.invalid' })).status, 403);
  assert.equal((await dailyPreview(request(), deps)).status, 200);
  assert.equal((await dailyPreview(request(), deps)).status, 403);
  assert.equal(sink.mock.callCount(), 1);
  assert.equal(reserveDirect.mock.callCount(), 1);
});

test('no qualifying edition makes no provider request', async t => {
  const sink = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected provider call'); });
  const reserveDirect = t.mock.fn(async () => true);
  const result = await dailyPreview(request(), { sender, key: 'test', liveEnabled: false, reserveDirect,
    take: async () => ({ empty: true }) });
  assert.equal(result.status, 409);
  assert.equal(reserveDirect.mock.callCount(), 0);
  assert.equal(sink.mock.callCount(), 0);
});

test('a valid daily preview with no reserved slot stays unsent', async t => {
  const sink = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected provider call'); });
  const result = await dailyPreview(request(), { sender, key: 'test', liveEnabled: false,
    reserveDirect: async () => false, take: async () => edition });
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), { check: 'budget unavailable' });
  assert.equal(sink.mock.callCount(), 0);
});
