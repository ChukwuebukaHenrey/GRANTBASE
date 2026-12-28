// Negative controls, property-based checks and an independent decision table for the eligibility engine.
// Responds to review findings GB-R12 (original) and LOG-06..LOG-10 / "circular tests" (audit): the generator now covers
// every predicate kind (including preferred, education, grade, age, licence and team leaves) and corrupted rules.
// No third-party libraries: a seeded PRNG generates cases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as engine from '../src/engine.ts';
import { fitView } from '../src/ui.ts';
import { PRED_FIELDS } from '../src/vocab.ts';
import type { Rule, Pred, Profile, Tri, Ctx, EvalOptions, TraceLeaf, EligibilityInput, VerdictResult } from '../src/engine.ts';

// The surface of the engine module that these checks exercise; mutants loaded at runtime share it.
interface EngineModule {
  evaluate(rule: Rule, profile: Profile, ctx: Ctx, trace?: TraceLeaf[], opts?: EvalOptions): { status: Tri };
  verdict(opportunity: EligibilityInput, profile: Profile, ctx: Ctx): VerdictResult;
}
type Field = keyof typeof DOMAIN;
// Fields are picked at random, so assignment goes through an untyped view of the profile.
const setField = (p: Profile, f: string, v: unknown): void => { (p as Record<string, unknown>)[f] = v; };

const ctx = { today: '2026-12-01' };
const ev = { url: 'https://example.org/official', quote: 'q', retrieved_at: '2026-12-01' };

// ---------- seeded PRNG ----------
function prng(seed: number): () => number { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const pick = <X>(r: () => number, xs: readonly X[]): X => xs[Math.floor(r() * xs.length)];

// Small finite domains so every completion of a partial profile can be enumerated.
const DOMAIN = {
  citizenship: [['NG'], ['GH'], ['NG', 'GB']],
  residence_country: ['NG', 'GB'],
  level: ['200L', '400L', 'graduate', 'final_year', 'nysc', 'masters', 'phd'],
  state_of_origin: ['IM', 'LA'],
  field_of_study: [['law'], ['engineering'], ['law', 'engineering']],
  experience_years: [0, 2, 5],
  enrolment_status: ['undergraduate', 'graduate', 'postgraduate'],
  date_of_birth: ['1990-06-01', '2000-01-01', '2005-03-03'],
  highest_credential: [{ type: 'secondary' }, { type: 'bachelor' }, { type: 'hnd' }, { type: 'pgd' }, { type: 'masters' }],
  grade: [{ class: 'first' }, { class: 'third' }, { scale: 4, value: 3 }],
  licences: [['MDCN_FULL'], ['NMCN'], ['NMCN','MDCN_FULL']],
  licence_records: [[{ type: 'MDCN_FULL', expires: '2027-12-31' }], [{ type: 'MDCN_FULL', expires: '2025-01-01' }], []],
};
// Values for which a complete profile always decides every non-team rule (no contested equivalence, no unconvertible scale,
// no "final_year" ambiguity). Used by the totality property.
const DECIDABLE: Record<string, readonly unknown[]> = {
  ...DOMAIN,
  level: ['200L', '400L', 'graduate'],
  highest_credential: [{ type: 'secondary' }, { type: 'bachelor' }, { type: 'pgd' }, { type: 'masters' }],
  grade: [{ class: 'first' }, { class: 'third' }],
};
const FIELDS = Object.keys(DOMAIN) as Field[];

// Which profile field each predicate reads, so completions only enumerate fields the tree can see.
const READS: Record<Pred['field'], Field | null> = {
  citizenship: 'citizenship', residence_country: 'residence_country', level: 'level', state_of_origin: 'state_of_origin',
  field_of_study: 'field_of_study', experience_years: 'experience_years', enrolment_status: 'enrolment_status', age: 'date_of_birth',
  education_level: 'highest_credential', grade_class: 'grade', licences: 'licences', licence_valid_on: 'licence_records', team: null,
};
function randPred(r: () => number, allowTeam: boolean): Pred {
  const k = pick(r, allowTeam ? PRED_FIELDS : PRED_FIELDS.filter((x) => x !== 'team'));
  switch (k) {
    case 'citizenship': return { field: k, value: r() < .5 ? ['NG'] : ['GB'], quantifier: r() < .7 ? 'any' : 'none' };
    case 'residence_country': return { field: k, value: ['NG'] };
    case 'level': return { field: k, value: pick(r, [['200L', '400L'], ['graduate'], ['300L', '400L']]) };
    case 'state_of_origin': return { field: k, value: ['IM'], quantifier: r() < .7 ? 'any' : 'none' };
    case 'field_of_study': return { field: k, value: pick(r, [['law'], ['engineering', 'general'], ['engineering']]), quantifier: 'any' };
    case 'experience_years': return r() < .3 ? { field: k, op: 'between', value: [1, 3] } : { field: k, op: 'gte', value: [r() < .5 ? 2 : 5] };
    case 'enrolment_status': return { field: k, value: ['undergraduate'] };
    case 'age': return r() < .5 ? { field: k, op: 'lte', value: [30], as_of: '2027-01-01' } : { field: k, op: 'gte', value: [18], as_of: '2027-01-01' };
    case 'education_level': return { field: k, value: pick(r, ['bachelor', 'masters', 'pgd', 'secondary']), ...(r() < .3 ? { accepts_equivalents: ['hnd'] } : {}) };
    case 'grade_class': return { field: k, value: pick(r, ['first', 'upper_second', 'third']) };
    case 'licences': return { field: k, value: ['MDCN_FULL'], quantifier: r() < .5 ? 'any' : 'none' };
    case 'licence_valid_on': return { field: k, value: 'MDCN_FULL', as_of: '2027-01-15' };
    case 'team': return { field: k, detail: 'team of 3' };
  }
}
interface GenOpts { team?: boolean; preferred?: boolean }
function randLeaf(r: () => number, id: number, o: GenOpts): Rule {
  const strength = o.preferred && r() < 0.25 ? 'preferred' : 'required';
  return { kind: 'pred', id: 'l' + id, label: 'l' + id, pred: randPred(r, o.team !== false), evidence: ev, verified: true, strength };
}
function randTree(r: () => number, o: GenOpts = {}, depth = 0, counter = { n: 0 }): Rule {
  if (depth >= 3 || r() < 0.35) return randLeaf(r, counter.n++, o);
  const k = pick(r, ['all', 'any', 'not', 'if'] as const);
  if (k === 'not') return { kind: 'not', children: [randTree(r, o, depth + 1, counter)] };
  if (k === 'if') return { kind: 'if', children: [randTree(r, o, depth + 1, counter), randTree(r, o, depth + 1, counter)] };
  const n = 2 + Math.floor(r() * 2);
  return { kind: k, children: Array.from({ length: n }, () => randTree(r, o, depth + 1, counter)) };
}
function randPartialProfile(r: () => number, domain: Record<string, readonly unknown[]> = DOMAIN): Profile {
  const p: Profile = {};
  for (const f of FIELDS) if (r() < 0.6) setField(p, f, pick(r, domain[f]));
  return p;
}
function leavesOf(t: Rule, out: Array<Extract<Rule, { kind: 'pred' }>> = []): Array<Extract<Rule, { kind: 'pred' }>> {
  if (t.kind === 'pred') out.push(t); else t.children.forEach((c) => leavesOf(c, out));
  return out;
}
const refFields = (t: Rule): string[] => [...new Set(leavesOf(t).map((l) => READS[l.pred.field]).filter((f): f is Field => !!f))];
function* completions(partial: Profile, fields: string[]): Generator<Profile> {
  const missing = fields.filter((f) => !(f in partial));
  const rec = function* (i: number, acc: Profile): Generator<Profile> {
    if (i === missing.length) { yield acc; return; }
    for (const v of DOMAIN[missing[i] as Field]) yield* rec(i + 1, { ...acc, [missing[i]]: v } as Profile);
  };
  yield* rec(0, { ...partial });
}
const mapLeaves = (t: Rule, f: (l: Extract<Rule, { kind: 'pred' }>) => Rule): Rule =>
  t.kind === 'pred' ? f(t) : ({ ...t, children: t.children.map((c) => mapLeaves(c, f)) } as Rule);

// The core soundness property of three-valued evaluation:
// if a partial profile yields a definite T or F, EVERY completion of the missing fields yields the same value.
function checkSoundness(mod: EngineModule, runs = 3000, seed = 1) {
  const r = prng(seed); let violations = 0, definite = 0, unknown = 0;
  const covered = new Set<Pred['field']>();
  for (let i = 0; i < runs; i++) {
    const tree = randTree(r, { preferred: true }); const partial = randPartialProfile(r);
    for (const leaf of leavesOf(tree)) if (leaf.strength === 'required') covered.add(leaf.pred.field);
    const res = mod.evaluate(tree, partial, ctx).status;
    if (res === 'U') { unknown++; continue; }
    definite++;
    for (const full of completions(partial, refFields(tree))) {
      if (mod.evaluate(tree, full, ctx).status !== res) { violations++; break; }
    }
  }
  return { violations, definite, unknown, covered };
}
// Completeness check on full profiles: a complete, decidable profile over these fields must never produce U (no team leaves).
function checkTotality(mod: EngineModule, runs = 2000, seed = 2) {
  const r = prng(seed); let u = 0;
  for (let i = 0; i < runs; i++) {
    const tree = randTree(r, { team: false });   // preferred covered by P-05 (an all-preferred rule is legitimately U)
    const full: Profile = {};
    for (const f of FIELDS) setField(full, f, pick(r, DECIDABLE[f]));
    if (mod.evaluate(tree, full, ctx).status === 'U') u++;
  }
  return u;
}
// Preferred criteria are neutral: rewriting every preferred leaf to a different predicate must not change the result.
function checkPreferredNeutral(mod: EngineModule, runs = 1500, seed = 5) {
  const r = prng(seed); let violations = 0, exercised = 0;
  for (let i = 0; i < runs; i++) {
    const tree = randTree(r, { preferred: true }); const p = randPartialProfile(r);
    const hasPref = leavesOf(tree).some((l) => l.strength === 'preferred');
    if (!hasPref) continue;
    const other = mapLeaves(tree, (l) => (l.strength === 'preferred' ? { ...l, pred: randPred(r, true) } : l));
    exercised++;
    const a = mod.evaluate(tree, p, ctx).status, b = mod.evaluate(other, p, ctx).status;
    if (a !== b) violations++;
    // and the whole opportunity-level result is unchanged by the same rewrite
    const va = mod.verdict({ eligibility: { rule: tree, completeness: 'complete' } }, p, ctx);
    const vb = mod.verdict({ eligibility: { rule: other, completeness: 'complete' } }, p, ctx);
    if (va.verdict !== vb.verdict || va.status !== vb.status || va.failed.map((f) => f.id).join() !== vb.failed.map((f) => f.id).join()
      || va.ask_user_for.join() !== vb.ask_user_for.join()) violations++;
  }
  return { violations, exercised };
}
// Money never moves a verdict: opportunities that differ only in commercial fields (at the root, in the eligibility
// block and on every rule node) must give identical results, through the engine and through the snapshot bridge.
const COMMERCIAL = { sponsored: true, placement: { id: 'p1', rank: 1 }, paid: true, amount_ngn: 500000, tier: 'gold', boost: 9 };
function withCommercial(t: Rule): Rule { return { ...(t.kind === 'pred' ? t : { ...t, children: t.children.map(withCommercial) }), ...COMMERCIAL } as Rule; }
function checkSponsorshipInvariance(mod: EngineModule, runs = 800, seed = 4) {
  const r = prng(seed); let violations = 0;
  for (let i = 0; i < runs; i++) {
    const tree = randTree(r, { preferred: true }); const p = randPartialProfile(r);
    const completeness = pick(r, ['complete', 'partial', 'none'] as const);
    const organic: EligibilityInput = { eligibility: { rule: tree, completeness } };
    const paid = { ...COMMERCIAL, eligibility: { ...COMMERCIAL, rule: withCommercial(tree), completeness } } as EligibilityInput;
    if (JSON.stringify(mod.verdict(organic, p, ctx)) !== JSON.stringify(mod.verdict(paid, p, ctx))) violations++;
  }
  return violations;
}

test('P-01 soundness: definite results never change when missing fields are filled in (3,000 random trees, all predicate kinds)', () => {
  const { violations, definite, unknown, covered } = checkSoundness(engine);
  assert.deepEqual(covered, new Set(PRED_FIELDS));
  assert.equal(violations, 0);
  assert.ok(definite > 300 && unknown > 300, `need both outcomes exercised (definite=${definite}, unknown=${unknown})`);
});

test('P-02 totality: complete decidable profiles never produce "unknown" (2,000 random trees)', () => {
  assert.equal(checkTotality(engine), 0);
});

test('P-03 unverified rules can never produce "not eligible" or "meets the listed criteria" (2,000 random trees, all leaves unverified)', () => {
  const r = prng(3);
  const unverify = (n: Rule): Rule => mapLeaves(n, (l) => ({ ...l, verified: false }));
  for (let i = 0; i < 2000; i++) {
    const tree = unverify(randTree(r, { preferred: true }));
    const full: Profile = {}; for (const f of FIELDS) setField(full, f, pick(r, DOMAIN[f] as readonly unknown[]));
    const v = engine.verdict({ eligibility: { rule: tree, completeness: 'complete' } }, full, ctx).verdict;
    assert.notEqual(v, engine.VERDICT.NOT_ELIGIBLE);
    assert.notEqual(v, engine.VERDICT.ELIGIBLE_LISTED);
  }
});

test('P-04 payment and sponsorship never alter a verdict (800 random trees through engine and snapshot bridge)', () => {
  assert.equal(checkSponsorshipInvariance(engine), 0);
  const r = prng(44);
  for (let i = 0; i < 300; i++) {
    const tree = randTree(r, { preferred: true }); const p = randPartialProfile(r);
    const snap = { rule: tree, verified: true, source_conflict: false, version: 1 };
    const paid = { ...COMMERCIAL, rule: withCommercial(tree), verified: true, source_conflict: false, version: 1 };
    assert.deepEqual(fitView(paid, 'complete', p, '2026-12-01'), fitView(snap, 'complete', p, '2026-12-01'));
  }
});

test('P-05 preferred criteria are neutral: rewriting every preferred leaf never changes the result (1,500 random trees)', () => {
  const { violations, exercised } = checkPreferredNeutral(engine);
  assert.equal(violations, 0);
  assert.ok(exercised > 300, `exercised=${exercised}`);
});

test('every original required predicate survives preferred filtering in nested rules', () => {
  const r = prng(27);
  let mixed = 0;
  for (let i = 0; i < 1500; i++) {
    const tree = randTree(r, { preferred: true });
    const leaves = leavesOf(tree);
    const required = leaves.filter(l => l.strength === 'required').map(l => l.id);
    if (!required.length || required.length === leaves.length) continue;
    const { trace } = engine.evaluate(tree, randPartialProfile(r), ctx);
    const actual = trace.filter(t => t.strength === 'required' && t.id !== 'rule_structure');
    assert.deepEqual(actual.map(t => t.id), required);
    mixed++;
  }
  assert.ok(mixed > 300);
});

// Replacement leaves the engine cannot understand: each must behave exactly like an unknown ("team") leaf.
const CORRUPT_LEAVES: Array<() => Rule> = [
  () => ({ kind: 'pred', id: 'c', pred: { field: 'gender', value: ['female'] } as never }),
  () => ({ kind: 'pred', id: 'c', pred: { field: 'age', op: 'eq', value: [20] } as never }),
  () => ({ kind: 'pred', id: 'c', pred: { field: 'age', op: 'between', value: [18], as_of: '2027-01-01' } }),
  () => ({ kind: 'pred', id: 'c', pred: { field: 'experience_years', op: 'between', value: [5, 1] } }),
  () => ({ kind: 'pred', id: 'c', pred: { field: 'education_level', value: 'wizard' } }),
  () => ({ kind: 'pred', id: 'c', pred: { field: 'grade_class', value: '2:1' } }),
  () => ({ kind: 'pred', id: 'c', pred: { field: 'level', value: ['400level'] } }),
  () => ({ kind: 'pred', id: 'c', pred: { field: 'state_of_origin', value: ['XX'] } }),
  () => ({ kind: 'pred', id: 'c', pred: { field: 'field_of_study', value: ['medicine'] } }),
  () => ({ kind: 'pred', id: 'c', pred: { field: 'citizenship', value: ['NG'], quantifier: 'sometimes' as never } }),
  () => ({ kind: 'pred', id: 'c', pred: { field: 'citizenship', value: ['NGA'] } }),
  () => ({ kind: 'pred', id: 'c', pred: { field: 'residence_country', value: ['ng'] } }),
  () => ({ kind: 'pred', id: 'c', pred: { field: 'enrolment_status', value: ['undergradute'] } }),
  () => ({ kind: 'pred', id: 'c', pred: undefined as never }),
];
const CORRUPT: Array<() => Rule> = [
  ...CORRUPT_LEAVES,
  () => ({ kind: 'xor', children: [] } as unknown as Rule),
  () => ({ kind: 'all', children: [] }),
  () => ({ kind: 'any', children: [] }),
  () => ({ kind: 'not', children: [] } as unknown as Rule),
];
const TEAM_LEAF: Rule = { kind: 'pred', id: 'team', pred: { field: 'team' }, verified: true };

test('P-06 unknown vocabulary behaves as "unknown": a corrupted leaf equals a team leaf; an all-corrupt rule is never definite (2,000 trees)', () => {
  const r = prng(6);
  let neverThrew = 0;
  for (let i = 0; i < 2000; i++) {
    const tree = randTree(r, { preferred: true }); const p = randPartialProfile(r);
    const sub = new Map<string, boolean>();
    const swap = (to: (l: Extract<Rule, { kind: 'pred' }>) => Rule) => mapLeaves(tree, (l) => {
      if (!sub.has(l.id)) sub.set(l.id, r() < 0.4);
      return sub.get(l.id) ? to(l) : l;
    });
    const corrupted = swap((l) => ({ ...pick(r, l.strength === 'preferred' ? CORRUPT_LEAVES : CORRUPT)(), id: l.id, strength: l.strength, verified: true } as Rule));
    const unknownLeaf = mapLeaves(tree, (l) => (sub.get(l.id) ? { ...TEAM_LEAF, id: l.id, strength: l.strength } as Rule : l));
    assert.equal(engine.evaluate(corrupted, p, ctx).status, engine.evaluate(unknownLeaf, p, ctx).status);
    neverThrew++;
    // Every leaf corrupted -> the rule can say nothing definite.
    const all = mapLeaves(tree, (l) => ({ ...pick(r, CORRUPT)(), id: l.id, strength: 'required', verified: true } as Rule));
    const v = engine.verdict({ eligibility: { rule: all, completeness: 'complete' } }, p, ctx);
    assert.notEqual(v.verdict, engine.VERDICT.NOT_ELIGIBLE);
    assert.notEqual(v.verdict, engine.VERDICT.ELIGIBLE_LISTED);
    assert.equal(v.status, 'U');
  }
  assert.equal(neverThrew, 2000);
});

// ---------- Negative controls: deliberately broken engines MUST be caught ----------
const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', 'src', 'engine.ts'), 'utf8');
const sourceDir = join(here, '..', 'src');
type Edit = [from: string, to: string];
const MUTANTS: Record<string, Edit | Edit[]> = {
  'AND treats unknown as false': ["const and3 = (vals: Tri[]): Tri => vals.includes(F) ? F : vals.includes(U) ? U : T;", "const and3 = (vals: Tri[]): Tri => vals.includes(F) || vals.includes(U) ? F : T;"],
  'OR treats unknown as true':   ["const or3 = (vals: Tri[]): Tri => vals.includes(T) ? T : vals.includes(U) ? U : F;", "const or3 = (vals: Tri[]): Tri => vals.includes(T) || vals.includes(U) ? T : F;"],
  'NOT maps unknown to true':    ["const not3 = (v: Tri): Tri => (v === T ? F : v === F ? T : U);", "const not3 = (v: Tri): Tri => (v === T ? F : T);"],
  'missing field treated as fail': ["if (!have || have.length === 0) return why(U, REASON.MISSING_PROFILE, p.field);", "if (!have || have.length === 0) return why(F, REASON.MISSING_PROFILE, p.field);"],
  'verification gate removed':   [["if (status === F && rule.verified === false) { status = U; reason = REASON.UNVERIFIED; }", ""],
                                  ["if (status !== U && runRule(rule, profile, ctx, { strictUnverified: true }).status !== status)", "if (false)"]],
  'unverified-dependency check removed (NOT case)': ["if (status !== U && runRule(rule, profile, ctx, { strictUnverified: true }).status !== status)", "if (false)"],
  'preferred criteria count towards the verdict': ["if (r.kind === 'pred') return isPreferred(r) ? null : r;", "if (r.kind === 'pred') return r;"],
  'sponsorship upgrades a "not eligible" verdict': ["if (status === F) v = VERDICT.NOT_ELIGIBLE;", "if (status === F) v = (opportunity as { sponsored?: boolean }).sponsored ? VERDICT.NO_BLOCKERS : VERDICT.NOT_ELIGIBLE;"],
  'unknown grade class treated as failure': ["if (!Object.hasOwn(GRADE_CLASSES, cls)) return why(U, REASON.SCALE, `grade class \"${cls}\" not recognised`);", "if (!Object.hasOwn(GRADE_CLASSES, cls)) return why(F, null, 'unrecognised');"],
};
const dir = mkdtempSync(join(tmpdir(), 'gb-mut-'));
for (const [name, spec] of Object.entries(MUTANTS)) {
  test(`N-control: mutant "${name}" is detected`, async () => {
    const pairs: Edit[] = Array.isArray(spec[0]) ? (spec as Edit[]) : [spec as Edit];
    let mutated = src;
    for (const [from, to] of pairs) { assert.ok(mutated.includes(from), `mutation anchor missing for ${name}`); mutated = mutated.replace(from, to); }
    // Each mutated engine runs in isolation with the same real dependencies.
    mutated = mutated.replace(/from '([.][/]\w+[.]ts)'/g, (_, path) => 'from ' + JSON.stringify(join(sourceDir, path)));
    const file = join(dir, name.replace(/\W+/g, '_') + '.ts');
    writeFileSync(file, mutated);
    const mod: EngineModule = await import(file);
    const s = checkSoundness(mod, 3000, 1);
    const tot = checkTotality(mod, 500, 2);
    let caught = s.violations > 0 || tot > 0;
    if (name.startsWith('verification gate') || name.startsWith('unverified-dependency')) {
      const leaf: Rule = { kind: 'pred', id: 'v', label: 'v', pred: { field: 'residence_country', value: ['NG'] }, evidence: ev, verified: false };
      const simple = mod.verdict({ eligibility: { rule: leaf, completeness: 'complete' } }, { residence_country: 'GB' }, ctx).verdict === 'not_eligible';
      const negated = mod.verdict({ eligibility: { rule: { kind: 'not', children: [leaf] }, completeness: 'complete' } }, { residence_country: 'NG' }, ctx).verdict === 'not_eligible';
      const meets = mod.verdict({ eligibility: { rule: leaf, completeness: 'complete' } }, { residence_country: 'NG' }, ctx).verdict === 'meets_listed_criteria';
      caught = caught || simple || negated || meets;
    }
    if (name.startsWith('preferred')) caught = caught || checkPreferredNeutral(mod, 800, 5).violations > 0;
    if (name.startsWith('sponsorship')) caught = caught || checkSponsorshipInvariance(mod, 400, 4) > 0;
    if (name.startsWith('unknown grade')) {
      const g = mod.verdict({ eligibility: { rule: { kind: 'pred', id: 'g', pred: { field: 'grade_class', value: 'first' }, evidence: ev, verified: true }, completeness: 'complete' } }, { grade: { class: '2:1' } }, ctx).verdict;
      caught = caught || g === 'not_eligible';
    }
    assert.ok(caught, `mutant survived: ${name}`);
  });
}

// ---------- Independent decision table (from the review's illustrative medical rule) ----------
// "Nigerian citizen AND (undergraduate medical student OR graduate with >= 2 years clinical experience)"
// Expected verdicts were written from the rule text before running the engine.
const MED: EligibilityInput = { eligibility: { completeness: 'complete', rule: { kind: 'all', children: [
  { kind: 'pred', id: 'ng', label: 'Nigerian citizen', pred: { field: 'citizenship', value: ['NG'] }, evidence: ev, verified: true },
  { kind: 'any', children: [
    { kind: 'all', children: [
      { kind: 'pred', id: 'med', label: 'Medicine', pred: { field: 'field_of_study', value: ['medicine_health'] }, evidence: ev, verified: true },
      { kind: 'pred', id: 'ug', label: 'Undergraduate', pred: { field: 'enrolment_status', value: ['undergraduate'] }, evidence: ev, verified: true } ] },
    { kind: 'all', children: [
      { kind: 'pred', id: 'grad', label: 'Graduate', pred: { field: 'enrolment_status', value: ['graduate'] }, evidence: ev, verified: true },
      { kind: 'pred', id: 'exp', label: '>=2y clinical', pred: { field: 'experience_years', op: 'gte', value: [2] }, evidence: ev, verified: true } ] } ] } ] } } };
const V = engine.VERDICT;
const TABLE: Array<[name: string, profile: Profile, expected: string]> = [
  ['NG medical undergraduate', { citizenship: ['NG'], field_of_study: ['medicine_health'], enrolment_status: 'undergraduate' }, V.ELIGIBLE_LISTED],
  ['NG graduate, 3 years',     { citizenship: ['NG'], enrolment_status: 'graduate', experience_years: 3 }, V.ELIGIBLE_LISTED],
  ['NG graduate, 1 year',      { citizenship: ['NG'], enrolment_status: 'graduate', experience_years: 1, field_of_study: ['medicine_health'] }, V.NOT_ELIGIBLE],
  ['GH medical undergraduate', { citizenship: ['GH'], field_of_study: ['medicine_health'], enrolment_status: 'undergraduate' }, V.NOT_ELIGIBLE],
  ['NG+GH dual, graduate 2y',  { citizenship: ['GH', 'NG'], enrolment_status: 'graduate', experience_years: 2 }, V.ELIGIBLE_LISTED],
  ['NG graduate, experience unknown', { citizenship: ['NG'], enrolment_status: 'graduate', field_of_study: ['law'] }, V.NO_BLOCKERS],
  ['Citizenship unknown, medical UG', { field_of_study: ['medicine_health'], enrolment_status: 'undergraduate' }, V.NO_BLOCKERS],
  ['GH citizen, everything else unknown', { citizenship: ['GH'] }, V.NOT_ELIGIBLE],
  ['NG law undergraduate',     { citizenship: ['NG'], field_of_study: ['law'], enrolment_status: 'undergraduate' }, V.NOT_ELIGIBLE],
];
for (const [name, profile, expected] of TABLE) {
  test(`D-table: ${name}`, () => assert.equal(engine.verdict(MED, profile, ctx).verdict, expected));
}
