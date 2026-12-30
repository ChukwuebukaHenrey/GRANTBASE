import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applicationGuide, guideFingerprint } from '../src/application-guide.ts';
import { verifiedGuides } from '../src/verified-guides.ts';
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

test('an editorial guide is bound to the actual cycle, version, destinations and ordered evidence', () => {
  verifiedGuides[doc.programme_slug] = {version:42,fingerprint:guideFingerprint(doc),route,summary,watchOut,
    audience:{text:'Applicants with the required qualification.',evidence:[0]},
    steps:steps.map(({text},evidence)=>({text,evidence}))};
  try {
    assert.deepEqual(applicationGuide(doc)?.steps.map(s=>s.url),[url,url]);
    const entry = verifiedGuides[doc.programme_slug];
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

test('every editorial record names distinct actions and has review evidence', () => {
  const all=Object.values(verifiedGuides);
  assert.ok(all.length>0);
  for (const guide of all) {
    assert.match(guide.fingerprint,/^[\w-]{43}$/);
    assert.ok(guide.route.trim() && guide.summary.trim() && guide.watchOut.trim());
    assert.ok(guide.audience.text.trim().length > 10 && guide.audience.text.length <= 160);
    assert.ok(guide.audience.evidence.length && guide.audience.evidence.every(i => Number.isInteger(i) && i >= 0));
    assert.ok(guide.steps.length>=2);
    assert.equal(new Set(guide.steps.map(s=>s.text)).size,guide.steps.length);
    for(const s of guide.steps) assert.ok(s.text.trim().length>10 && Number.isInteger(s.evidence) && s.evidence>=0);
  }
});
