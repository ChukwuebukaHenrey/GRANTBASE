import { directoryRow, type DirectoryRow } from '../../apps/site/src/lib/directory.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogueReport, verifyCatalogue } from '../catalogue-report.ts';
import { screenCatalogue, type CatalogueRow } from '../lib.ts';
import { cyclePath } from '../../packages/catalogue/src/routes.ts';

const now = '2026-12-30T12:00:00Z';
const url = 'https://study.org.ng/notice';
const good = {doc: {
  cycle_id:crypto.randomUUID(), programme_slug:'grant', version_id:12, status:'published', official_url:url,
  deadline_on:'2026-12-30', deadline_at:null, rolling:false, application_guide: {
    route:'Direct application',summary:'An education grant',watchOut:'No fee stated.',
    steps:['Confirm residency.','Upload your admission letter.'].map(text=>({text,source:'Line 3',url})),
  },
},snapshot_hash:'a'.repeat(64)} as unknown as CatalogueRow;
const row = (overrides: Record<string,unknown>) => ({...good,doc:{...good.doc,...overrides}});

test('the public report rejects stale rows without a successful expiry job',()=>{
  const check=(r:CatalogueRow, date=now)=>catalogueReport([r],1,date);
  assert.equal(check(good).steps,2);
  assert.throws(()=>check(good,'2026-12-30T23:00:00Z'));
  for(const stale of [
    {status:'closed'}, {status:'archived'}, {deadline_on:null}, {deadline_at:now,deadline_on:null},
    {opens_confirmed:true,opens_at:'2027-01-01T00:00Z'},
    {deadline_on:null,open_when_checked:true,last_checked_at:'2026-12-23T12:00:00Z'},
    {application_guide:null}, {official_url:null}
  ]) assert.throws(()=>check(row(stale)),/unverified listing/);
  assert.equal(check(row({deadline_on:null,rolling:true})).count,1);
  assert.equal(screenCatalogue([row({status:'closed'})],null).rows.length,0);
});

test('same-size substitutions, old versions and count drift stop a release',()=>{
  const report=catalogueReport([good],1,now);
  const paths=[cyclePath(good.doc)];
  const listing: DirectoryRow=JSON.parse(JSON.stringify(directoryRow(good.doc)));
  const run=(reportArg=report, list=[listing], sitemap=paths)=>verifyCatalogue([good],reportArg,list,sitemap,now);
  run();
  assert.throws(()=>run({...report,guideSizes:{12:5}}),/disagrees/);
  assert.throws(()=>catalogueReport([good],2,now),/Database count/);
  for (const bad of [{count:2},{with_guides:0},{steps:0}]) assert.throws(()=>run({...report,...bad}),/count|disagrees/);
  assert.throws(()=>run(report,[{...listing,deadline_at:'2026-12-28T18:00:00Z'}]),/Discover/);
  assert.throws(()=>run(report,[]),/Discover/);
  assert.throws(()=>run(report,[{...listing,version_id:11}]),/Discover/);
  assert.throws(()=>run(report,[{...listing,cycle_id:crypto.randomUUID()}]),/Discover/);
  assert.throws(()=>run(report,[listing],['/p/closed']),/sitemap/);
});
