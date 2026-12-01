// Team G2 business-logic audit: eligibility engine repro tests. NOT wired into CI.
// Run: node --test audit/repro/logic/eligibility.repro.test.ts
//
// Every expectation below was written from the SPEC TEXT (docs/06-eligibility.md, docs/05-screens.md,
// docs/08-taxonomy.md, the founder invariants), not from the code. Convention:
//   - a test named LOG-nn ... that FAILS = the finding is CONFIRMED (observed behaviour differs from spec);
//   - a test named SOUND ... that PASSES = the rule was checked independently and holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verdict, evaluate, VERDICT, type Rule, type Pred, type Profile, type EligibilityInput } from '../../../packages/eligibility/src/engine.ts';
import { fitView } from '../../../packages/eligibility/src/ui.ts';

type PredRule = Extract<Rule, { kind: 'pred' }>;
const ctx = { today: '2026-12-01' };
const ev = { url: 'https://example.org/official', quote: 'quoted sentence', retrieved_at: '2026-12-01' };
const P = (id: string, pred: Pred, extra: Partial<PredRule> = {}): PredRule =>
  ({ kind: 'pred', id, label: id, pred, evidence: ev, verified: true, ...extra });
const opp = (rule: Rule, completeness: 'complete' | 'partial' | 'none' = 'complete'): EligibilityInput => ({ eligibility: { rule, completeness } });
const V = VERDICT;
const NG = P('ng', { field: 'citizenship', value: ['NG'] });

// ------------------------------------------------------------------ LOG-07 preferred criteria change the outcome
// Spec 06 "Preferred criteria: Never block; reported as advantages (AT-14)". A preferred criterion is therefore
// neutral: removing it must not change the verdict. Oracle: verdict(rule) === verdict(rule with the preferred leaf removed).
test('LOG-07a NOT over a preferred criterion must not block anyone', () => {
  const pref = P('pref_eng', { field: 'field_of_study', value: ['engineering'] }, { strength: 'preferred' });
  const rule: Rule = { kind: 'all', children: [NG, { kind: 'not', children: [pref] }] };
  const r = verdict(opp(rule), { citizenship: ['NG'], field_of_study: ['law'] }, ctx);
  // expected: preferred is neutral -> same as all(NG) -> meets_listed_criteria
  assert.notEqual(r.verdict, V.NOT_ELIGIBLE, `OBSERVED verdict=${r.verdict}, failed=[${r.failed.map((f) => f.id)}] (a "Doesn't match" with no stated reason)`);
});
test('LOG-07b a preferred criterion inside ANY must not satisfy a required alternative', () => {
  // "Must be a Ghanaian citizen; engineering students preferred" mis-nested by an editor as any(GH, preferred eng).
  const rule: Rule = { kind: 'any', children: [P('gh', { field: 'citizenship', value: ['GH'] }),
    P('pref_eng', { field: 'field_of_study', value: ['engineering'] }, { strength: 'preferred' })] };
  const r = verdict(opp(rule), { citizenship: ['NG'], field_of_study: ['law'] }, ctx);
  // expected: with the preferred leaf removed the rule is any(GH) -> NG citizen does not match -> not_eligible
  assert.equal(r.verdict, V.NOT_ELIGIBLE, `OBSERVED verdict=${r.verdict}: a NON-matching preferred leaf is treated as T and makes ANY true`);
});

// ------------------------------------------------------------------ LOG-06 unknown vocabulary becomes a definite "not eligible"
// Invariant 3 + spec 06 principle 2: "U (can't tell)" whenever the engine cannot decide; REASON.UNKNOWN_OP exists for
// unsupported rules. A value the engine has no mapping for is "can't tell", never "definitely not met".
test('LOG-06a education_level using the taxonomy code "masters" (docs/08 study_level) -> must not be not_eligible', () => {
  const rule = P('msc', { field: 'education_level', value: 'masters' });   // study_level code in 0004_seed_taxonomy.sql
  const r = verdict(opp(rule), { highest_credential: { type: 'doctorate' } }, ctx);   // a PhD holder
  assert.notEqual(r.verdict, V.NOT_ELIGIBLE, `OBSERVED ${r.verdict}: LEVELS has "master", taxonomy has "masters" -> everyone fails`);
});
test('LOG-06b an unmapped credential (e.g. MBBS, LLB, B.Eng) must not be not_eligible for a bachelor requirement', () => {
  const r = verdict(opp(P('bsc', { field: 'education_level', value: 'bachelor' })), { highest_credential: { type: 'mbbs' } }, ctx);
  assert.notEqual(r.verdict, V.NOT_ELIGIBLE, `OBSERVED ${r.verdict}: unknown credential type scored as level 0`);
});
test('LOG-06c PGD holder meets a "PGD required" rule', () => {
  const r = verdict(opp(P('pgd', { field: 'education_level', value: 'pgd' })), { highest_credential: { type: 'pgd' } }, ctx);
  assert.equal(r.verdict, V.ELIGIBLE_LISTED, `OBSERVED ${r.verdict}: equivalence maps pgd (4.5) DOWN to bachelor (4) before comparing`);
});
test('LOG-06d grade class written as "2:1" (common Nigerian notation) must not fail a first-class holder', () => {
  const r = verdict(opp(P('g', { field: 'grade_class', value: '2:1' })), { grade: { class: 'first' } }, ctx);
  assert.notEqual(r.verdict, V.NOT_ELIGIBLE, `OBSERVED ${r.verdict}: CLASS_RANK["2:1"] is undefined -> comparison false -> F`);
});
test('LOG-06e unsupported comparison operator must give U, not F', () => {
  const rule = P('exp', { field: 'experience_years', op: 'eq' as never, value: [2] });
  const r = verdict(opp(rule), { experience_years: 2 }, ctx);
  assert.notEqual(r.verdict, V.NOT_ELIGIBLE, `OBSERVED ${r.verdict}: unknown op falls through to "between" with v[1] undefined`);
});
test('LOG-06f "between" with a single bound must give U, not F', () => {
  const r = verdict(opp(P('age', { field: 'age', op: 'between', value: [18], as_of: '2027-01-01' })), { date_of_birth: '2000-01-01' }, ctx);
  assert.notEqual(r.verdict, V.NOT_ELIGIBLE, `OBSERVED ${r.verdict}`);
});
test('LOG-06g an unsupported predicate field must give "check the official page", not crash the panel', () => {
  const rule = P('gender', { field: 'gender' as never, value: ['female'] } as never);
  let out: string;
  try { out = verdict(opp(rule), { citizenship: ['NG'] }, ctx).verdict; } catch (e) { out = 'THREW ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  assert.equal(out, V.CHECK_SOURCE, `OBSERVED ${out}`);
});
test('LOG-06h an unknown node kind must give "check the official page", not "Nothing rules you out"', () => {
  const rule = { kind: 'xor', children: [NG, P('gh', { field: 'citizenship', value: ['GH'] })] } as unknown as Rule;
  const r = verdict(opp(rule), { citizenship: ['GH'] }, ctx);
  assert.equal(r.verdict, V.CHECK_SOURCE, `OBSERVED ${r.verdict} (status=${String(r.status)})`);
});
test('LOG-06i an empty ALL (no requirements encoded) must not claim "You meet the listed criteria"', () => {
  const r = verdict(opp({ kind: 'all', children: [] }), {}, ctx);
  assert.notEqual(r.verdict, V.ELIGIBLE_LISTED, `OBSERVED ${r.verdict} for an empty rule and an empty profile`);
});
test('LOG-06j profile level options offered on /account ("final_year") vs a 400L rule -> must not be a definite "doesn\'t match"', () => {
  // apps/site/src/pages/account.astro offers 100L..600L, final_year, graduate, nysc, masters, phd. A 400-level student
  // in their final year who picks "final year" is told they do not match a "200L-400L" scholarship.
  const rule = P('lvl', { field: 'level', value: ['200L', '300L', '400L'] });
  const r = verdict(opp(rule), { level: 'final_year', citizenship: ['NG'] }, ctx);
  assert.notEqual(r.verdict, V.NOT_ELIGIBLE, `OBSERVED ${r.verdict}: overlapping profile vocabulary is treated as definite non-membership`);
});
test('LOG-06k several licence records of one type: any valid record satisfies the rule', () => {
  const rule = P('mdcn', { field: 'licence_valid_on', value: 'MDCN_FULL', as_of: '2027-01-15' });
  const r = verdict(opp(rule), { licence_records: [{ type: 'MDCN_FULL', expires: '2025-12-31' }, { type: 'MDCN_FULL', expires: '2028-12-31' }] }, ctx);
  assert.equal(r.verdict, V.ELIGIBLE_LISTED, `OBSERVED ${r.verdict}: only the first (expired, renewed) record is checked`);
});

// ------------------------------------------------------------------ LOG-08 age is evaluated "today" unless the editor remembered as_of
// The brief and the domain (most age caps are "as at the application deadline / 1 Jan of the intake year") require a
// fixed reference date. Oracle: a verdict for a fixed listing must not change with the day the student opens the page.
test('LOG-08 an age rule without as_of gives different verdicts depending on the day the page is opened', () => {
  const rule = P('u25', { field: 'age', op: 'lt', value: [25] });   // "applicants must be under 25"
  const profile: Profile = { date_of_birth: '2002-01-10' };
  const dec = verdict(opp(rule), profile, { today: '2026-12-01' }).verdict;   // 24 today
  const feb = verdict(opp(rule), profile, { today: '2027-02-12' }).verdict;   // 25 at a Feb deadline
  assert.equal(dec, feb, `OBSERVED ${dec} on 1 Dec vs ${feb} on 12 Feb for the same listing and profile`);
});

// ------------------------------------------------------------------ LOG-09 an unverified leaf can support "meets the listed criteria"
// Spec 06 principle 3 "Never claim more than the source says" and the verdict table: check_official_page covers
// "U from the source side (unverified leaf ...)". SUSPECTED: the spec only states the exclusion direction explicitly.
test('LOG-09 an unverified leaf that happens to be true must not produce the strongest positive verdict', () => {
  const rule: Rule = { kind: 'all', children: [NG, P('lvl', { field: 'level', value: ['200L'] }, { verified: false })] };
  const r = verdict(opp(rule), { citizenship: ['NG'], level: '200L' }, ctx);
  assert.notEqual(r.verdict, V.ELIGIBLE_LISTED, `OBSERVED ${r.verdict} although leaf "lvl" is unverified`);
});

// ------------------------------------------------------------------ LOG-10 the "Doesn't match" reasons contradict the verdict
// Spec 05 S3: "Doesn't match: {labels}" belongs to the not_eligible verdict and lists the requirements that are not met.
test('LOG-10a a met alternative pathway must not be listed as "Doesn\'t match" under "You meet the listed criteria"', () => {
  const e = { rule: { kind: 'any', children: [P('degree', { field: 'education_level', value: 'bachelor' }),
    P('exp3', { field: 'experience_years', op: 'gte', value: [3] })] } as Rule, verified: true, source_conflict: false, version: 1 };
  const v = fitView(e, 'complete', { highest_credential: { type: 'secondary' }, experience_years: 4 }, '2026-12-01');
  assert.deepEqual(v.reasons, [], `OBSERVED badge="${v.badge}" with reasons=[${v.reasons}] -> page renders "Doesn't match: degree"`);
});
const notUkRule: Rule = { kind: 'all', children: [NG, { kind: 'not', children: [P('res_gb', { field: 'residence_country', value: ['GB'] }, { label: 'Not resident in the UK' })] }] };
const notUk = { rule: notUkRule, verified: true, source_conflict: false, version: 1 };
test('LOG-10b a NOT requirement that fails must be named in "Doesn\'t match"', () => {
  const failing = fitView(notUk, 'complete', { citizenship: ['NG'], residence_country: 'GB' }, '2026-12-01');
  assert.ok(failing.reasons.length > 0, `OBSERVED UK resident: badge="${failing.badge}" reasons=[] (no reason given)`);
});
test('LOG-10c a satisfied NOT requirement must not be listed as a mismatch', () => {
  const okResidence = fitView(notUk, 'complete', { citizenship: ['GH'], residence_country: 'NG' }, '2026-12-01');
  assert.ok(!okResidence.reasons.includes('Not resident in the UK'), `OBSERVED NG resident told "Doesn't match: ${okResidence.reasons.join('; ')}"`);
});

// ------------------------------------------------------------------ SOUND: independent oracles that hold
// Kleene truth tables written out by hand (not from and3/or3/not3).
const leafOf = (v: 'T' | 'F' | 'U', id: string): { rule: PredRule; prof: Profile } => {
  const rule = P(id, { field: 'residence_country', value: ['NG'] });
  return { rule, prof: v === 'T' ? { residence_country: 'NG' } : v === 'F' ? { residence_country: 'GB' } : {} };
};
test('SOUND Kleene AND/OR/NOT/IF over unknowns (hand-written truth table)', () => {
  const table: Array<[string, 'T' | 'F' | 'U', 'T' | 'F' | 'U', 'T' | 'F' | 'U']> = [
    ['all', 'T', 'U', 'U'], ['all', 'F', 'U', 'F'], ['any', 'T', 'U', 'T'], ['any', 'F', 'U', 'U'],
    ['if', 'U', 'T', 'T'], ['if', 'U', 'F', 'U'], ['if', 'F', 'U', 'T'], ['if', 'T', 'U', 'U'], ['if', 'T', 'F', 'F']];
  for (const [k, a, b, want] of table) {
    // two independent fields so the two operands can take different values
    const A = P('a', { field: 'residence_country', value: ['NG'] });
    const B = P('b', { field: 'state_of_origin', value: ['IM'] });
    const prof: Profile = { ...(a === 'T' ? { residence_country: 'NG' } : a === 'F' ? { residence_country: 'GB' } : {}),
      ...(b === 'T' ? { state_of_origin: 'IM' } : b === 'F' ? { state_of_origin: 'LA' } : {}) };
    const got = evaluate({ kind: k as 'all', children: [A, B] } as Rule, prof, ctx).status;
    assert.equal(got, want, `${k}(${a},${b})`);
  }
  for (const [x, want] of [['T', 'F'], ['F', 'T'], ['U', 'U']] as const) {
    const { rule, prof } = leafOf(x, 'n');
    assert.equal(evaluate({ kind: 'not', children: [rule] }, prof, ctx).status, want, `not(${x})`);
  }
});
test('SOUND missing profile information alone never yields not_eligible (invariant 3), for every supported field', () => {
  const preds: Pred[] = [{ field: 'citizenship', value: ['NG'] }, { field: 'level', value: ['200L'] }, { field: 'state_of_origin', value: ['IM'] },
    { field: 'age', op: 'lte', value: [30], as_of: '2027-01-01' }, { field: 'education_level', value: 'bachelor' }, { field: 'enrolment_status', value: ['undergraduate'] },
    { field: 'grade_class', value: 'upper_second' }, { field: 'experience_years', op: 'gte', value: [2] }, { field: 'licence_valid_on', value: 'X', as_of: '2027-01-01' }];
  for (const p of preds) assert.equal(verdict(opp(P('x', p)), {}, ctx).verdict, V.NO_BLOCKERS, p.field);
});
test('SOUND unverified leaf that is false cannot exclude, including through NOT and IF', () => {
  const u = (prof: Profile) => P('u', { field: 'residence_country', value: ['NG'] }, { verified: false });
  for (const [rule, prof] of [[u({}), { residence_country: 'GB' }], [{ kind: 'not', children: [u({})] }, { residence_country: 'NG' }],
    [{ kind: 'if', children: [{ kind: 'not', children: [u({})] }, NG] }, { residence_country: 'GB', citizenship: ['GH'] }]] as Array<[Rule, Profile]>) {
    assert.notEqual(verdict(opp(rule), prof, ctx).verdict, V.NOT_ELIGIBLE);
  }
});
test('SOUND birth year only: decides only when every birthday in that year agrees', () => {
  const rule = P('a', { field: 'age', op: 'lte', value: [30], as_of: '2027-06-30' });
  // born 1996: on 2027-06-30 is 30 (birthday passed) or 31? -> 2027-1996 = 31 if birthday passed, 30 otherwise -> undecidable
  assert.equal(verdict(opp(rule), { birth_year: 1996 }, ctx).verdict, V.NO_BLOCKERS);
  assert.equal(verdict(opp(rule), { birth_year: 1997 }, ctx).verdict, V.ELIGIBLE_LISTED);   // 29 or 30
  assert.equal(verdict(opp(rule), { birth_year: 1995 }, ctx).verdict, V.NOT_ELIGIBLE);      // 31 or 32
});
test('SOUND HND vs bachelor is "check source" unless the organiser accepts HND; partial completeness never says "meets"', () => {
  assert.equal(verdict(opp(P('b', { field: 'education_level', value: 'bachelor' })), { highest_credential: { type: 'hnd' } }, ctx).verdict, V.CHECK_SOURCE);
  assert.equal(verdict(opp(NG, 'partial'), { citizenship: ['NG'] }, ctx).verdict, V.NO_BLOCKERS);
  assert.equal(verdict(opp(NG, 'none'), { citizenship: ['NG'] }, ctx).verdict, V.NO_BLOCKERS);
});
test('SOUND a rule that is not two-person verified, or a source conflict, always shows "Check the official page"', () => {
  const e = { rule: NG as Rule, verified: false, source_conflict: false, version: 1 };
  assert.equal(fitView(e, 'complete', { citizenship: ['GH'] }, '2026-12-01').badge, 'Check the official page');
  assert.equal(fitView({ ...e, verified: true, source_conflict: true }, 'complete', { citizenship: ['GH'] }, '2026-12-01').badge, 'Check the official page');
});
