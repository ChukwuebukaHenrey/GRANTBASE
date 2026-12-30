import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../../functions/p/[[path]].ts';

const cycle='c34cbe35-1153-4125-a35d-2e5a33c92ea3';
const env={PUBLIC_SUPABASE_URL:'https://gucafmihsysrqftdeico.supabase.co',PUBLIC_SUPABASE_ANON_KEY:'isolated-fixture'};
const hash='8'.repeat(64);
const page='<meta name="gb-version" content="21"><meta name="gb-hash" content="'+hash+'"><main>Test notice</main>';
const next=async()=>new Response(page,{headers:{'Content-Type':'text/html','Cache-Control':'public'}});
const current={version_id:21,snapshot_hash:hash};
const context=(suffix:string,method='GET')=>({request:new Request('https://grantbase-staging.pages.dev/p/study'+suffix,{method}),env,next});

test('canonical and legacy detail URLs require the current public version even if expiry cron and the build are down',async()=>{
  for(const suffix of ['', '/'+cycle, '/'+cycle+'.html']){
    const live=await onRequest(context(suffix),async url=>{
      const params=new URL(String(url)).searchParams;
      assert.equal(params.get('programme_slug'),'eq.study');
      assert.equal(params.get('cycle_id'),suffix?'eq.'+cycle:null);
      assert.equal(params.get('order'),'version_id.desc');
      return Response.json([current]);
    });
    assert.equal(live.status,200);
    assert.match(live.headers.get('Cache-Control')!,/no-store/);
    assert.equal(await live.text(),page);
    for (const method of ['HEAD','GET']) {
      const closed=await onRequest(context(suffix,method),async()=>Response.json([]));
      assert.equal(closed.status,410);
      assert.doesNotMatch(await closed.text(),/Test notice/);
    }
  }
});
test('a superseded build, invalid payload or missing service never releases the old body',async()=>{
  for(const response of [Response.json([{...current,version_id:22}]),Response.json([{...current,snapshot_hash:'0'.repeat(64)}]),Response.json({}),new Response(null,{status:500})]){
    const r=await onRequest(context(''),async()=>response);
    assert.equal(r.status,503);
    assert.doesNotMatch(await r.text(),/Test notice/);
  }
  assert.equal((await onRequest(context(''),async()=>{throw Error('offline')})).status,503);
  assert.equal((await onRequest(context('/no-cycle'),async()=>{throw Error('unexpected')})).status,404);
});

test('Pages rejects a same-origin catalogue redirect and recovers on the next direct lookup', async () => {
  const calls: Request[] = [];
  const lookup: typeof fetch = async (input, init) => {
    calls.push(new Request(input, init));
    if (calls.length === 1) return Response.json([current], {
      status: 307, headers: { Location: env.PUBLIC_SUPABASE_URL + '/rest/v1/other' },
    });
    return Response.json([current]);
  };
  const blocked = await onRequest(context('/' + cycle), lookup);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].redirect, 'manual');
  assert.equal(blocked.status, 503);
  assert.equal(blocked.headers.get('Location'), null);
  assert.doesNotMatch(await blocked.text(), /Test notice/);

  const live = await onRequest(context('/' + cycle), lookup);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, calls[0].url);
  assert.equal(calls[1].redirect, 'manual');
  assert.equal(live.status, 200);
  assert.equal(await live.text(), page);
});
