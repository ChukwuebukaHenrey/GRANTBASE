import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../../functions/api/hackathons.ts';

const project = 'https://gucafmihsysrqftdeico.supabase.co';
const user = '11223344-5566-7788-9900-aabbccddeeff';
const token = 'Bearer fixture.user.jwt';
const origin = 'https://grantbase-staging.pages.dev';
const env = { PUBLIC_SUPABASE_URL: project, PUBLIC_SUPABASE_ANON_KEY: 'public-test-key' };
const call = (authorization = token, host = origin, method = 'GET', settings = env) => onRequest({
  request: new Request(host + '/api/hackathons', {
    method, headers: { Authorization: authorization, Cookie: 'test_session=fixture', 'CF-Connecting-IP': '192.0.2.10' },
  }),
  env: settings,
});

test('hackathons only accepts a staging GET with a bearer token and pinned project', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => assert.fail('must not fetch'));
  assert.equal((await call('')).status, 401);
  assert.equal((await call('Bearer invalid')).status, 401);
  assert.equal((await call(token, 'https://grantbase.ng')).status, 404);
  assert.equal((await call(token, origin, 'POST')).status, 405);
  assert.equal((await call(token, origin, 'GET', { ...env, PUBLIC_SUPABASE_URL: 'https://other.example' })).status, 503);
  assert.equal(request.mock.callCount(), 0);
});

test('hackathons does not read a warm cache until Auth and the staff role are both verified', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'caches', original);
    else Reflect.deleteProperty(globalThis, 'caches');
  });
  let reads = 0, writes = 0, provider = 0, auth = 0, checks = 0;
  let cached: Response | undefined;
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: {
    match: async (key: string) => { reads++; assert.ok(!key.includes('fixture')); return cached?.clone(); },
    put: async (key: string, res: Response) => {
      writes++;
      assert.equal(res.headers.get('Cache-Control'), 'public, max-age=21600');
      assert.doesNotMatch(await res.clone().text(), /fixture|PRIVATE|192\.0\.2\.10/);
      cached = res;
    },
  } } });
  let staff: unknown = [{ user_id: user, role: 'editor' }];
  let invalid = false;
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    const headers = new Headers(opts.headers);
    assert.equal(opts.redirect, 'manual');
    assert.equal(headers.get('Cookie'), null);
    assert.equal(headers.get('CF-Connecting-IP'), null);
    if (url.startsWith(project + '/')) {
      assert.equal(headers.get('apikey'), env.PUBLIC_SUPABASE_ANON_KEY);
      assert.equal(headers.get('Authorization'), token);
      if (url === project + '/auth/v1/user') {
        auth++;
        return invalid ? new Response('PRIVATE', { status: 401 }) : Response.json({ id: user });
      }
      if (url.endsWith('/rpc/latest_hack_club')) return Response.json(null);
      checks++;
      assert.equal(url, project + '/rest/v1/staff?select=user_id,role&user_id=eq.' + user + '&limit=1');
      return Response.json(staff);
    }
    provider++;
    assert.equal(url, 'https://hackathons.hackclub.com/api/events/upcoming/');
    assert.equal(headers.get('Authorization'), null);
    assert.equal(headers.get('apikey'), null);
    assert.equal(opts.credentials, 'omit');
    return Response.json([{ id: 'abc', name: 'Virtual event', website: 'https://example.org', virtual: true,
      start: '2098-01-03T00:00:00Z', end: '2099-01-04T00:00:00Z', description: 'PRIVATE' }]);
  });
  const editor = await call();
  assert.equal(editor.status, 200);
  assert.equal(editor.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(reads, 1);
  assert.equal(writes, 1);
  invalid = true;
  const denied = await call();
  assert.equal(denied.status, 401);
  assert.doesNotMatch(await denied.text(), /PRIVATE/);
  invalid = false;
  for (staff of [[], [{ user_id: user, role: 'viewer' }], [{ user_id: 'other', role: 'admin' }]]) {
    assert.equal((await call()).status, 403);
  }
  assert.equal(reads, 1);
  staff = [{ user_id: user, role: 'admin' }];
  const admin = await call();
  assert.equal(admin.status, 200);
  assert.equal(admin.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await editor.json(), await admin.json());
  assert.deepEqual([auth, checks, provider, reads, writes], [6, 5, 1, 2, 1]);
});

test('hackathons fails closed when Auth cannot be checked', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('PRIVATE'); });
  const response = await call();
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /PRIVATE/);
});

test('staff receive the daily review snapshot privately without another request to the publisher', async t => {
  let now = new Date().toISOString();
  let fallback = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    if (url.endsWith('/auth/v1/user')) return Response.json({id:user});
    if (url.includes('/rest/v1/staff?')) return Response.json([{user_id:user,role:'admin'}]);
    if (url.endsWith('/rpc/latest_hack_club')) {
      assert.equal(new Headers(opts.headers).get('authorization'),token);
      return Response.json({checked_at:now,leads:[{title:'Workshop'}]});
    }
    fallback++;
    return Response.json([]);
  });
  const res=await call();
  assert.equal(res.headers.get('cache-control'),'private, no-store');
  const data=await res.json();
  assert.equal(data.checked_at,now);
  assert.equal(data.attribution.url,'https://hackathons.hackclub.com/');
  assert.equal(data.leads[0].title,'Workshop');
  assert.equal(fallback,0);
  now=new Date(Date.now()-27*3600000).toISOString();
  assert.equal((await (await call()).json()).leads.length,0);
  assert.equal(fallback,1);
});
