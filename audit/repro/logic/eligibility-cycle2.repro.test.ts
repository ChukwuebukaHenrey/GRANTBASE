// Team G2b (cycle 2) — independent verification of remediation R3 (packages/eligibility). NOT wired into CI.
// Run: node --test audit/repro/logic/eligibility-cycle2.repro.test.ts
// Expectations derive from docs/06 (as amended by R3: principles 6-8, validateRule contract), docs/05 S3/S7 and the
// founder invariants — not from the R3 code. A failing C2-nn test = CONFIRMED residual or new finding.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { verdict, validateRule, VERDICT, type Rule, type Pred, type EligibilityInput } from '../../../packages/eligibility/src/engine.ts';
import { fitView } from '../../../packages/eligibility/src/ui.ts';

type PredRule = Extract<Rule, { kind: 'pred' }>;
const ROOT = new URL('../../../', import.meta.url).pathname;
const ev = { url: 'https://example.org/official', quote: 'quoted sentence', retrieved_at: '2026-12-01' };
const P = (id: string, pred: Pred, extra: Partial<PredRule> = {}): PredRule => ({ kind: 'pred', id, label: id, pred, evidence: ev, verified: true, ...extra });
const opp = (rule: Rule): EligibilityInput => ({ eligibility: { rule, completeness: 'complete' } });
const V = VERDICT;
const NG = P('ng', { field: 'citizenship', value: ['NG'] });
function walk(d: string): string[] { return readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? (n === 'node_modules' ? [] : walk(p)) : [p]; }); }

// ------------------------------------------------------------------ LOG-08 re-check
test('C2-01 (LOG-08) the shipped "Check my fit" call must not flip with the visit date', () => {
  // apps/site/src/pages/p/[slug].astro still calls fitView(e, completeness, profile, new Date().toISOString().slice(0, 10))
  // — UTC date and no deadline — so R3's ctx.as_of / todayWAT path is never used by the product.
  const page = readFileSync(join(ROOT, 'apps/site/src/pages/p/[slug].astro'), 'utf8');
  const call = /fitView\((.*)\);/.exec(page)?.[1] ?? '';
  const e = { rule: P('u25', { field: 'age', op: 'lt', value: [25] }) as Rule, verified: true, source_conflict: false, version: 1 };
  const dec = fitView(e, 'complete', { date_of_birth: '2002-01-10' }, '2026-12-01').badge;
  const feb = fitView(e, 'complete', { date_of_birth: '2002-01-10' }, '2027-02-12').badge;
  assert.ok(dec === feb, `OBSERVED site call is fitView(${call}); "${dec}" on 1 Dec vs "${feb}" on 12 Feb`);
});
test('C2-02 (LOG-08 design) when the source states no reference date, a verdict that differs between today and the deadline must be U', () => {
  // docs/06 principle 3 "Never claim more than the source says". "Applicants must be under 25" with no date: a student who is 24
  // today and 25 at the deadline may be eligible if they apply now. R3 silently picks the deadline.
  const r = verdict(opp(P('u25', { field: 'age', op: 'lt', value: [25] })), { date_of_birth: '2002-01-10' }, { today: '2026-12-01', as_of: '2027-02-12' });
  assert.notEqual(r.verdict, V.NOT_ELIGIBLE, `OBSERVED ${r.verdict}: the engine chose the deadline as the reference date the organiser never stated`);
});

// ------------------------------------------------------------------ NEW: vocabulary gaps R3 left open (LOG-27)
test('C2-03 citizenship typed as a country NAME on /account ("Nigeria" -> "NIGERIA") must not give "Doesn\'t match"', () => {
  // account.astro: citizenship input is free text, split on commas and upper-cased; there is no code list for citizenship.
  const r = verdict(opp(NG), { citizenship: ['NIGERIA'] }, { today: '2026-12-01' });
  assert.notEqual(r.verdict, V.NOT_ELIGIBLE, `OBSERVED ${r.verdict}: unrecognised profile value treated as a definite non-match (no vocab for citizenship)`);
});
test('C2-04a a rule country code in the wrong form ("ng", "NGA") must give U, not F (docs/06 principle 6)', () => {
  const r = verdict(opp(P('c', { field: 'citizenship', value: ['NGA'] })), { citizenship: ['NG'] }, { today: '2026-12-01' });
  assert.notEqual(r.verdict, V.NOT_ELIGIBLE, `OBSERVED ${r.verdict}`);
});
test('C2-04b enrolment_status has no vocabulary: "Undergraduate" vs "undergraduate" must not be a definite F', () => {
  const r = verdict(opp(P('e', { field: 'enrolment_status', value: ['Undergraduate'] })), { enrolment_status: 'undergraduate' }, { today: '2026-12-01' });
  assert.notEqual(r.verdict, V.NOT_ELIGIBLE, `OBSERVED ${r.verdict}; validateRule says ${JSON.stringify(validateRule(P('e', { field: 'enrolment_status', value: ['Undergraduate'] })))}`);
});
test('C2-06 (LOG-06j residual) overlapping study levels: an NYSC corps member against a "graduate" rule is not a definite non-match', () => {
  const r = verdict(opp(P('g', { field: 'level', value: ['graduate'] })), { level: 'nysc' }, { today: '2026-12-01' });
  assert.notEqual(r.verdict, V.NOT_ELIGIBLE, `OBSERVED ${r.verdict}: only final_year was special-cased`);
});

// ------------------------------------------------------------------ NEW: preferred stripping drops required criteria (LOG-28)
test('C2-05 a REQUIRED criterion is never removed because a preferred one sits beside it under IF', () => {
  // "If you studied engineering (preferred) you must also have 2 years' experience" — editor nesting validateRule only WARNS on.
  const rule: Rule = { kind: 'all', children: [NG, { kind: 'if', children: [
    P('eng', { field: 'field_of_study', value: ['engineering'] }, { strength: 'preferred' }),
    P('exp2', { field: 'experience_years', op: 'gte', value: [2] })] }] };
  const r = verdict(opp(rule), { citizenship: ['NG'], field_of_study: ['engineering'], experience_years: 0 }, { today: '2026-12-01' });
  const problems = validateRule(rule).map((p) => `${p.code}:${p.severity}`);
  assert.notEqual(r.verdict, V.ELIGIBLE_LISTED, `OBSERVED ${r.verdict}: stripPreferred removed the whole IF incl. required "exp2"; validateRule -> [${problems}] (no error)`);
});

// ------------------------------------------------------------------ NEW: the publish-time gate does not exist (LOG-29)
test('C2-07 validateRule (docs/06 contract: "refuse to publish or verify a rule with any error") is called by a publisher', () => {
  const callers = [...walk(join(ROOT, 'apps')), ...walk(join(ROOT, 'scripts')), ...walk(join(ROOT, 'db'))]
    .filter((f) => /\.(ts|astro|sql|mjs)$/.test(f) && /validateRule|validate_rule/.test(readFileSync(f, 'utf8')));
  assert.ok(callers.length > 0, 'OBSERVED no caller in apps/, scripts/ or db/: admin console, catalogue check and publish_cycle all accept malformed rules');
});

// ------------------------------------------------------------------ SOUND: R3 corrections that hold under independent probes
test('SOUND unverified evidence: never "not eligible" and never "meets" when the result depends on an unverified leaf (NOT, IF, ANY)', () => {
  const u = P('u', { field: 'residence_country', value: ['NG'] }, { verified: false });
  const cases: Array<[Rule, object]> = [[u, { residence_country: 'NG' }], [u, { residence_country: 'GB' }],
    [{ kind: 'not', children: [u] }, { residence_country: 'NG' }], [{ kind: 'not', children: [u] }, { residence_country: 'GB' }],
    [{ kind: 'if', children: [u, NG] }, { residence_country: 'NG', citizenship: ['GH'] }], [{ kind: 'all', children: [NG, u] }, { residence_country: 'NG', citizenship: ['NG'] }]];
  for (const [rule, prof] of cases) {
    const v = verdict(opp(rule), prof, { today: '2026-12-01' }).verdict;
    assert.ok(v !== V.NOT_ELIGIBLE && v !== V.ELIGIBLE_LISTED, `${JSON.stringify(rule).slice(0, 60)} -> ${v}`);
  }
  // an unverified leaf that does NOT decide the result does not downgrade a verified decision
  assert.equal(verdict(opp({ kind: 'any', children: [NG, u] }), { citizenship: ['NG'], residence_country: 'GB' }, { today: '2026-12-01' }).verdict, V.ELIGIBLE_LISTED);
});
test('SOUND valid rules from AT-03/05/06/10/13 keep their spec verdicts after R3', () => {
  const t = { today: '2026-11-30' };
  assert.equal(verdict(opp({ kind: 'all', children: [NG, P('no_uk', { field: 'citizenship', value: ['GB'], quantifier: 'none' })] }), { citizenship: ['NG', 'GB'] }, t).verdict, V.NOT_ELIGIBLE);
  assert.equal(verdict(opp(P('b', { field: 'education_level', value: 'bachelor' })), { highest_credential: { type: 'ond' } }, t).verdict, V.NOT_ELIGIBLE);
  assert.equal(verdict(opp(P('b', { field: 'education_level', value: 'bachelor' })), { highest_credential: { type: 'hnd' } }, t).verdict, V.CHECK_SOURCE);
  assert.equal(verdict(opp({ kind: 'any', children: [P('d', { field: 'education_level', value: 'bachelor' }), P('x', { field: 'experience_years', op: 'gte', value: [3] })] }),
    { highest_credential: { type: 'secondary' }, experience_years: 1 }, t).verdict, V.NOT_ELIGIBLE);
  assert.equal(verdict(opp(P('a', { field: 'age', op: 'lte', value: [30], as_of: '2027-01-01' })), { birth_year: 1996 }, t).verdict, V.NO_BLOCKERS);
  assert.equal(verdict(opp(P('l', { field: 'level', value: ['200L', '300L'] })), { level: '400L' }, t).verdict, V.NOT_ELIGIBLE);
});
test('SOUND "Doesn\'t match" reasons are polarity-correct and only shown for not_eligible', () => {
  const rule: Rule = { kind: 'all', children: [NG, { kind: 'if', children: [P('res_gb', { field: 'residence_country', value: ['GB'] }), P('enr', { field: 'enrolment_status', value: ['postgraduate'] })] }] };
  const e = { rule, verified: true, source_conflict: false, version: 1 };
  assert.deepEqual(fitView(e, 'complete', { citizenship: ['NG'], residence_country: 'GB', enrolment_status: 'undergraduate' }, '2026-12-01').reasons.sort(), ['enr', 'res_gb']);
  assert.deepEqual(fitView(e, 'complete', { citizenship: ['GH'], residence_country: 'NG', enrolment_status: 'undergraduate' }, '2026-12-01').reasons, ['ng']);
});
