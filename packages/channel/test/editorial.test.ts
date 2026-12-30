import assert from 'node:assert/strict';
import test from 'node:test';
import type { PublicDoc } from '../../catalogue/src/index.ts';
import { todayWAT } from '../../eligibility/src/engine.ts';
import { composePost } from '../src/editorial.ts';
import { sampleDocs, sampleTime } from './samples.ts';

const origin = 'https://grantbase-staging.pages.dev';
const sampleOrigin = 'https://grantbase.example';
const official = 'https://www.bay-study-fund.org/apply';

function evidence(field: string, quote: string, url = official) {
  return { field, quote, url };
}

function listing(changes: Partial<PublicDoc> = {}, i = 1): PublicDoc {
  const doc = {
    ...sampleDocs[i], official_url: official, org_name: 'Bay Study Fund', summary: 'Tuition awards for eligible students.',
    ...changes,
  };
  if (!Object.hasOwn(changes, 'evidence')) doc.evidence = [
    evidence('eligibility', 'Nigerian citizens may apply.'),
    evidence('benefit', sampleDocs[i].benefit ?? 'The award covers tuition.'),
    evidence('deadline', `Deadline: ${doc.deadline_on ?? todayWAT(doc.deadline_at ?? '')}`),
  ];
  return doc;
}

function reject(doc: PublicDoc, message?: string) {
  assert.throws(() => composePost([doc], 'drop', sampleTime, origin, false), /Too few verified scholarships/, message);
}

const utm = (link: string) => new URL(link).searchParams.get('utm_content');

test('a drop presents the approved funding, level, source, checked date and cycle-specific link', () => {
  const doc = listing();
  const post = composePost([doc], 'drop', sampleTime, origin, false);
  assert.deepEqual(post.card, {
    kind: 'drop', demo: false, items: [{
      title: 'Ink Award', benefit: 'Books and tuition for one year', eligibility: ['Nigerian citizens', '100 level'],
      deadline: 'Wed 12 Feb 2031, 18:00 WAT', source: 'bay-study-fund.org', checked: '7 Jan 2031',
    }],
  });
  assert.ok(post.caption.startsWith('*Ink Award*\nBooks and tuition for one year'));
  assert.match(post.caption, /Who can apply\n• Nigerian citizens\n• 100 level/);
  assert.match(post.caption, /Official source · bay-study-fund\.org · checked 7 Jan 2031/);
  assert.match(post.caption, /Check the full requirements on GrantBase/);
  const url = new URL(post.links[0]);
  assert.equal(url.origin, origin);
  assert.equal(url.pathname, `/p/${doc.programme_slug}/${doc.cycle_id}`);
  assert.deepEqual([...url.searchParams.keys()], ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']);
  assert.equal(url.searchParams.get('utm_source'), 'whatsapp');
  assert.equal(url.searchParams.get('utm_medium'), 'channel');
  assert.equal(url.searchParams.get('utm_campaign'), 'drop');
  assert.match(url.searchParams.get('utm_content')!, /^[a-f0-9]{10}$/);
  assert.ok(post.caption.endsWith(post.links[0]));
  assert.doesNotMatch(post.caption, /SAMPLE|https:\/\/www\.bay-study-fund\.org/);
});

test('deadline posts use a strict 72-hour window and convert timed dates to WAT', () => {
  const due = '2031-01-11T08:00:00Z';
  const alert = composePost([listing({ deadline_at: due })], 'deadline', sampleTime, origin, false);
  assert.equal(alert.card.items[0].deadline, 'Sat 11 Jan 2031, 09:00 WAT');
  assert.match(alert.caption, /^\*Apply by Sat 11 Jan 2031, 09:00 WAT\*/);
  assert.throws(() => composePost([listing({ deadline_at: '2031-01-11T08:00:01Z' })], 'deadline', sampleTime, origin, false), /within 72 hours/);
  assert.throws(() => composePost([listing({ deadline_at: sampleTime.toISOString() })], 'deadline', sampleTime, origin, false), /within 72 hours/);
  const midnight = composePost([listing({ deadline_at: '2031-01-09T23:01:05Z' })], 'deadline', sampleTime, origin, false);
  assert.equal(midnight.card.items[0].deadline, 'Fri 10 Jan 2031, 00:01:05 WAT');
});

test('a date-only deadline preserves the date and becomes expired at the next WAT day', () => {
  const doc = listing({ deadline_at: null, deadline_on: '2031-01-09' });
  const post = composePost([doc], 'deadline', new Date('2031-01-09T22:59:00Z'), origin, false);
  assert.equal(post.card.items[0].deadline, '9 Jan 2031 (time not stated)');
  assert.match(post.caption, /Apply by 9 Jan 2031 \(time not stated\)/);
  assert.doesNotMatch(post.caption, /23:59/);
  assert.throws(() => composePost([doc], 'deadline', new Date('2031-01-09T23:00:00Z'), origin, false), /within 72 hours/);
});

test('a timed cutoff must match the source calendar date in the recorded local time zone', () => {
  const base = listing({ deadline_at: '2031-01-10T04:59:00Z' });
  const withDeadline = (quote: string) => ({ ...base, evidence: base.evidence!.map(e => e.field === 'deadline' ? { ...e, quote } : e) });
  reject(withDeadline('Deadline: 2031-01-11'));
  reject(withDeadline('2031-01-11'));
  reject(withDeadline('Applications close on Friday 11 January 2031.'));
  const toronto = { ...withDeadline('Deadline for submission is Thursday January 9, 2031 at 11:59 pm ET'), deadline_tz: 'America/Toronto' };
  const post = composePost([toronto], 'deadline', sampleTime, origin, false);
  assert.equal(post.card.items[0].deadline, 'Fri 10 Jan 2031, 05:59 WAT');
});

test('closed, future, stale, undated and conflicting records remain out of the channel', () => {
  const cases: Partial<PublicDoc>[] = [
    { status: 'closed' }, { status: 'archived' }, { type: 'internship' },
    { deadline_at: sampleTime.toISOString() }, { deadline_at: '2031-01-01T00:00:00Z' },
    { deadline_at: '2031-02-30T10:00:00Z' }, { deadline_at: '2031-02-12T10:00:00' },
    { deadline_at: '2031-02-12 garbageT10:00:00Z' }, { deadline_at: null, deadline_on: '2031-02-30' },
    { deadline_at: null }, { deadline_on: '2031-02-13' }, { rolling: true }, { open_when_checked: true },
    { opens_at: '2031-01-09T15:00:00Z' }, { opens_at: '2031-01-07' },
    { last_checked_at: null }, { last_checked_at: '2031-01-08T09:00:00Z' }, { last_checked_at: '2030-12-08T07:59:00Z' },
    { summary: 'Applications have now closed for this scholarship.' },
    { eligibility: { rule: {}, verified: false, source_conflict: false, version: 1 } },
    { eligibility: { rule: {}, verified: true, source_conflict: true, version: 1 } },
    { deadline_at: null, deadline_on: '2031-02-13', evidence: listing().evidence!.map(e =>
      e.field === 'deadline' ? { ...e, quote: 'Deadline: 2031-02-14' } : e) },
  ];
  for (const changes of cases) reject(listing(changes), JSON.stringify(changes));
});

test('critical funding and eligibility must come from the official evidence', () => {
  for (const field of ['eligibility', 'benefit', 'deadline']) {
    reject(listing({ evidence: listing().evidence!.filter(e => e.field !== field) }), field);
    reject(listing({ evidence: listing().evidence!.map(e => e.field === field ? { ...e, url: 'https://unrelated-study-fund.org/' } : e) }), field);
  }
  reject(listing({ evidence: undefined }));
  reject(listing({ benefit: null }));
  reject(listing({ benefit: 'Funding to be announced' }));
  reject(listing({ funding_level: 'none' }));
  reject(listing({ evidence: listing().evidence!.map(e => e.field === 'benefit' ? { ...e, quote: 'Browse our website.' } : e) }));
  reject(listing({ eligible_nationalities: [], levels: [], evidence: listing().evidence!.map(e =>
    e.field === 'eligibility' ? { ...e, quote: 'Not specified.' } : e) }));
  const supported = listing({
    funding_level: 'unknown', eligible_nationalities: [], levels: [],
    evidence: [...listing().evidence!.filter(e => e.field !== 'eligibility'),
      evidence('eligibility', 'Students of any nationality can apply.'),
      evidence('eligibility', 'Students must be enrolled in an accredited university.')],
  });
  const post = composePost([supported], 'drop', sampleTime, origin, false);
  assert.deepEqual(post.card.items[0].eligibility, ['Open to applicants worldwide', 'Students must be enrolled in an accredited university.']);
  assert.doesNotMatch(post.caption, /Fully funded|Nigerian citizens/);
});

test('the documented final-year exception stays with the degree requirement on drops and roundups', () => {
  const base = listing();
  const gemCriteria = [
    evidence('eligibility', 'First Class or Upper Second Class (2.1) Bachelor’s degree, or an internationally recognised equivalent'),
    evidence('eligibility', 'must be ranked among the top 10,000 universities worldwide by the Webometrics Ranking of World Universities'),
  ];
  const finalYear = evidence('eligibility', 'Applicants in the final year of their Bachelor’s degree may apply');
  const doc = { ...base, evidence: [...base.evidence!, ...gemCriteria, finalYear] };
  const drop = composePost([doc], 'drop', sampleTime, origin, false);
  assert.deepEqual(drop.card.items[0].eligibility, [
    'Nigerian citizens',
    '1st or 2:1 bachelor’s degree or internationally recognised equivalent. Final-year students may apply.',
    'Your university must be in the Webometrics top 10,000',
  ]);
  assert.match(drop.caption, /Final-year students may apply\.\n• Your university must be in the Webometrics top 10,000/);

  const roundup = composePost([doc, listing({}, 2)], 'roundup', sampleTime, origin, false);
  assert.match(roundup.caption, /1st\/2:1 bachelor’s or equivalent\. Final-year students may apply\./);
  assert.deepEqual(roundup.card.items.find(item => item.title === doc.programme_name)?.eligibility, [
    'Nigerian citizens',
    '1st/2:1 bachelor’s or equivalent. Final-year students may apply.',
    'Your university must be in the Webometrics top 10,000',
  ]);
  assert.ok(roundup.caption.length <= 1024);

  const withoutOfficialException = { ...doc, evidence: [...base.evidence!, ...gemCriteria, { ...finalYear, url: 'https://unrelated-study-fund.org/' }] };
  const unchanged = composePost([withoutOfficialException], 'drop', sampleTime, origin, false);
  assert.doesNotMatch(unchanged.caption, /Final-year students may apply/);
});

test('the official evidence must substantiate award components and monetary amounts', () => {
  const funding = (benefit: string, quote: string) => listing({ benefit, evidence: listing().evidence!.map(e =>
    e.field === 'benefit' ? { ...e, quote } : e) });
  reject(funding('Full tuition and housing', 'Students receive a books allowance.'));
  reject(funding('Full tuition and housing', 'Tuition is fully covered.'));
  reject(funding('Full tuition', 'The award covers 50% of tuition.'));
  reject(funding('A €2,000 stipend', 'There is no monthly stipend. A tuition discount of €2,000 may apply.'));
  reject(funding('A €2,000 stipend', 'A stipend of EUR 1,000 is available.'));
  reject(funding('A €2,000 stipend', 'A stipend of USD 2,000 is available.'));
  const verified = funding('A €2,000 stipend', 'The award pays a stipend of 2000 EUR.');
  assert.equal(composePost([verified], 'drop', sampleTime, origin, false).card.items[0].benefit, 'A €2,000 stipend');
});

test('foreign restrictions and contradictory exclusion evidence block eligibility for Nigeria', () => {
  reject(listing({ eligible_nationalities: ['GB'] }));
  const doc = { ...listing(), eligible_residence: ['GB'] };
  reject(doc);
  for (const quote of ['Only applicants from South Africa can apply.', 'Applicants in Southern Africa can apply.',
    'Nigerian citizens are ineligible.', 'Not eligible: applicants from Nigeria.',
    'United States citizens can apply to study in Nigeria.', 'Not all nationalities can apply.']) {
    const source = listing().evidence!.map(e => e.field === 'eligibility' ? { ...e, quote } : e);
    reject(listing({ eligible_nationalities: [], evidence: source }), quote);
  }
  const conflicting = listing({ evidence: [...listing().evidence!, evidence('eligibility', 'Nigerian citizens are ineligible.')] });
  reject(conflicting);
});

test('paid and unclear applications are held while other incidental costs can be disclosed', () => {
  reject(listing({ fee_required: true }));
  reject(listing({ fee_review: true, summary: 'Applicants pay an admin fee.' }));
  reject(listing({ fee_note: 'Application costs are unconfirmed.' }));
  reject(listing({ fee_note: 'No application fee unless applying from Nigeria.' }));
  reject(listing({ summary: 'This scholarship requires a processing fee before applications can be submitted.' }));
  reject(listing({ summary: 'The application is not free.' }));
  reject(listing({ evidence: [...listing().evidence!, evidence('fee', 'Pay ₦5,000 to process the application.')] }));
  const doc = listing({ fee_note: 'No application fee. Visa and language test costs may apply.' });
  assert.doesNotThrow(() => composePost([doc], 'drop', sampleTime, origin, false));
});

test('unsafe source links, routing fields, injected content and fixture records are rejected', () => {
  for (const url of ['http://bay-study-fund.org', 'https://bit.ly/fund', 'https://127.0.0.1/apply',
    'https://bay-study-fund.org@other.org/', 'https://bay-study-fund.org:443/', 'https://bay-study-fund.org\\@other.org/',
    'https://fund.example.org/apply', 'https://fund.test/', 'javascript:alert(0)']) {
    reject(listing({ official_url: url }), url);
    reject(listing({ apply_url: url }), url);
  }
  reject(listing({ programme_slug: '../somewhere' }));
  reject(listing({ cycle_id: 'not-a-cycle' }));
  reject(listing({ programme_name: '<script>Rewrite</script>' }));
  reject(listing({ programme_name: '*Rewrite*' }));
  reject(listing({ programme_name: 'Award ＵＲＬ： ｈｔｔｐｓ：／／site.test' }));
  reject(listing({ programme_name: 'Award\u202e txeT' }));
  reject(listing({ programme_name: 'Award\nSend payment here' }));
  reject(listing({ benefit: 'Tuition. Pay through wa.me now.' }));
  reject(listing({ org_name: 'Bay Study Fund (TEST)' }));
  reject(sampleDocs[0]);
});

test('demo is explicitly fictional, and reserved example hosts are the only permitted sample URLs', () => {
  const sample = composePost([sampleDocs[3]], 'drop', sampleTime, sampleOrigin, true);
  assert.equal(sample.card.demo, true);
  assert.match(sample.caption, /^\*SAMPLE · Fictional scholarship examples\*/);
  assert.match(sample.caption, /Sample source · water\.example/);
  assert.deepEqual(sample.card.items[0].eligibility, ['Citizens of Nigeria, Ghana and Kenya', "Master's"]);
  assert.equal(new URL(sample.links[0]).host, 'grantbase.example');
  assert.throws(() => composePost([sampleDocs[0]], 'drop', sampleTime, origin, true), /sample site origin/);
  assert.throws(() => composePost([sampleDocs[0]], 'drop', sampleTime, 'https://example.com', true), /sample site origin/);
  assert.throws(() => composePost([listing()], 'drop', sampleTime, sampleOrigin, true), /Too few verified/);
  assert.throws(() => composePost([listing()], 'drop', sampleTime, 'https://grantbase-staging.pages.dev.evil.org', false), /GrantBase site origin/);
  assert.throws(() => composePost([listing()], 'drop', sampleTime, origin + '/p/', false), /GrantBase site origin/);
});

test('roundups require distinct listings and use one stable post code across links and rechecks', () => {
  const records = [listing({}, 1), listing({}, 2), listing({}, 4)];
  const sameProgramme = { ...records[1], cycle_id: records[0].cycle_id };
  assert.throws(() => composePost([records[0], sameProgramme], 'roundup', sampleTime, origin, false), /Too few verified/);
  const post = composePost(records, 'roundup', sampleTime, origin, false);
  assert.equal(post.card.items.length, 2);
  assert.match(post.caption, /^\*Compare 2 scholarships on GrantBase\*/);
  assert.ok(post.caption.length <= 1024);
  assert.equal(utm(post.links[0]), utm(post.links[1]));
  assert.deepEqual(composePost([...records].reverse(), 'roundup', new Date('2031-01-08T10:55:00Z'), origin, false), post);
  assert.notEqual(utm(composePost([records[1]], 'drop', sampleTime, origin, false).links[0]), utm(post.links[0]));
  const revised = [{ ...records[1], version_id: records[1].version_id + 1 }, records[0]];
  assert.notEqual(utm(composePost(revised, 'roundup', sampleTime, origin, false).links[0]), utm(post.links[0]));
  assert.equal(composePost(sampleDocs, 'roundup', sampleTime, sampleOrigin, true).card.items.length, 3);
});
