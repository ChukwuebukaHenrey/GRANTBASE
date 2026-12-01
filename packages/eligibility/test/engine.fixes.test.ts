// Regression tests for audit findings LOG-06..LOG-10 (GB-F-014), validateRule, WAT dates and the shared vocabulary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verdict, evaluate, validateRule, todayWAT, VERDICT, REASON, type Rule, type Pred, type Profile, type EligibilityInput } from '../src/engine.ts';
import { fitView } from '../src/ui.ts';
import { DISCIPLINE_CODES, STUDY_LEVEL_CODES, NG_STATE_CODES, EDU_LEVELS } from '../src/vocab.ts';

type PredRule = Extract<Rule, { kind: 'pred' }>;
const ctx = { today: '2026-12-01' };
const ev = { url: 'https://example.org/o', quote: 'q', retrieved_at: '2026-12-01' };
const P = (id: string, pred: Pred, extra: Partial<PredRule> = {}): PredRule => ({ kind: 'pred', id, label: id, pred, evidence: ev, verified: true, ...extra });
const opp = (rule: Rule, completeness: 'complete' | 'partial' | 'none' = 'complete'): EligibilityInput => ({ eligibility: { rule, completeness } });
const V = VERDICT;
const NG = P('ng', { field: 'citizenship', value: ['NG'] });

// ---------- shared vocabulary equals the DB seed ----------
const sql = readFileSync(new URL('../../../db/migrations/0004_seed_taxonomy.sql', import.meta.url), 'utf8');
const codesIn = (table: string): string[] => {
  const start = sql.indexOf('insert into public.' + table);
  const block = sql.slice(start, sql.indexOf('on conflict', start));
  return [...block.matchAll(/\('([A-Za-z0-9_]+)'/g)].map((m) => m[1]);
};
test('V-TAX vocabulary lists equal the codes seeded in 0004_seed_taxonomy.sql', () => {
  assert.deepEqual([...DISCIPLINE_CODES], codesIn('discipline'));
  assert.deepEqual([...STUDY_LEVEL_CODES], codesIn('study_level'));
  assert.deepEqual([...NG_STATE_CODES], codesIn('ng_state'));
});
test('V-EDU every study_level code that names a qualification is understood by education_level', () => {
  for (const code of ['secondary', 'masters', 'phd']) {
    const r = verdict(opp(P('e', { field: 'education_level', value: code })), { highest_credential: { type: 'doctorate' } }, ctx);
    assert.equal(r.verdict, V.ELIGIBLE_LISTED, code);
  }
  assert.ok(EDU_LEVELS.masters > EDU_LEVELS.bachelor);
});

// ---------- LOG-06: lookup misses are U ----------
const one = (pred: Pred, profile: Profile) => verdict(opp(P('x', pred)), profile, ctx);
test('R3-06 unknown values, operators, grade notation and credentials give U with a reason, never F', () => {
  const cases: Array<[Pred, Profile]> = [
    [{ field: 'education_level', value: 'wizard' }, { highest_credential: { type: 'bachelor' } }],
    [{ field: 'education_level', value: 'bachelor' }, { highest_credential: { type: 'mbbs' } }],
    [{ field: 'grade_class', value: '2:1' }, { grade: { class: 'first' } }],
    [{ field: 'grade_class', value: 'first' }, { grade: { class: '2:1' } }],
    [{ field: 'age', op: 'eq' as never, value: [20] }, { date_of_birth: '2000-01-01' }],
    [{ field: 'age', op: 'between', value: [18], as_of: '2027-01-01' }, { date_of_birth: '2000-01-01' }],
    [{ field: 'state_of_origin', value: ['Lagos'] }, { state_of_origin: 'LA' }],
    [{ field: 'field_of_study', value: ['medicine'] }, { field_of_study: ['law'] }],
    [{ field: 'level', value: ['200L', '400L'] }, { level: 'final_year' }],
    [{ field: 'age', op: 'lte', value: [30], as_of: 'soon' }, { date_of_birth: '2000-01-01' }],
    [{ field: 'age', op: 'lte', value: [30], as_of: '2027-01-01' }, { date_of_birth: 'yesterday' }],
  ];
  for (const [pred, profile] of cases) {
    const r = one(pred, profile);
    assert.notEqual(r.verdict, V.NOT_ELIGIBLE, JSON.stringify(pred));
    assert.notEqual(r.verdict, V.ELIGIBLE_LISTED, JSON.stringify(pred));
    assert.equal(r.status, 'U');
    assert.ok(r.trace[0].reason, JSON.stringify(pred));
  }
});
test('R3-06 PGD, masters and final_year are decided correctly', () => {
  assert.equal(one({ field: 'education_level', value: 'pgd' }, { highest_credential: { type: 'pgd' } }).verdict, V.ELIGIBLE_LISTED);
  assert.equal(one({ field: 'education_level', value: 'masters' }, { highest_credential: { type: 'bachelor' } }).verdict, V.NOT_ELIGIBLE);
  assert.equal(one({ field: 'level', value: ['final_year', '200L'] }, { level: 'final_year' }).verdict, V.ELIGIBLE_LISTED);
  assert.equal(one({ field: 'level', value: ['graduate'] }, { level: '200L' }).verdict, V.NOT_ELIGIBLE);
  assert.equal(one({ field: 'level', value: ['any'] }, { level: '200L' }).verdict, V.ELIGIBLE_LISTED);
});
test('R3-06 structural problems never throw and give "check the official page"', () => {
  const bad: unknown[] = [{ kind: 'xor', children: [NG] }, { kind: 'all', children: [] }, { kind: 'not', children: [] }, { kind: 'if', children: [NG] },
    { kind: 'pred', id: 'z' }, { kind: 'pred', id: 'z', pred: { field: 'gender' } }, null, 'x', { kind: 'all' }];
  for (const rule of bad) {
    const r = verdict(opp(rule as Rule), { citizenship: ['NG'] }, ctx);
    assert.equal(r.verdict, V.CHECK_SOURCE, JSON.stringify(rule));
  }
});
test('R3-06 any valid licence record satisfies a licence rule; unknown expiry asks', () => {
  const rule = P('l', { field: 'licence_valid_on', value: 'M', as_of: '2027-01-15' });
  assert.equal(verdict(opp(rule), { licence_records: [{ type: 'M', expires: '2025-01-01' }, { type: 'M', expires: '2028-01-01' }] }, ctx).verdict, V.ELIGIBLE_LISTED);
  assert.equal(verdict(opp(rule), { licence_records: [{ type: 'M' }] }, ctx).verdict, V.NO_BLOCKERS);
});

// ---------- LOG-07: preferred ----------
test('R3-07 preferred leaves are neutral under NOT, ANY and IF; shown only as advantages', () => {
  const pref = P('pref', { field: 'field_of_study', value: ['engineering'] }, { strength: 'preferred' });
  const prof = { citizenship: ['NG'], field_of_study: ['engineering'] };
  assert.equal(verdict(opp({ kind: 'all', children: [NG, { kind: 'not', children: [pref] }] }), prof, ctx).verdict, V.ELIGIBLE_LISTED);
  assert.equal(verdict(opp({ kind: 'any', children: [P('gh', { field: 'citizenship', value: ['GH'] }), pref] }), prof, ctx).verdict, V.NOT_ELIGIBLE);
  const adv = verdict(opp({ kind: 'all', children: [NG, pref] }), prof, ctx);
  assert.deepEqual(adv.advantages, ['pref']);
  assert.equal(verdict(opp(pref), prof, ctx).verdict, V.CHECK_SOURCE);   // nothing required listed: never "meets"
});

// ---------- LOG-08: age reference date ----------
test('R3-08 age uses the rule as_of, else the cycle deadline, else today (WAT)', () => {
  const rule = P('u25', { field: 'age', op: 'lt', value: [25] });
  const prof: Profile = { date_of_birth: '2002-01-10' };
  assert.equal(verdict(opp(rule), prof, { today: '2026-12-01' }).verdict, V.ELIGIBLE_LISTED);                           // 24 today
  assert.equal(verdict(opp(rule), prof, { today: '2026-12-01', as_of: '2027-02-12' }).verdict, V.NOT_ELIGIBLE);          // 25 at deadline
  assert.equal(verdict(opp(rule), prof, { today: '2026-12-01', as_of: '2027-02-12T22:59:00Z' }).verdict, V.NOT_ELIGIBLE);
  const own = P('u25', { field: 'age', op: 'lt', value: [25], as_of: '2026-06-01' });
  assert.equal(verdict(opp(own), prof, { today: '2030-01-01', as_of: '2030-01-01' }).verdict, V.ELIGIBLE_LISTED);        // rule as_of wins
});
test('R3-08 todayWAT is the Lagos calendar date, not the UTC date', () => {
  assert.equal(todayWAT('2026-12-01T23:30:00Z'), '2026-12-02');
  assert.equal(todayWAT('2026-12-01T22:59:59Z'), '2026-12-01');
  assert.equal(todayWAT(new Date('2027-01-01T23:00:00Z')), '2027-01-02');
});

// ---------- LOG-09 / LOG-10 ----------
test('R3-09 a match that rests on an unverified leaf is "check the official page", not "meets"', () => {
  const rule: Rule = { kind: 'all', children: [NG, P('lvl', { field: 'level', value: ['200L'] }, { verified: false })] };
  const r = verdict(opp(rule), { citizenship: ['NG'], level: '200L' }, ctx);
  assert.equal(r.verdict, V.CHECK_SOURCE);
  assert.deepEqual(r.failed, []);
});
const snap = (rule: Rule) => ({ rule, verified: true, source_conflict: false, version: 1 });
test('R3-10 reasons list only the leaves that made the rule false, and only for "doesn\'t match"', () => {
  const notUk: Rule = { kind: 'all', children: [NG, { kind: 'not', children: [P('res_gb', { field: 'residence_country', value: ['GB'] }, { label: 'Not resident in the UK' })] }] };
  assert.deepEqual(fitView(snap(notUk), 'complete', { citizenship: ['NG'], residence_country: 'GB' }, '2026-12-01').reasons, ['Not resident in the UK']);
  assert.deepEqual(fitView(snap(notUk), 'complete', { citizenship: ['GH'], residence_country: 'NG' }, '2026-12-01').reasons, ['ng']);
  const alt: Rule = { kind: 'any', children: [P('degree', { field: 'education_level', value: 'bachelor' }), P('exp3', { field: 'experience_years', op: 'gte', value: [3] })] };
  const ok = fitView(snap(alt), 'complete', { highest_credential: { type: 'secondary' }, experience_years: 4 }, '2026-12-01');
  assert.deepEqual(ok.reasons, []); assert.equal(ok.tone, 'ok');
  // unknowns are asked, not listed as failures
  const unk = fitView(snap(NG), 'complete', {}, '2026-12-01');
  assert.deepEqual(unk.reasons, []); assert.equal(unk.ask.length, 1);
  // IF: failing consequent named, satisfied antecedent named too, but not unrelated leaves
  const cond: Rule = { kind: 'if', children: [P('host', { field: 'state_of_origin', value: ['RI'] }), P('lvl', { field: 'level', value: ['200L'] })] };
  assert.deepEqual(verdict(opp(cond), { state_of_origin: 'RI', level: '400L' }, ctx).failed.map((f) => f.id).sort(), ['host', 'lvl']);
});
test('R3-10 fitView passes the cycle deadline to the age rule', () => {
  const rule = P('u25', { field: 'age', op: 'lt', value: [25] });
  const prof = { date_of_birth: '2002-01-10' };
  assert.equal(fitView(snap(rule), 'complete', prof, '2026-12-01').tone, 'ok');
  assert.equal(fitView(snap(rule), 'complete', prof, '2026-12-01', '2027-02-12T22:59:00Z').tone, 'danger');
});

// ---------- validateRule ----------
const codes = (r: unknown) => validateRule(r).map((p) => p.code);
test('R3-V validateRule accepts a good rule and reports structured problems for bad ones', () => {
  const good: Rule = { kind: 'all', children: [NG, P('lvl', { field: 'level', value: ['200L'] }), P('a', { field: 'age', op: 'lte', value: [30], as_of: '2027-01-01' })] };
  assert.deepEqual(validateRule(good), []);
  assert.deepEqual(codes({ kind: 'all', children: [] }), ['empty_group']);
  assert.ok(codes({ kind: 'xor', children: [] }).includes('unknown_kind'));
  assert.ok(codes(P('g', { field: 'gender' as never, value: ['x'] } as never)).includes('unknown_field'));
  assert.ok(codes(P('g', { field: 'age', op: 'eq' as never, value: [1] })).includes('unknown_op'));
  assert.ok(codes(P('g', { field: 'age', op: 'between', value: [1], as_of: '2027-01-01' })).includes('bad_value'));
  assert.ok(codes(P('g', { field: 'age', op: 'gte', value: [1], as_of: 'soon' })).includes('bad_date'));
  assert.ok(codes(P('g', { field: 'level', value: ['400level'] })).includes('unknown_value'));
  assert.ok(codes(P('g', { field: 'education_level', value: 'wizard' })).includes('unknown_value'));
  assert.ok(codes(P('g', { field: 'grade_class', value: '2:1' })).includes('unknown_value'));
  assert.ok(codes({ ...P('g', { field: 'team' }), evidence: undefined }).includes('missing_evidence'));
  assert.deepEqual(codes({ ...P('g', { field: 'team' }), evidence: undefined, verified: false }), []);
  assert.ok(codes({ kind: 'all', children: [NG, NG] }).includes('duplicate_id'));
  assert.ok(codes({ kind: 'not', children: [NG, NG] }).includes('bad_arity'));
  assert.ok(codes({ kind: 'all', children: [P('p', { field: 'team' }, { strength: 'preferred' })] }).includes('no_required_criteria'));
  const warn = validateRule({ kind: 'all', children: [NG, { kind: 'not', children: [P('p', { field: 'team' }, { strength: 'preferred' })] }, P('a', { field: 'age', op: 'lte', value: [30] })] });
  assert.deepEqual(warn.map((w) => [w.code, w.severity]).sort(), [['age_without_as_of', 'warning'], ['preferred_in_negation', 'warning']]);
  for (const junk of [null, undefined, 5, 'x', [], { kind: 'pred' }]) assert.doesNotThrow(() => validateRule(junk));
});
test('R3-V a rule that validates with no errors never makes the engine return an unsupported_rule leaf', () => {
  const good: Rule = { kind: 'all', children: [NG, P('e', { field: 'education_level', value: 'masters' }), P('g', { field: 'grade_class', value: 'first' })] };
  assert.deepEqual(validateRule(good), []);
  const r = evaluate(good, { citizenship: ['NG'], highest_credential: { type: 'phd' }, grade: { class: 'first' } }, ctx);
  assert.equal(r.status, 'T');
  assert.ok(r.trace.every((t) => t.reason !== REASON.UNKNOWN_OP));
});
