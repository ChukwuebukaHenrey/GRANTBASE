import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexSearch, prepareSearch } from '../src/discover-search.ts';
import { discoverQuery, parseDiscover } from '../src/display.ts';

type Row = Parameters<typeof indexSearch>[0];
function listing(changes: Partial<Row> = {}) {
  return indexSearch({
    programme_name: 'Campus Scholarship', type: 'scholarship', label: '2027', org_name: null,
    summary: '', benefit: null, disciplines: [], levels: [], eligible_nationalities: [], eligible_states: [],
    participation_mode: null, funding_level: 'unknown', free: null, recipientPayment: false, ...changes,
  });
}
function hits(q: string, ...rows: ReturnType<typeof listing>[]) {
  const search = prepareSearch(q);
  return rows.map((row, i) => ({ i, rank: search.score(row) })).filter(x => x.rank)
    .sort((a,b) => b.rank - a.rank).map(x => x.i);
}

// Public catalogue excerpts. No evidence, application URLs or live credentials.
test('Nigerian undergraduate queries favour the title and reject a prerequisite or an exclusion', () => {
  const rows = [
    listing({programme_name: 'Stipendium Hungaricum Scholarship for Nigerian applicants',
      summary: 'Undergraduate applicants need seven A or B grades.'}),
    listing({programme_name: 'Femi Bewaji Undergraduate Scholarship',
      summary: 'Nigerian citizens aged 15–24 living in Nigeria who are continuing students at public universities can apply for need-based support.',
      benefit: 'Up to ₦350,000 a year for tuition and compulsory fees.'}),
    listing({programme_name: 'Global Futures master’s scholarship for Nigerian residents',
      summary: 'Self-funded international students ordinarily resident in Nigeria must have studied for their bachelor’s in Africa.'}),
    listing({summary: 'Nigerian applicants. Undergraduate students are ineligible.'}),
    listing(),
  ];
  assert.deepEqual(hits('I need an undergraduate scholarship in Nigeria', ...rows), [1,0]);
  assert.deepEqual(hits('B.Sc. scholarships for Nigerian students', ...rows), [1,0]);
  assert.deepEqual(hits('Help with my school fees in Naija', ...rows), [1]);
  for (const q of ['funding for school', 'financial aid for tuition', 'financial support for my school fees']) {
    assert.deepEqual(hits(q, ...rows), [1], q);
  }
  assert.deepEqual(hits('financial aid', listing(), listing({type:'training', programme_name:'Training'})), [0]);
  assert.deepEqual(hits('postgrad bursaries for Nigerians', ...rows), [2]);
  assert.deepEqual(hits('Femi Bewaji', ...rows), [1]);
});

test('spelling, plurals, local level notation, accents, abbreviations and short words', () => {
  const row = listing({eligible_nationalities: ['NG'], levels: ['200L'], eligible_states: ['LA'],
    org_name: 'Café Trust', disciplines: ['engineering','computing']});
  for (const q of ['scholarshp', 'scholarsihp', 'scholaarship', 'CafE TrUst', 'Nigerian scholarships',
    'I’m a 200 level engineering student in Lagos State', '200L scholarships', 'undergrad computer science scholarships']) {
    assert.deepEqual(hits(q, row), [0], q);
  }
  for (const q of ['300L', '2026', 'law', 'ai', 'scholarships in Ogun', 'zzzzzzzzzz', 'constructor']) {
    assert.deepEqual(hits(q, row), [], q);
  }
  assert.deepEqual(hits('Niger', row), []);
  assert.deepEqual(hits('scholarship for women in tech', listing({summary:'Women in Africa can apply for online technology training.'})), [0]);
});

test('cost, funding and payments remain independent, even with a spurious full-text hit', () => {
  const rows = [
    listing({funding_level:'full', free:false}),
    listing({funding_level:'partial', free:true}),
    listing({benefit:'Free account. No cash prize is confirmed.'}),
    listing({free:true, recipientPayment:true, programme_name:'ISTA Scientific Internships', type:'internship'}),
  ];
  for (const q of ['free to apply','no application fees','fee-free','without paying a registration fee']) {
    assert.deepEqual(hits(q,...rows), [1,3], q);
  }
  for (const q of ['fully-funded scholarships','full ride scholarships','100% funded scholarships']) {
    assert.deepEqual(hits(q,...rows), [0], q);
  }
  assert.deepEqual(hits('paid internships',...rows), [3]);
  assert.deepEqual(hits('free fully funded scholarships',...rows), []);
  assert.deepEqual(hits('application fee required',...rows), [0]);
  assert.deepEqual(hits('partly funded',...rows), [1]);
  assert.deepEqual(hits('tuition-free', listing({benefit:'Partial tuition waiver.', free:true}),
    listing({benefit:'A full tuition waiver for both years.', free:false})), [1]);
  for (const q of ['free','paid','no fees','fully funded','cash prize']) {
    assert.equal(prepareSearch(q).score(rows[2], true), 0, q);
  }
  assert.ok(prepareSearch('fulltextonly').score(rows[2], true));
});

test('participation, subject and degree expressions use the public fields', () => {
  const rows = [
    listing({programme_name:'Cosmo Hacks', type:'hackathon', participation_mode:'remote', disciplines:['computing']}),
    listing({programme_name:'GEM Erasmus Mundus scholarship', disciplines:['ai_data'], levels:['masters'],
      funding_level:'full', participation_mode:'in_person', summary:'Submit your application online.'}),
    listing({programme_name:'EUI Economics PhD grants for Nigerian applicants', funding_level:'full'}),
    listing({programme_name:'EMAI tuition waiver', benefit:'The 2027 cohort has no Erasmus Mundus living stipend.'}),
  ];
  assert.deepEqual(hits('virtual hackathons',...rows), [0]);
  assert.deepEqual(hits('fully funded M.Sc. scholarships in artificial intelligence',...rows), [1]);
  assert.deepEqual(hits('doctoral scholarships for Nigerians',...rows), [2]);
  assert.deepEqual(hits('Ph.D. grants',...rows), [2]);
  assert.deepEqual(hits('online masters scholarships',...rows), []);
  assert.deepEqual(hits('stipend',...rows), []);
});

test('relevance is the query default, explicit deadlines and recent sort survive a shared link', () => {
  for (const [params, expected] of [['','deadline'], ['q=law','relevance'], ['q=law&sort=deadline','deadline'], ['q=law&sort=recent','recent']]) {
    const state = parseDiscover(new URLSearchParams(params));
    assert.equal(state.sort, expected);
    assert.equal(discoverQuery(state), params ? '?' + params : '');
  }
});
