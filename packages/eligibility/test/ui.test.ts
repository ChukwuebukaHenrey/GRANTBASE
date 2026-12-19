import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitView, inputFromSnapshot, VERDICT_COPY } from '../src/ui.ts';
import type { Rule } from '../src/engine.ts';

const rule: Rule = { kind: 'all', children: [{ kind: 'pred', id: 'ng', label: 'Nigerian citizen', pred: { field: 'citizenship', value: ['NG'] }, verified: true }] };

test('U-01 an unverified (single-encoder) rule never produces a verdict other than check the official page', () => {
  const v = fitView({ rule, verified: false, source_conflict: false, version: 1 }, 'complete', { citizenship: ['NG'] }, '2027-01-01');
  assert.equal(v.badge, VERDICT_COPY.check_official_page.badge);
  assert.deepEqual(inputFromSnapshot(null, 'complete'), {});
});
test('U-02 no verdict copy promises eligibility', () => {
  for (const c of Object.values(VERDICT_COPY)) assert.doesNotMatch(c.badge + c.line, /\b(you are eligible|guaranteed|you will (get|win))\b/i);
  for (const k of ['meets_listed_criteria', 'no_blockers_found']) assert.match(VERDICT_COPY[k].line, /official page/);
});
test('U-03 source conflict wins over a matching profile', () => {
  const v = fitView({ rule, verified: true, source_conflict: true, version: 1 }, 'complete', { citizenship: ['NG'] }, '2027-01-01');
  assert.equal(v.tone, 'urgent');
});
test('U-04 a verified rule gives the real verdict and names the failed requirement', () => {
  const s = { rule, verified: true, source_conflict: false, version: 1 };
  assert.equal(fitView(s, 'complete', { citizenship: ['NG'] }, '2027-01-01').tone, 'ok');
  const no = fitView(s, 'complete', { citizenship: ['GH'] }, '2027-01-01');
  assert.equal(no.tone, 'danger'); assert.deepEqual(no.reasons, ['Nigerian citizen']);
  assert.deepEqual(fitView(s, 'complete', {}, '2027-01-01').ask.length, 1);
});
test('U-05 missing profile information requests a field before giving reassurance', () => {
  const s = { rule, verified: true, source_conflict: false, version: 1 };
  const result = fitView(s, 'partial', {}, '2027-01-01');
  assert.equal(result.badge, 'More information needed');
  assert.deepEqual(result.ask, ['Citizenship']);
});
