import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCitizenship, profileCountryCode } from '../src/countries.ts';
import { evaluate, REASON, validateRule, type Profile, type Rule } from '../src/engine.ts';

const countryRule = (field: 'citizenship' | 'residence_country', value: string[], quantifier: 'any' | 'none' = 'any'): Rule => ({
  kind: 'pred', id: 'country', verified: true, evidence: { url: 'https://example.org', quote: 'Country requirement', retrieved_at: '2026-12-01' },
  pred: { field, value, quantifier },
});
const check = (rule: Rule, profile: Profile) => evaluate(rule, profile, { today: '2026-12-01' }).trace[0];

test('profile entry normalises English names and codes, deduplicates and rejects unresolved entries', () => {
  assert.deepEqual(parseCitizenship(' Nigeria, nG, Ghana, gb '), ['NG', 'GH', 'GB']);
  assert.deepEqual(parseCitizenship('  '), []);
  for (const entry of ['NGA', 'ZZ', 'Korea', 'Congo', 'NG, Unknown', 'NG,']) assert.equal(parseCitizenship(entry), null);
  for (const entry of [null, {}, 1, ['NG']]) assert.equal(profileCountryCode(entry), null);
});

test('country rules require assigned uppercase alpha-2 codes for every entry and both quantifiers', () => {
  for (const field of ['citizenship', 'residence_country'] as const) {
    for (const q of ['any', 'none'] as const) {
      for (const invalid of ['ng', 'NGA', 'Nigeria', 'ZZ', 'EU', 'UK']) {
        const rule = countryRule(field, ['NG', invalid], q);
        assert.ok(validateRule(rule).some(problem => problem.code === 'unknown_value'));
        const trace = check(rule, { citizenship: ['NG'], residence_country: 'Nigeria' });
        assert.equal(trace.status, 'U');
        assert.equal(trace.reason, REASON.UNKNOWN_OP);
      }
    }
  }
});

test('known citizenship decides membership, unresolved entries keep a non-match uncertain', () => {
  const allowed = countryRule('citizenship', ['GH', 'NG']);
  const excluded = countryRule('citizenship', ['GH', 'NG'], 'none');
  for (const [rule, hit, miss] of [[allowed, 'T', 'F'], [excluded, 'F', 'T']] as const) {
    assert.equal(check(rule, { citizenship: ['Korea', 'NIGERIA'] }).status, hit);
    assert.equal(check(rule, { citizenship: ['France', 'GB'] }).status, miss);
    const unresolved = check(rule, { citizenship: ['Korea', 'GB'] });
    assert.equal(unresolved.status, 'U');
    assert.equal(unresolved.reason, REASON.PARTIAL_PROFILE);
    assert.equal(check(rule, { residence_country: 'NG' }).reason, REASON.MISSING_PROFILE);
  }
});

test('residence uses its own single country, including legacy names', () => {
  const rule = countryRule('residence_country', ['NG']);
  assert.equal(check(rule, { citizenship: ['NG'], residence_country: 'Ghana' }).status, 'F');
  assert.equal(check(rule, { residence_country: 'nigeria' }).status, 'T');
  assert.equal(check(rule, { citizenship: ['Nigeria'] }).status, 'U');
  assert.equal(check(rule, { residence_country: ['NG', 'GH'] as unknown as string }).status, 'U');
});
