import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verdict, evaluate, urgency, VERDICT, REASON, U, type Rule, type Pred, type EligibilityInput, type Profile } from '../src/engine.ts';

type PredRule = Extract<Rule, { kind: 'pred' }>;
type Elig = NonNullable<EligibilityInput['eligibility']>;

const ctx = { today: '2026-11-30' };
const ev = { url: 'https://example.org/official', quote: 'quoted eligibility sentence', retrieved_at: '2026-11-30' };
const P = (id: string, pred: Pred, extra: Partial<PredRule> = {}): PredRule => ({ kind: 'pred', id, label: id, pred, evidence: ev, verified: true, ...extra });
const opp = (rule: Rule, extra: Partial<Elig> = {}): EligibilityInput => ({ eligibility: { rule, completeness: 'complete', ...extra } });

const nigerianOnly = P('cit_ng', { field: 'citizenship', value: ['NG'] });
const ngUndergrad = opp({ kind: 'all', children: [nigerianOnly, P('enrolled', { field: 'enrolment_status', value: ['undergraduate'] })] });

test('AT-01 missing user information -> no_blockers_found and asks for the field', () => {
  const r = verdict(ngUndergrad, { citizenship: ['NG'] }, ctx);
  assert.equal(r.verdict, VERDICT.NO_BLOCKERS);
  assert.deepEqual(r.ask_user_for, ['enrolment_status']);
});

test('AT-02 ambiguous source rule (unverified) can never produce not_eligible', () => {
  const o = opp(P('vague', { field: 'field_of_study', value: ['engineering'] }, { verified: false }));
  const r = verdict(o, { field_of_study: ['law'] }, ctx);
  assert.equal(r.verdict, VERDICT.CHECK_SOURCE);
  assert.equal(r.trace[0].reason, REASON.UNVERIFIED);
});

test('AT-03 multiple citizenships: any-of list passes; excluded nationality blocks', () => {
  assert.equal(verdict(ngUndergrad, { citizenship: ['GH', 'NG'], enrolment_status: 'undergraduate' }, ctx).verdict, VERDICT.ELIGIBLE_LISTED);
  const noBritish = opp({ kind: 'all', children: [nigerianOnly, P('no_uk', { field: 'citizenship', value: ['GB'], quantifier: 'none' })] });
  const r = verdict(noBritish, { citizenship: ['NG', 'GB'] }, ctx);
  assert.equal(r.verdict, VERDICT.NOT_ELIGIBLE);
  assert.equal(r.failed[0].id, 'no_uk');
});

test('AT-04 citizenship is not residency', () => {
  const resNG = opp(P('res_ng', { field: 'residence_country', value: ['NG'] }));
  assert.equal(verdict(resNG, { citizenship: ['NG'], residence_country: 'GB' }, ctx).verdict, VERDICT.NOT_ELIGIBLE);
  assert.equal(verdict(resNG, { citizenship: ['NG'] }, ctx).verdict, VERDICT.NO_BLOCKERS); // residence unknown -> ask
});

test('AT-05 degree equivalence: HND vs bachelor is contested unless organiser accepts it', () => {
  const needBsc = opp(P('bsc', { field: 'education_level', value: 'bachelor' }));
  const hnd = { highest_credential: { type: 'hnd' } };
  const r = verdict(needBsc, hnd, ctx);
  assert.equal(r.verdict, VERDICT.CHECK_SOURCE);
  assert.equal(r.needs_source_check[0].reason, REASON.EQUIVALENCE);
  const accepts = opp(P('bsc', { field: 'education_level', value: 'bachelor', accepts_equivalents: ['hnd'] }));
  assert.equal(verdict(accepts, hnd, ctx).verdict, VERDICT.ELIGIBLE_LISTED);
  assert.equal(verdict(needBsc, { highest_credential: { type: 'ond' } }, ctx).verdict, VERDICT.NOT_ELIGIBLE);
});

test('AT-06 conditional eligibility: IF not resident in NG THEN must be enrolled', () => {
  const cond = opp({ kind: 'if', children: [
    { kind: 'not', children: [P('res_ng', { field: 'residence_country', value: ['NG'] })] },
    P('enrolled', { field: 'enrolment_status', value: ['undergraduate', 'postgraduate'] })] });
  assert.equal(verdict(cond, { residence_country: 'NG' }, ctx).verdict, VERDICT.ELIGIBLE_LISTED);
  assert.equal(verdict(cond, { residence_country: 'GB', enrolment_status: 'graduate' }, ctx).verdict, VERDICT.NOT_ELIGIBLE);
  assert.equal(verdict(cond, { residence_country: 'GB' }, ctx).verdict, VERDICT.NO_BLOCKERS);
});

test('AT-07 mandatory professional licence must be valid on the date the programme requires', () => {
  const o = opp(P('mdcn', { field: 'licence_valid_on', value: 'MDCN_FULL', as_of: '2027-01-15' }));
  assert.equal(verdict(o, { licence_records: [{ type: 'MDCN_FULL', expires: '2027-12-31' }] }, ctx).verdict, VERDICT.ELIGIBLE_LISTED);
  assert.equal(verdict(o, { licence_records: [{ type: 'MDCN_FULL', expires: '2026-12-31' }] }, ctx).verdict, VERDICT.NOT_ELIGIBLE);
  assert.equal(verdict(o, { licence_records: [{ type: 'MDCN_PROVISIONAL', expires: '2027-12-31' }] }, ctx).verdict, VERDICT.NOT_ELIGIBLE);
  assert.equal(verdict(o, {}, ctx).verdict, VERDICT.NO_BLOCKERS);
});

test('AT-08 academic performance: 5-point CGPA maps to class; unknown scale is not guessed', () => {
  const o = opp(P('21', { field: 'grade_class', value: 'upper_second' }));
  assert.equal(verdict(o, { grade: { scale: 5, value: 3.6 } }, ctx).verdict, VERDICT.ELIGIBLE_LISTED);
  assert.equal(verdict(o, { grade: { scale: 5, value: 3.2 } }, ctx).verdict, VERDICT.NOT_ELIGIBLE);
  assert.equal(verdict(o, { grade: { scale: 4, value: 3.4 } }, ctx).verdict, VERDICT.CHECK_SOURCE);
});

test('AT-09 team-based competition: team rules are surfaced, never decided for an individual', () => {
  const o = opp({ kind: 'all', children: [nigerianOnly, P('team', { field: 'team', detail: 'Team of 3-5 with at least one woman' })] });
  const r = verdict(o, { citizenship: ['NG'] }, ctx);
  assert.equal(r.verdict, VERDICT.NO_BLOCKERS);
  assert.deepEqual(r.team_requirements, ['Team of 3-5 with at least one woman']);
});

test('AT-10 alternative qualification pathway: degree OR 3 years experience', () => {
  const o = opp({ kind: 'any', children: [P('deg', { field: 'education_level', value: 'bachelor' }),
    P('exp', { field: 'experience_years', op: 'gte', value: [3] })] });
  assert.equal(verdict(o, { highest_credential: { type: 'secondary' }, experience_years: 4 }, ctx).verdict, VERDICT.ELIGIBLE_LISTED);
  assert.equal(verdict(o, { highest_credential: { type: 'secondary' }, experience_years: 1 }, ctx).verdict, VERDICT.NOT_ELIGIBLE);
  assert.equal(verdict(o, { highest_credential: { type: 'secondary' } }, ctx).verdict, VERDICT.NO_BLOCKERS);
});

test('AT-11 conflicting source requirements -> check official page, no decision', () => {
  const o = opp(nigerianOnly, { source_conflict: true });
  assert.equal(verdict(o, { citizenship: ['NG'] }, ctx).verdict, VERDICT.CHECK_SOURCE);
});

test('AT-12 incomplete eligibility information never yields "meets listed criteria"', () => {
  const o = opp(nigerianOnly, { completeness: 'partial' });
  assert.equal(verdict(o, { citizenship: ['NG'] }, ctx).verdict, VERDICT.NO_BLOCKERS);
  assert.equal(verdict({ eligibility: {} }, {}, ctx).verdict, VERDICT.CHECK_SOURCE);
});

test('AT-13 age with only birth year: decides when unambiguous, asks for DOB when it straddles', () => {
  const o = opp(P('age', { field: 'age', op: 'lte', value: [30], as_of: '2027-01-01' }));
  assert.equal(verdict(o, { birth_year: 1990 }, ctx).verdict, VERDICT.NOT_ELIGIBLE); // 36-37
  assert.equal(verdict(o, { birth_year: 2000 }, ctx).verdict, VERDICT.ELIGIBLE_LISTED); // 26-27
  const r = verdict(o, { birth_year: 1996 }, ctx); // 30 or 31
  assert.equal(r.verdict, VERDICT.NO_BLOCKERS);
  assert.equal(r.trace[0].reason, REASON.PARTIAL_PROFILE);
  assert.equal(verdict(o, { date_of_birth: '1996-06-01' }, ctx).verdict, VERDICT.ELIGIBLE_LISTED); // 30
});

test('AT-14 preferred criteria never block and are reported as advantages', () => {
  const o = opp({ kind: 'all', children: [nigerianOnly, P('pref', { field: 'field_of_study', value: ['agriculture'] }, { strength: 'preferred' })] });
  const r = verdict(o, { citizenship: ['NG'], field_of_study: ['law'] }, ctx);
  assert.equal(r.verdict, VERDICT.ELIGIBLE_LISTED);
  assert.deepEqual(r.advantages, []);
});

test('AT-15 every leaf in the trace carries evidence (no claim without a source)', () => {
  const r = verdict(ngUndergrad, { citizenship: ['NG'], enrolment_status: 'undergraduate' }, ctx);
  assert.deepEqual(r.trace.map(t => t.id).sort(), ['cit_ng', 'enrolled']);
  for (const t of r.trace) assert.ok(t.evidence?.url && t.evidence?.quote);
});

test('AT-16 urgency is independent of eligibility', () => {
  assert.equal(urgency('2026-12-02T22:59:00Z', '2026-11-30T12:00:00Z').band, 'closing_now');
  assert.equal(urgency(null, '2026-11-30T12:00:00Z').band, 'rolling_or_unknown');
  assert.equal(urgency('2026-11-29T00:00:00Z', '2026-11-30T12:00:00Z').band, 'closed');
});

test('AT-17 Kleene logic: ANY(F,U)=U, ALL(T,U)=U, NOT(U)=U', () => {
  const missing = P('m', { field: 'citizenship', value: ['NG'] });
  const fail = P('f', { field: 'residence_country', value: ['GH'] });
  const pass = P('p', { field: 'residence_country', value: ['NG'] });
  const prof = { residence_country: 'NG' };
  assert.equal(evaluate(fail, prof, ctx).status, 'F');
  assert.equal(evaluate({ kind: 'any', children: [fail, missing] }, prof, ctx).status, U);
  assert.equal(evaluate({ kind: 'all', children: [pass, missing] }, prof, ctx).status, U);
  assert.equal(evaluate({ kind: 'not', children: [missing] }, prof, ctx).status, U);
  assert.equal(evaluate({ kind: 'any', children: [pass, missing] }, prof, ctx).status, 'T');
});

test('AT-18 Nigerian state-of-origin rule with conditional level (host-community scholarship pattern)', () => {
  const o = opp({ kind: 'all', children: [nigerianOnly,
    { kind: 'if', children: [P('host', { field: 'state_of_origin', value: ['RI', 'DE', 'BY'] }), P('lvl', { field: 'level', value: ['200L', '300L'] })] }] });
  assert.equal(verdict(o, { citizenship: ['NG'], state_of_origin: 'IM' }, ctx).verdict, VERDICT.ELIGIBLE_LISTED);
  assert.equal(verdict(o, { citizenship: ['NG'], state_of_origin: 'RI', level: '400L' }, ctx).verdict, VERDICT.NOT_ELIGIBLE);
  assert.equal(verdict(o, { citizenship: ['NG'], state_of_origin: 'RI' }, ctx).verdict, VERDICT.NO_BLOCKERS);
});

test('AT-19 sponsored flag never changes a verdict', () => {
  const prof = { citizenship: ['NG'], enrolment_status: 'undergraduate' };
  // Extra fields the engine must ignore; held in variables so TS allows the properties the type doesn't declare.
  const organic = { ...ngUndergrad, sponsored: false };
  const paid = { ...ngUndergrad, sponsored: true };
  const a = verdict(organic, prof, ctx);
  const b = verdict(paid, prof, ctx);
  assert.deepEqual(a, b);
});
