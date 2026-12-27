import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REASON, VERDICT, validateRule, verdict, type Pred, type Profile, type Rule } from '../src/engine.ts';
import { fitView } from '../src/ui.ts';

const today = '2026-12-01';
const rule = (pred: Pred): Rule => ({
  kind: 'pred', id: 'study', pred, verified: true,
  evidence: { url: 'https://example.org/terms', quote: 'Study requirements', retrieved_at: today },
});
const check = (pred: Pred, profile: Profile) => verdict(
  { eligibility: { rule: rule(pred), completeness: 'complete' } }, profile, { today },
);

test('enrolment comparisons trim and fold case but keep distinct statuses separate', () => {
  const allowed: Pred = { field: 'enrolment_status', value: [' Undergraduate ', 'Postgraduate'] };
  assert.deepEqual(validateRule(rule(allowed)), []);
  for (const enrolment_status of ['undergraduate', 'UNDERGRADUATE', '  postgraduate ']) {
    assert.equal(check(allowed, { enrolment_status }).verdict, VERDICT.ELIGIBLE_LISTED);
  }
  assert.equal(check(allowed, { enrolment_status: 'graduate' }).verdict, VERDICT.NOT_ELIGIBLE);
  assert.equal(check(allowed, { level: '200L' }).trace[0].reason, REASON.MISSING_PROFILE);
});

test('an unrecognised enrolment requirement needs a source check, an unknown profile needs clarification', () => {
  for (const value of [['  '], ['undergraduate', 'other'], ['undergradute']]) {
    const pred: Pred = { field: 'enrolment_status', value };
    const result = check(pred, { enrolment_status: 'undergraduate' });
    assert.ok(validateRule(rule(pred)).some(p => p.code === 'unknown_value' && p.severity === 'error'));
    assert.equal(result.verdict, VERDICT.CHECK_SOURCE);
    assert.equal(result.trace[0].reason, REASON.UNKNOWN_OP);
  }
  const unknown = check({ field: 'enrolment_status', value: ['graduate'] }, { enrolment_status: 'other' });
  assert.equal(unknown.status, 'U');
  assert.deepEqual(unknown.ask_user_for, ['enrolment_status']);
  assert.deepEqual(unknown.failed, []);
});

test('graduate status and overlapping stages need confirmation for both inclusion and exclusion', () => {
  for (const stage of ['nysc', 'masters', 'phd', 'postdoc']) {
    for (const [criterion, level] of [['graduate', stage], [stage, 'graduate']]) {
      for (const quantifier of ['any', 'none'] as const) {
        const pred: Pred = { field: 'level', value: ['200L', criterion], quantifier };
        const result = check(pred, { level });
        assert.equal(result.verdict, VERDICT.CHECK_SOURCE);
        assert.equal(result.trace[0].reason, REASON.EQUIVALENCE);
        assert.deepEqual(result.failed, []);
        const view = fitView({ rule: rule(pred), verified: true, source_conflict: false, version: 1 }, 'complete', { level }, today);
        assert.equal(view.badge, 'Check the official page');
        assert.deepEqual(view.reasons, []);
      }
    }
  }
});

test('explicitly stated study levels and clear mismatches remain decisive', () => {
  const pred: Pred = { field: 'level', value: ['graduate', 'nysc'] };
  assert.equal(check(pred, { level: 'nysc' }).status, 'T');
  assert.equal(check({ ...pred, quantifier: 'none' }, { level: 'nysc' }).status, 'F');
  assert.equal(check(pred, { level: '300L' }).status, 'F');
  assert.equal(check({ field: 'level', value: ['phd'] }, { level: 'nysc' }).status, 'F');
});
