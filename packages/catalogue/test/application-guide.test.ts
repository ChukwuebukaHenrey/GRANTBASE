import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { applicationGuide, evidenceHash, guideFingerprint } from '../src/application-guide.ts';
import { verifiedGuides } from '../src/verified-guides.ts';
import { needsStagingFeeReview } from '../../../apps/site/src/lib/staging-listing.ts';
import type { PublicDoc } from '../src/index.ts';

const url = 'https://awards.example.org/apply';
const doc = {
  programme_slug: 'fixture-guide', status: 'published', cycle_id: 'fixture', version_id: 42, official_url:url, apply_url:null,
  evidence: [{field:'eligibility',url,quote:'Test qualification.'},{field:'deadline',url,quote:'Test deadline.'}],
} as PublicDoc;
const route='Direct application', summary='Complete the form first.', watchOut='Verify the deadline.';
const steps = ['Get your student ID ready.', 'Submit the form via the student portal.'].map((text,i) =>
  ({text,source:'Official page · line ' + (i + 1),url}));

test('only complete, distinct, official steps on a published intake are shown', () => {
  const guide = {route,summary,watchOut,steps};
  const current = {...doc, application_guide:guide};
  assert.deepEqual(applicationGuide(current),guide);
  const extra = { ...guide, audience: 'Unverified audience' };
  assert.deepEqual(applicationGuide({...doc, application_guide:extra}),guide);
  for (const broken of [
    {...current,status:'archived' as const},
    {...current,official_url:'http://awards.example.org/apply'},
    {...current,application_guide:{...guide,steps:[steps[0],steps[0]]}},
    {...current,application_guide:{...guide,steps:[steps[0],{...steps[1],url:'https://other.example.org/'}]}},
    {...current,application_guide:{...guide,steps:[steps[0],{...steps[1],source:''}]}},
  ]) assert.equal(applicationGuide(broken),null);
});

test('a review step can only link to its pinned reference on the public record', () => {
  const input={...doc,evidence:[doc.evidence![0],{...doc.evidence![1],url:url+'/dates'}],
    application_guide:{route,summary,watchOut,steps:[steps[0],{...steps[1],source:'Reference #2 · deadline'}]}};
  assert.equal(applicationGuide(input)?.steps[1].url,url+'/dates');
  for (const source of ['Reference #t · eligibility','Reference #02 · deadline','Reference #999 · deadline']) {
    const changed={...input.application_guide,steps:[steps[0],{...steps[1],source}]};
    assert.equal(applicationGuide({...input,application_guide:changed}),null);
  }
  for (const evidence of [input.evidence.slice(0,1),[...input.evidence].reverse(),
    [input.evidence[0],{...input.evidence[1],url:'http://example.org/'}]])
    assert.equal(applicationGuide({...input,evidence}),null);
});

test('an editorial guide is bound to the actual cycle, version, destinations and ordered evidence', () => {
  const fingerprint = guideFingerprint(doc);
  assert.ok(fingerprint);
  verifiedGuides[doc.programme_slug] = {version:42,fingerprint,route,summary,watchOut,
    audience:{text:'Applicants with the required qualification.',evidence:[0]},
    steps:steps.map(({text},evidence)=>({text,evidence}))};
  try {
    assert.deepEqual(applicationGuide(doc)?.steps.map(s=>s.url),[url,url]);
    const evidence = doc.evidence!.map(({field,url,quote}) => ({
      field, url, quote_hash: createHash('sha256').update(quote!).digest('hex'),
    }));
    assert.deepEqual(applicationGuide({...doc,evidence}),applicationGuide(doc));
    for (const changed of [
      [...evidence].reverse(),
      [{...evidence[0],quote_hash:'0'.repeat(64)},evidence[1]],
      [{...evidence[0],quote:'New eligibility'},evidence[1]],
      [{...evidence[0],field:'other'},evidence[1]],
      [evidence[0],{...evidence[1],url:url+'?edited'}],
    ]) assert.equal(applicationGuide({...doc,evidence:changed}),null);
    const entry = verifiedGuides[doc.programme_slug];
    assert.ok(entry.audience);
    assert.equal(applicationGuide(doc)?.audience, entry.audience.text);
    for (const invalid of [[], [1], [0,2]]) {
      entry.audience.evidence = invalid;
      assert.equal(applicationGuide(doc), null);
    }
    entry.audience.evidence = [0];
    for (const change of [
      {version_id:43},{cycle_id:'next'},{official_url:url+'?edit'},{apply_url:url+'/form'},
      {evidence:[...doc.evidence!].reverse()},{evidence:doc.evidence!.map(e=>({...e,quote:'Edited.'}))},
    ]) assert.equal(applicationGuide({...doc,...change}),null);
  } finally { delete verifiedGuides[doc.programme_slug]; }
});

test('no eligibility statement is shown when only opening and application evidence exist', () => {
  const current={...doc,evidence:doc.evidence!.map(e=>({...e,field:'open_status'}))};
  const entry=verifiedGuides[doc.programme_slug]={version:42,fingerprint:guideFingerprint(current)!,route,summary,watchOut,
    audience:null,steps:steps.map(({text},evidence)=>({text,evidence}))};
  try {
    assert.deepEqual(applicationGuide(current)?.steps.map(s=>s.text),steps.map(s=>s.text));
    assert.equal(applicationGuide(current)?.audience,undefined);
    verifiedGuides[doc.programme_slug]={...entry,audience:{text:'All students',evidence:[0]}};
    assert.equal(applicationGuide(current),null);
    verifiedGuides[doc.programme_slug]={...entry,fingerprint:guideFingerprint(doc)!};
    assert.equal(applicationGuide(doc),null);
  } finally { delete verifiedGuides[doc.programme_slug]; }
});

test('every editorial record names distinct actions and has review evidence', () => {
  const all=Object.values(verifiedGuides);
  assert.ok(all.length>0);
  assert.deepEqual(Object.keys(verifiedGuides).filter(k=>!verifiedGuides[k].audience),['3mtt-nigeria-fellow-training']);
  for (const guide of all) {
    assert.match(guide.fingerprint,/^[\w-]{43}$/);
    assert.ok(guide.route.trim() && guide.summary.trim() && guide.watchOut.trim());
    if (guide.audience) {
      assert.ok(guide.audience.text.trim().length > 10 && guide.audience.text.length <= 160);
      assert.ok(guide.audience.evidence.length && guide.audience.evidence.every(i => Number.isInteger(i) && i >= 0));
    }
    assert.ok(guide.steps.length>=2);
    assert.equal(new Set(guide.steps.map(s=>s.text)).size,guide.steps.length);
    for(const s of guide.steps) assert.ok(s.text.trim().length>10 && Number.isInteger(s.evidence) && s.evidence>=0);
  }
});

test('the public hash must represent the exact UTF-8 evidence or stay unconfirmed', () => {
  const quote = '  Test fee ₦250.\n';
  const quote_hash = createHash('sha256').update(quote,'utf8').digest('hex');
  const entry = {field:'fee',url,quote_hash};
  assert.equal(evidenceHash({...entry,quote}),quote_hash);
  assert.equal(evidenceHash(entry),quote_hash);
  assert.equal(evidenceHash({...entry,quote:quote.trim()}),null);
  assert.equal(evidenceHash({...entry,quote:'   '}),null);
  assert.equal(evidenceHash({...entry,url:'http://awards.example.org/'}),null);
  for (const invalid of [undefined,'',quote_hash.toUpperCase(),quote_hash.slice(1),'x'.repeat(64)]) {
    assert.equal(evidenceHash({...entry,quote_hash:invalid}),null);
  }
});

test('redacting fee evidence cannot remove a warning or create a false application prompt', () => {
  const row = {...doc,fee_required:false,fee_note:null,benefit:null,summary:'Application details.'};
  const evidence = [{field:'fee',url,quote_hash:'1'.repeat(64)}];
  assert.equal(needsStagingFeeReview({...row,evidence}),true);
  assert.equal(needsStagingFeeReview({...row,evidence,fee_review:true}),true);
  assert.equal(needsStagingFeeReview({...row,evidence,fee_review:false}),false);
  assert.equal(needsStagingFeeReview({...row,evidence,fee_review:false,fee_required:true}),true);
  assert.equal(needsStagingFeeReview({...row,evidence,fee_review:false,summary:'Pay a fee.'}),true);
  assert.equal(needsStagingFeeReview({...row,evidence:[{field:'fee',url,quote:'Pay a fee.'}]}),true);
  assert.equal(needsStagingFeeReview({...row,evidence:[],fee_review:false}),false);
});

test('a later funding condition never becomes an application document or a numbered step', () => {
  const prep = {text:'Check the intake date.',url,source:'Reference #2 · deadline'};
  const id = {text:'Prepare an ID.',url,source:'Official form'};
  const later = {text:'Register the business after selection.',url,source:'Disbursement conditions'};
  const guide = {route,summary,watchOut,steps,preparation:[prep],documents:[id],beforeFunding:[later]};
  const result=applicationGuide({...doc,application_guide:guide});
  assert.deepEqual(result,guide);
  assert.equal(result?.steps.length,2);
  for (const group of ['preparation','documents','beforeFunding'] as const) {
    for (const bad of [[],[prep,{...prep,text:prep.text.toUpperCase()}], [{...prep,source:'Reference #1 · deadline'}],
      [{...prep,url:'https://other.example.org/'}],[{...prep,text:' '}],
      Array.from({length:5},(_,i)=>({...prep,text:'Item '+i}))]) {
      assert.equal(applicationGuide({...doc,application_guide:{...guide,[group]:bad}}),null);
    }
  }
});

test('every pinned preparation item uses a source already reviewed for this exact listing', () => {
  for (const [slug,guide] of Object.entries(verifiedGuides)) {
    assert.ok(guide.preparation?.length,slug);
    const known=new Set([...guide.steps.map(s=>s.evidence),...guide.audience?.evidence??[]]);
    const texts=new Set(guide.steps.map(s=>s.text.trim().toLowerCase()));
    for (const group of [guide.preparation,guide.documents,guide.beforeFunding]) {
      if (!group) continue;
      assert.ok(group.length>=1 && group.length<=4,slug);
      for (const note of group) {
        assert.ok(known.has(note.evidence),slug+' has an unreviewed source');
        assert.ok(note.text.trim().length>10 && !texts.has(note.text.trim().toLowerCase()),slug);
        texts.add(note.text.trim().toLowerCase());
      }
    }
  }
});

test('editorial preparation fails closed on missing references and never follows a new cycle', () => {
  const fingerprint=guideFingerprint(doc)!;
  const actions=steps.map(({text},evidence)=>({text,evidence}));
  const entry={version:42,fingerprint,route,summary,watchOut,steps:actions,
    audience:{text:'Eligible students',evidence:[0]},preparation:[{text:'Check dates',evidence:1}]};
  verifiedGuides[doc.programme_slug]=entry;
  try {
    assert.equal(applicationGuide(doc)?.preparation?.[0].source,'awards.example.org · deadline #2');
    assert.equal(applicationGuide({...doc,cycle_id:'next'}),null);
    entry.preparation[0].evidence=50;
    assert.equal(applicationGuide(doc),null);
  } finally {delete verifiedGuides[doc.programme_slug];}
});
