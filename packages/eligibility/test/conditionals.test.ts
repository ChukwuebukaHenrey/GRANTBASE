import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, REASON, validateRule, verdict, VERDICT, type Profile, type Rule } from '../src/engine.ts';

const ctx = { today: '2026-12-01' };
const evidence = { url: 'https://example.org/official', quote: 'Criteria', retrieved_at: ctx.today };
const ng: Rule = { kind: 'pred', id: 'ng', pred: { field: 'citizenship', value: ['NG'] }, evidence };
const pref: Rule = { kind: 'pred', id: 'eng', pred: { field: 'field_of_study', value: ['engineering'] }, strength: 'preferred', evidence };
const exp: Rule = { kind: 'pred', id: 'exp2', pred: { field: 'experience_years', op: 'gte', value: [2] }, evidence };
const implies = (a: Rule, b: Rule): Rule => ({ kind: 'if', children: [a, b] });
const check = (rule: Rule, profile: Profile) => verdict({ eligibility: { rule, completeness: 'complete' } }, profile, ctx);

test('LOG-28 a preferred IF condition cannot erase the required consequence or decide it', () => {
  const rule: Rule = { kind: 'all', children: [ng, implies(pref, exp)] };
  for (const field_of_study of [['engineering'], ['law'], undefined]) {
    const result = check(rule, { citizenship: ['NG'], field_of_study, experience_years: 0 });
    assert.equal(result.verdict, VERDICT.CHECK_SOURCE);
    assert.equal(result.status, 'U');
    assert.equal(result.trace.find(t => t.id === 'exp2')?.status, 'F');
    assert.deepEqual(result.needs_source_check, [{ id: 'rule_structure', reason: REASON.UNKNOWN_OP }]);
    assert.deepEqual(result.advantages, field_of_study?.includes('engineering') ? ['eng'] : []);
    assert.deepEqual(result.failed, []);
  }
  assert.equal(check(rule, { citizenship: ['NG'], experience_years: 2 }).verdict, VERDICT.ELIGIBLE_LISTED);
  assert.deepEqual(check(rule, { citizenship: ['GH'], experience_years: 0 }).failed.map(t => t.id), ['ng']);
});

test('LOG-28 a missing IF consequence still allows a false condition to establish the implication', () => {
  const rule = implies(exp, { kind: 'not', children: [pref] });
  assert.equal(check(rule, { experience_years: 2 }).verdict, VERDICT.CHECK_SOURCE);
  assert.equal(check(rule, { experience_years: 0 }).verdict, VERDICT.ELIGIBLE_LISTED);
  assert.deepEqual(check({ kind: 'not', children: [rule] }, { experience_years: 0 }).failed.map(t => t.id), ['exp2']);
  assert.deepEqual(validateRule(rule).map(p => [p.path, p.code, p.severity]),
    [['$.children[1].children[0]', 'preferred_in_negation', 'error']]);
  assert.deepEqual(validateRule(implies(ng, exp)), []);
});

test('LOG-28 IF with a preferred condition cannot rely on an unverified consequence', () => {
  const rule = implies(pref, { ...exp, verified: false });
  const profile = { experience_years: 2 };
  assert.equal(evaluate(rule, profile, ctx).status, 'T');
  assert.equal(evaluate(rule, profile, ctx, [], { strictUnverified: true }).status, 'U');
  assert.equal(check(rule, profile).verdict, VERDICT.CHECK_SOURCE);
  assert.equal(check({ kind: 'not', children: [rule] }, profile).verdict, VERDICT.CHECK_SOURCE);
});

test('LOG-28 nested IF retains its required operand, even when the other side is entirely preferred', () => {
  const preferences = implies(pref, { ...pref, id: 'other' });
  const rule = implies(ng, implies(preferences, exp));
  assert.equal(check(rule, { citizenship: ['NG'], experience_years: 0 }).verdict, VERDICT.CHECK_SOURCE);
  assert.equal(check(rule, { citizenship: ['GH'], experience_years: 0 }).verdict, VERDICT.ELIGIBLE_LISTED);
  assert.equal(check(preferences, {}).verdict, VERDICT.CHECK_SOURCE);
});

test('LOG-28 malformed IF operands cannot be discarded as preferences', () => {
  for (const children of [[null, pref], [pref, null], [null, null], [pref], [pref, pref, pref]]) {
    const malformed = { kind: 'if', children } as unknown as Rule;
    const rule: Rule = { kind: 'all', children: [ng, malformed] };
    assert.equal(check(rule, { citizenship: ['NG'] }).verdict, VERDICT.CHECK_SOURCE);
  }
});
