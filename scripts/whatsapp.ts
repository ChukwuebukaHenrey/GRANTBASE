import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { listingBoundary } from '../packages/catalogue/src/index.ts';
import { cyclePath } from '../packages/catalogue/src/routes.ts';
import { approvedFacts, factsHash, liveFacts } from '../packages/catalogue/src/verify.ts';
import { postgrest, type CatalogueRow } from './lib.ts';
import { composePost, timestamp } from '../packages/channel/src/editorial.ts';
import { channelEvidence } from '../packages/channel/src/evidence.ts';
import { gallery } from '../packages/channel/src/gallery.ts';
import { planPost, recheck, reviewId, type Plan } from '../packages/channel/src/pipeline.ts';
import { renderBrand, renderCard } from '../packages/channel/src/render.ts';
import type { Card, Post } from '../packages/channel/src/types.ts';

const [command, argument, extra, ...unknown] = process.argv.slice(2);
const root = resolve('.channel');
const origin = process.env.SITE_ORIGIN ?? 'https://grantbase-staging.pages.dev';
const idPattern = /^[a-f0-9]{64}$/;
const kinds = ['drop','deadline','roundup'] as const;

async function catalogue() {
  const {SUPABASE_URL:url, SUPABASE_ANON_KEY:key} = process.env;
  if (!key || url !== 'https://gucafmihsysrqftdeico.supabase.co' || origin !== 'https://grantbase-staging.pages.dev') {
    throw new Error('Use the approved GrantBase staging site, Supabase project and public anon key.');
  }
  const db = postgrest(url,key,(input,init)=>fetch(input,{...init,redirect:'error',signal:AbortSignal.timeout(12_000)}));
  const rows = await db.selectAll<CatalogueRow>('v_public_cycle?select=doc,snapshot_hash&status=eq.published&order=deadline_at.asc.nullslast,version_id.asc');
  const scholarships = rows.filter(row => row.doc.type === 'scholarship');
  if (!scholarships.some(r => r.doc.evidence?.some(e => e.quote_hash))) return scholarships;
  const file = join(root,'evidence.json');
  if (!existsSync(file)) throw new Error('Staff evidence is required. See WHATSAPP_CHANNEL_REPORT.md.');
  return channelEvidence(scholarships,JSON.parse(await readFile(file,'utf8')));
}

async function atomicFolder(destination:string, write:(folder:string)=>Promise<void>) {
  const tmp = await mkdtemp(join(root,'.building-'));
  try {
    await write(tmp);
    await rename(tmp,destination);
  } finally {
    await rm(tmp,{recursive:true,force:true});
  }
}

function reviewPage(plan:Plan, id:string) {
  return gallery([{file:'card',post:plan.post,id}],'Review only · Scheduled for '+plan.due);
}

async function readReview(dir:string,id:string) {
  const plan:Plan = JSON.parse(await readFile(join(dir,'plan.json'),'utf8'));
  const png = await readFile(join(dir,'card.png'));
  if (reviewId(plan,png)!==id) throw new Error('Unreviewed package');
  if (await readFile(join(dir,'caption.txt'),'utf8')!==plan.post.caption) throw new Error('Caption differs from the plan');
  if (await readFile(join(dir,'index.html'),'utf8')!==reviewPage(plan,id)) throw new Error('Review page differs from the plan');
  return {plan,png};
}

async function packet(folder:string, post:Post, png:Buffer, html:string) {
  await writeFile(join(folder,'card.png'),png);
  await writeFile(join(folder,'caption.txt'),post.caption);
  await writeFile(join(folder,'index.html'),html);
}

async function demo(page:Page) {
  const {sampleDocs,sampleTime} = await import('../packages/channel/test/samples.ts');
  const dir = await mkdtemp(join(root,'sample-'));
  const entries = [];
  for (const [i,file] of ['long-title','short-title','deadline','international','local','roundup'].entries()) {
    const docs = i===5 ? [sampleDocs[1],sampleDocs[3],sampleDocs[4]] : [sampleDocs[i]];
    const kind = i===5 ? 'roundup' : i===2 ? 'deadline' : 'drop';
    const post = composePost(docs,kind,sampleTime,'https://grantbase.example',true);
    const image = await renderCard(page,post.card);
    await writeFile(join(dir,file+'.png'), image);
    await writeFile(join(dir,file+'.txt'),post.caption);
    entries.push({post,file});
    console.log(file,image.length,'bytes');
  }
  for (const name of ['avatar','banner','watermark'] as const) {
    await writeFile(join(dir,name+'.png'), await renderBrand(page,name));
  }
  await writeFile(join(dir,'index.html'),gallery(entries,'Fictional examples for design review only'));
  console.log(join(dir,'index.html'));
}

async function preview(page:Page, kind:Card['kind'], due:Date) {
  const rows = await catalogue();
  const selected: CatalogueRow[] = [];
  let count = 0;
  async function stage(plan:Plan) {
    const png = await renderCard(page,plan.post.card);
    const id = reviewId(plan,png);
    const folder = join(root,id);
    if (existsSync(folder)) await readReview(folder,id);
    else await atomicFolder(folder,async tmp => {
      await packet(tmp,plan.post,png,reviewPage(plan,id));
      await writeFile(join(tmp,'plan.json'),JSON.stringify(plan));
    });
    console.log(join(folder,'index.html'));
    count++;
  }
  for (const row of rows) {
    let plan:Plan;
    try {
      plan = planPost([row],kind==='roundup' ? 'drop' : kind,due,origin);
    } catch (error) {
      console.warn('Held',row.doc.cycle_id,String(error));
      continue;
    }
    if (kind==='roundup') {
      if (!selected.some(r=>r.doc.programme_slug===row.doc.programme_slug)) selected.push(row);
    } else await stage(plan);
  }
  if (kind==='roundup') {
    if (selected.length<2) throw new Error('Fewer than two verified scholarships for a roundup');
    selected.sort((a,b)=>Date.parse(listingBoundary(a.doc)!)-Date.parse(listingBoundary(b.doc)!));
    await stage(planPost(selected.slice(0,2),kind,due,origin));
  }
  if (!count) throw new Error('No cards passed review checks');
  console.log(count,'ready for review. Approve only the exact ID you reviewed.');
}

async function verifyPages(plan:Plan, rows:CatalogueRow[]) {
  for (const {id} of plan.sources) {
    const {doc} = rows.find(row=>row.doc.cycle_id===id)!;
    const path = cyclePath(doc);
    const res = await fetch(origin+path,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10_000)});
    if (!res.ok) throw new Error('Listing unavailable ('+res.status+'): '+path);
    const expected = approvedFacts({...doc},doc.version_id);
    if (await factsHash(liveFacts(await res.text())) !== await factsHash(expected)) {
      throw new Error('Public page differs from reviewed listing: '+path);
    }
  }
}

async function handoff(id:string, release:boolean) {
  const dir = join(root,id);
  const {plan,png} = await readReview(dir,id);
  const approval = join(dir,'approved');
  if (release && (!existsSync(approval) || await readFile(approval,'utf8')!==id)) throw new Error('Approval required');
  const rows = await catalogue();
  recheck(plan,png,id,rows,origin,new Date(),release);
  if (!release) {
    await writeFile(approval,id,{flag:'wx'});
    console.log('Approved for',plan.due);
    return;
  }
  const ready = join(dir,'ready');
  if (existsSync(ready)) throw new Error('Already released');
  const expires = Math.min(Date.parse(plan.validUntil),Date.parse(plan.due)+3_600_000);
  await verifyPages(plan,rows);
  const html = gallery([{file:'card',post:plan.post}],'Approved · Confirm the source before posting',{expires,png});
  await atomicFolder(ready,async tmp=>{
    await packet(tmp,plan.post,png,html);
    if (Date.now()>=expires) throw new Error('Release window closed while checking public pages');
  });
  console.log('Ready for the Channel admin. Nothing sent.',join(ready,'index.html'));
}

async function main() {
  if (unknown.length || (command==='demo' && argument) ||
    (command==='preview' && !kinds.some(k=>k===argument)) ||
    (command==='approve' || command==='release' ? !idPattern.test(argument??'') || extra :
      command!=='demo' && command!=='preview')) {
    throw new Error('Use demo | preview drop|deadline|roundup [ISO timestamp with timezone] | approve ID | release ID');
  }
  await mkdir(root,{recursive:true,mode:0o700});
  if (command==='approve' || command==='release') return handoff(argument,command==='release');
  const due = extra === undefined ? new Date() : new Date(timestamp(extra));
  if (extra !== undefined && (!Number.isFinite(+due) || +due < Date.now())) {
    throw new Error('Supply a future ISO timestamp with timezone');
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({offline:true});
    if (command==='demo') await demo(page);
    else await preview(page,argument as Card['kind'],due);
  } finally { await browser.close(); }
}

await main();
