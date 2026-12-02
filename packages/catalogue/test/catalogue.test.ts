import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify, formatDeadline, daysLeft, countdownLabel, riskScore, disciplineVisible, editDistance } from '../src/index.ts';

test('slugify produces DB-valid slugs', () => {
  assert.equal(slugify('NNPC/TotalEnergies Undergraduate Scholarship 2027!'), 'nnpc-totalenergies-undergraduate-scholarship-2027');
  assert.equal(slugify('Café & Law — Moot'), 'cafe-and-law-moot');
  assert.match(slugify('x'.repeat(200)), /^[a-z0-9]+(-[a-z0-9]+)*$/);
});
test('deadlines display in WAT regardless of stored timezone', () => {
  assert.equal(formatDeadline('2027-02-12T22:59:00Z'), 'Fri 12 Feb 2027, 23:59 WAT');
  assert.equal(formatDeadline('2027-02-12T23:30:00Z'), 'Sat 13 Feb 2027, 00:30 WAT');   // UTC late evening is next day in Lagos
});
test('days left and countdown use Lagos calendar days', () => {
  assert.equal(daysLeft('2027-02-12T22:59:00Z', '2027-02-12T08:00:00Z'), 0);
  assert.equal(countdownLabel('2027-02-12T22:59:00Z', '2027-02-12T08:00:00Z'), 'Closes today');
  assert.equal(countdownLabel('2027-02-13T22:59:00Z', '2027-02-12T08:00:00Z'), 'Closes tomorrow');
  assert.equal(countdownLabel('2027-02-01T00:00:00Z', '2027-02-12T08:00:00Z'), 'Closed');
  assert.equal(countdownLabel(null, '2027-02-12T08:00:00Z', true), 'Rolling');
  assert.equal(countdownLabel(null, '2027-02-12T08:00:00Z'), 'Deadline not announced');   // QA-03
  assert.equal(countdownLabel('2027-02-17T22:59:00Z', '2027-02-12T08:00:00Z'), 'Closes in 5 days');   // QA-02
  assert.equal(countdownLabel('2027-02-17T22:59:00Z', '2027-02-12T08:00:00Z', true), 'Closes in 5 days');
});
test('risk: fee request quarantines', () => {
  const r = riskScore({ text: 'Successful applicants must pay a processing fee of N5,000', official_url: 'https://example.org/x', org_domain: 'example.org' });
  assert.equal(r.action, 'quarantine');
});
test('risk: lookalike funder domain quarantines', () => {
  assert.ok(editDistance('mastercardfdn.com', 'mastercardfdn.org') <= 3);
  const r = riskScore({ text: '', official_url: 'https://mastercadfdn.org/apply', known_funder_domains: ['mastercardfdn.org'] });
  assert.equal(r.action, 'quarantine');
});
test('risk: government claim without .gov.ng and shortener', () => {
  const r = riskScore({ text: 'Federal Government scholarship', official_url: 'https://bit.ly/abc', claims_government: true });
  assert.ok(r.score >= 60 && r.action === 'quarantine');
});
test('risk: clean official API listing is normal', () => {
  const r = riskScore({ text: 'Open to Nigerian citizens', official_url: 'https://example.org/x', org_domain: 'example.org', source_is_official_api: true });
  assert.equal(r.action, 'normal'); assert.equal(r.score, 0);
});
test('discipline visibility rule', () => {
  assert.equal(disciplineVisible(15, 3), true); assert.equal(disciplineVisible(14, 9), false); assert.equal(disciplineVisible(40, 2), false);
});

import { browse, type PublicDoc } from '../src/index.ts';
const doc = (o: Partial<PublicDoc>): PublicDoc => ({ cycle_id: 'c', programme_slug: 's', programme_name: 'N', type: 'scholarship', disciplines: ['engineering'],
  summary: '', org_name: null, label: 'l', deadline_at: null, rolling: false, opens_at: null, benefit: null, funding_level: null, fee_required: false,
  fee_note: null, levels: [], eligible_states: [], eligible_nationalities: ['NG'], participation_mode: null, official_url: 'https://x', apply_url: null,
  last_checked_at: null, status: 'published', version_id: 1, ...o });
test('B-01 browse hides closed, applies filters, treats empty lists as open to all', () => {
  const now = '2027-01-01T00:00:00Z';
  const docs = [doc({ cycle_id: 'a', deadline_at: '2027-01-05T22:59:00Z', levels: ['300L'] }), doc({ cycle_id: 'b', status: 'closed' }),
    doc({ cycle_id: 'c', deadline_at: '2027-03-01T00:00:00Z', fee_required: true }), doc({ cycle_id: 'd', rolling: true, disciplines: ['general'] }),
    doc({ cycle_id: 'e', deadline_at: '2027-01-03T00:00:00Z', eligible_states: ['IM'], disciplines: ['law'] })];
  assert.deepEqual(browse(docs, {}, now).map((d) => d.cycle_id), ['e', 'a', 'c', 'd']);
  assert.deepEqual(browse(docs, { closing: 'week' }, now).map((d) => d.cycle_id), ['e', 'a']);
  assert.deepEqual(browse(docs, { level: '200L' }, now).map((d) => d.cycle_id), ['e', 'c', 'd']);
  assert.deepEqual(browse(docs, { discipline: 'engineering', noFee: true }, now).map((d) => d.cycle_id), ['a', 'd']);
  assert.deepEqual(browse(docs, { state: 'LA' }, now).map((d) => d.cycle_id), ['a', 'c', 'd']);
  assert.equal(browse(docs, { includeClosed: true }, now).length, 5);
});

import { TYPE_LABEL } from '../src/index.ts';
import { readFileSync } from 'node:fs';
test('C-TAX type labels cover exactly the opp_type codes seeded in the database', () => {
  const sql = readFileSync(new URL('../../../db/migrations/0004_seed_taxonomy.sql', import.meta.url), 'utf8');
  const block = sql.slice(sql.indexOf('insert into public.opp_type'), sql.indexOf(';', sql.indexOf('insert into public.opp_type')));
  const codes = [...block.matchAll(/\('([a-z_]+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(Object.keys(TYPE_LABEL).sort(), codes);
});
