import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serveCatalogue } from '../../packages/catalogue/src/active-assets.ts';

const id = (n:number) => '00000000-0000-4000-8000-00000000000'+n;
const rows = [
  {version_id:1,programme_slug:'timed',cycle_id:id(1),deadline_at:'2026-12-30T23:00:00Z'},
  {version_id:2,programme_slug:'dated',cycle_id:id(2),deadline_on:'2026-12-30'},
  {version_id:3,programme_slug:'weekly',cycle_id:id(3),open_when_checked:true,last_checked_at:'2026-12-23T23:00:00Z'},
  {version_id:4,programme_slug:'rolling',cycle_id:id(4),rolling:true},
];
const stamp = '2026-12-29T15:00:00Z';
const after = '2026-12-30T23:00:00Z';
const info = {built_at:stamp,count:4,steps:14,with_guides:4,guideSizes:{1:2,2:3,3:4,4:5}};
function serve(path:string, now=after, method='GET', report=info, broken=false) {
  const request=new Request('https://grantbase-staging.pages.dev'+path,{method});
  const ASSETS = {async fetch(asset:Request) {
    const url=new URL(asset.url);
    assert.equal(url.origin,new URL(request.url).origin);
    assert.equal(url.search,'');
    assert.equal(asset.method,'GET');
    if (url.pathname==='/discover-catalogue.json') return broken ? new Response(null,{status:404}) : Response.json(rows);
    if (url.pathname==='/catalogue-meta.json') return Response.json(report);
    return new Response('original',{headers:{etag:'old','Content-Type':'text/html'}});
  }};
  return serveCatalogue({request,env:{ASSETS}},now);
}

test('a delayed build cannot keep a closed, expired WAT date, or overdue registration in public exports', async()=>{
  assert.deepEqual(await (await serve('/discover-catalogue.json',stamp)).json(),rows);
  const current = await serve('/discover-catalogue.json?unused=query');
  assert.equal(current.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(await current.json(),[rows[3]]);
  assert.deepEqual(await (await serve('/catalogue-meta.json')).json(),{built_at:stamp,count:1,with_guides:1,steps:5});
  const xml = await (await serve('/sitemap.xml')).text();
  assert.match(xml,/\/p\/rolling\//);
  assert.doesNotMatch(xml,/\/p\/(weekly|dated|timed)\//);
});

test('assets must agree, fail closed on missing data, and never cache a pre-cutoff page', async()=>{
  for (const path of ['/','/discover','/discover/2']) {
    const page = await serve(path,stamp);
    assert.equal(await page.text(),'original');
    assert.equal(page.headers.get('etag'),null);
    assert.match(page.headers.get('cache-control')!,/no-store/);
    assert.equal((await serve(path,after,'GET',info,true)).status,503);
  }
  assert.equal((await serve('/catalogue-meta.json',after,'GET',{...info,count:5})).status,503);
  assert.equal((await serve('/catalogue-meta.json',after,'GET',{...info,steps:15})).status,503);
  assert.equal((await serve('/catalogue-meta.json',after,'HEAD')).body,null);
  assert.equal((await serve('/discover',stamp,'POST')).status,405);
  assert.equal((await serve('/discover/other',stamp)).status,404);
  assert.equal((await serve('/discover/2.html',stamp)).status,200);
});
