// Negative controls, property-based checks and an independent decision table for the eligibility engine.
// Responds to review finding GB-R12. No third-party libraries: a seeded PRNG generates cases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as engine from '../src/engine.ts';
import type { Rule, Pred, Profile, Tri, Ctx, EvalOptions, TraceLeaf, EligibilityInput, VerdictResult } from '../src/engine.ts';

// The surface of the engine module that these checks exercise; mutants loaded at runtime share it.
interface EngineModule {
  evaluate(rule: Rule, profile: Profile, ctx: Ctx, trace?: TraceLeaf[], opts?: EvalOptions): { status: Tri };
  verdict(opportunity: EligibilityInput, profile: Profile, ctx: Ctx): VerdictResult;
}
type Field = keyof typeof DOMAIN;
type PartialProfile = Profile;
// Fields are picked at random, so assignment goes through an untyped view of the profile.
const setField = (p: Profile, f: Field, v: unknown): void => { (p as Record<string, unknown>)[f] = v; };

const ctx = { today: '2026-12-01' };
const ev = { url: 'https://example.org/official', quote: 'q', retrieved_at: '2026-12-01' };

// ---------- seeded PRNG ----------
function prng(seed: number): () => number { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

// small finite domains so every completion of a partial profile can be enumerated
const DOMAIN = {
  citizenship: [['NG'], ['GH'], ['NG', 'GB']],
  residence_country: ['NG', 'GB'],
  level: ['200L', '400L', 'graduate'],
  experience_years: [0, 2, 5],
};
const FIELDS = Object.keys(DOMAIN) as Field[];

function randLeaf(r: () => number, id: number): Rule {
  const f = FIELDS[Math.floor(r() * FIELDS.length)];
  let pred: Pred;
  if (f === 'citizenship') pred = { field: f, value: r() < .5 ? ['NG'] : ['GB'], quantifier: r() < .7 ? 'any' : 'none' };
  else if (f === 'residence_country') pred = { field: f, value: ['NG'] };
  else if (f === 'level') pred = { field: f, value: r() < .5 ? ['200L', '400L'] : ['graduate'] };
  else pred = { field: f, op: 'gte', value: [r() < .5 ? 2 : 5] };
  return { kind: 'pred', id: 'l' + id, label: 'l' + id, pred, evidence: ev, verified: true };
}
function randTree(r: () => number, depth = 0, counter = { n: 0 }): Rule {
  if (depth >= 3 || r() < 0.35) return randLeaf(r, counter.n++);
  const k = (['all', 'any', 'not', 'if'] as const)[Math.floor(r() * 4)];
  if (k === 'not') return { kind: 'not', children: [randTree(r, depth + 1, counter)] };
  if (k === 'if') return { kind: 'if', children: [randTree(r, depth + 1, counter), randTree(r, depth + 1, counter)] };
  const n = 2 + Math.floor(r() * 2);
  return { kind: k, children: Array.from({ length: n }, () => randTree(r, depth + 1, counter)) };
}
function randPartialProfile(r: () => number): PartialProfile {
  const p: PartialProfile = {};
  for (const f of FIELDS) if (r() < 0.6) { const d = DOMAIN[f]; setField(p, f, d[Math.floor(r() * d.length)]); }
  return p;
}
function* completions(partial: PartialProfile): Generator<PartialProfile> {
  const missing = FIELDS.filter((f) => !(f in partial));
  const rec = function* (i: number, acc: PartialProfile): Generator<PartialProfile> {
    if (i === missing.length) { yield acc; return; }
    for (const v of DOMAIN[missing[i]]) yield* rec(i + 1, { ...acc, [missing[i]]: v } as Profile);
  };
  yield* rec(0, { ...partial });
}

// The core soundness property of three-valued evaluation:
// if a partial profile yields a definite T or F, EVERY completion of the missing fields yields the same value.
function checkSoundness(mod: EngineModule, runs = 3000, seed = 1) {
  const r = prng(seed); let violations = 0, definite = 0, unknown = 0;
  for (let i = 0; i < runs; i++) {
    const tree = randTree(r); const partial = randPartialProfile(r);
    const res = mod.evaluate(tree, partial, ctx).status;
    if (res === 'U') { unknown++; continue; }
    definite++;
    for (const full of completions(partial)) {
      if (mod.evaluate(tree, full, ctx).status !== res) { violations++; break; }
    }
  }
  return { violations, definite, unknown };
}
// Completeness check on full profiles: a complete profile over these fields must never produce U.
function checkTotality(mod: EngineModule, runs = 2000, seed = 2) {
  const r = prng(seed); let u = 0;
  for (let i = 0; i < runs; i++) {
    const tree = randTree(r);
    const full = completions({}).next().value; // deterministic first completion
    for (const f of FIELDS) setField(full, f, DOMAIN[f][Math.floor(r() * DOMAIN[f].length)]);
    if (mod.evaluate(tree, full, ctx).status === 'U') u++;
  }
  return u;
}

test('P-01 soundness: definite results never change when missing fields are filled in (3,000 random trees)', () => {
  const { violations, definite, unknown } = checkSoundness(engine);
  assert.equal(violations, 0);
  assert.ok(definite > 300 && unknown > 300, `need both outcomes exercised (definite=${definite}, unknown=${unknown})`);
});

test('P-02 totality: complete profiles never produce "unknown" (2,000 random trees)', () => {
  assert.equal(checkTotality(engine), 0);
});

test('P-03 unverified rules can never produce "not eligible" (2,000 random trees, all leaves unverified)', () => {
  const r = prng(3);
  const unverify = (n: Rule): Rule => n.kind === 'pred' ? { ...n, verified: false } : ({ ...n, children: n.children.map(unverify) } as Rule);
  for (let i = 0; i < 2000; i++) {
    const tree = unverify(randTree(r));
    const full: PartialProfile = {}; for (const f of FIELDS) setField(full, f, DOMAIN[f][Math.floor(r() * DOMAIN[f].length)]);
    const v = engine.verdict({ eligibility: { rule: tree, completeness: 'complete' } }, full, ctx).verdict;
    // NOT nodes can turn an unverified leaf's U into U (never F), so NOT_ELIGIBLE must be impossible
    assert.notEqual(v, engine.VERDICT.NOT_ELIGIBLE);
  }
});

test('P-04 sponsorship invariance on random trees and profiles', () => {
  const r = prng(4);
  for (let i = 0; i < 1000; i++) {
    const tree = randTree(r); const p = randPartialProfile(r);
    // Extra fields the engine must ignore; held in variables so TS allows the properties the type doesn't declare.
    const organic = { sponsored: false, eligibility: { rule: tree, completeness: 'complete' as const } };
    const paid = { sponsored: true, placement: { id: 'x' }, eligibility: { rule: tree, completeness: 'complete' as const } };
    const a = engine.verdict(organic, p, ctx);
    const b = engine.verdict(paid, p, ctx);
    assert.deepEqual(a, b);
  }
});

// ---------- Negative controls: deliberately broken engines MUST be caught ----------
const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', 'src', 'engine.ts'), 'utf8');
type Edit = [from: string, to: string];
const MUTANTS: Record<string, Edit | Edit[]> = {
  'AND treats unknown as false': ["const and3 = (vals: Tri[]): Tri => vals.includes(F) ? F : vals.includes(U) ? U : T;", "const and3 = (vals: Tri[]): Tri => vals.includes(F) || vals.includes(U) ? F : T;"],
  'OR treats unknown as true':   ["const or3 = (vals: Tri[]): Tri => vals.includes(T) ? T : vals.includes(U) ? U : F;", "const or3 = (vals: Tri[]): Tri => vals.includes(T) || vals.includes(U) ? T : F;"],
  'NOT maps unknown to true':    ["const not3 = (v: Tri): Tri => (v === T ? F : v === F ? T : U);", "const not3 = (v: Tri): Tri => (v === T ? F : T);"],
  'missing field treated as fail': ["if (!have || have.length === 0) return why(U, REASON.MISSING_PROFILE, p.field);", "if (!have || have.length === 0) return why(F, REASON.MISSING_PROFILE, p.field);"],
  'verification gate removed':   [["if (status === F && rule.verified === false) { status = U; reason = REASON.UNVERIFIED; }", ""],
                                  ["if (status === F && evaluate(rule, profile, ctx, [], { strictUnverified: true }).status !== F)", "if (false)"]],
  'unverified-dependency check removed (NOT case)': ["if (status === F && evaluate(rule, profile, ctx, [], { strictUnverified: true }).status !== F)", "if (false)"],
};
const dir = mkdtempSync(join(tmpdir(), 'gb-mut-'));
for (const [name, spec] of Object.entries(MUTANTS)) {
  test(`N-control: mutant "${name}" is detected`, async () => {
    const pairs: Edit[] = Array.isArray(spec[0]) ? (spec as Edit[]) : [spec as Edit];
    let mutated = src;
    for (const [from, to] of pairs) { assert.ok(mutated.includes(from), `mutation anchor missing for ${name}`); mutated = mutated.replace(from, to); }
    const file = join(dir, name.replace(/\W+/g, '_') + '.ts');
    writeFileSync(file, mutated);
    const mod: EngineModule = await import(file);
    const s = checkSoundness(mod, 3000, 1);
    const tot = checkTotality(mod, 500, 2);
    let gateBroken = false;
    if (name.startsWith('verification gate') || name.startsWith('unverified-dependency')) {
      const leaf: Rule = { kind: 'pred', id: 'v', label: 'v', pred: { field: 'residence_country', value: ['NG'] }, evidence: ev, verified: false };
      const simple = mod.verdict({ eligibility: { rule: leaf, completeness: 'complete' } }, { residence_country: 'GB' }, ctx).verdict === 'not_eligible';
      const negated = mod.verdict({ eligibility: { rule: { kind: 'not', children: [leaf] }, completeness: 'complete' } }, { residence_country: 'NG' }, ctx).verdict === 'not_eligible';
      gateBroken = simple || negated;
    }
    assert.ok(s.violations > 0 || tot > 0 || gateBroken, `mutant survived: ${name}`);
  });
}

// ---------- Independent decision table (from the review's illustrative medical rule) ----------
// "Nigerian citizen AND (undergraduate medical student OR graduate with >= 2 years clinical experience)"
// Expected verdicts were written from the rule text before running the engine.
const MED: EligibilityInput = { eligibility: { completeness: 'complete', rule: { kind: 'all', children: [
  { kind: 'pred', id: 'ng', label: 'Nigerian citizen', pred: { field: 'citizenship', value: ['NG'] }, evidence: ev, verified: true },
  { kind: 'any', children: [
    { kind: 'all', children: [
      { kind: 'pred', id: 'med', label: 'Medicine', pred: { field: 'field_of_study', value: ['medicine'] }, evidence: ev, verified: true },
      { kind: 'pred', id: 'ug', label: 'Undergraduate', pred: { field: 'enrolment_status', value: ['undergraduate'] }, evidence: ev, verified: true } ] },
    { kind: 'all', children: [
      { kind: 'pred', id: 'grad', label: 'Graduate', pred: { field: 'enrolment_status', value: ['graduate'] }, evidence: ev, verified: true },
      { kind: 'pred', id: 'exp', label: '>=2y clinical', pred: { field: 'experience_years', op: 'gte', value: [2] }, evidence: ev, verified: true } ] } ] } ] } } };
const V = engine.VERDICT;
const TABLE: Array<[name: string, profile: Profile, expected: string]> = [
  ['NG medical undergraduate', { citizenship: ['NG'], field_of_study: ['medicine'], enrolment_status: 'undergraduate' }, V.ELIGIBLE_LISTED],
  ['NG graduate, 3 years',     { citizenship: ['NG'], enrolment_status: 'graduate', experience_years: 3 }, V.ELIGIBLE_LISTED],
  ['NG graduate, 1 year',      { citizenship: ['NG'], enrolment_status: 'graduate', experience_years: 1, field_of_study: ['medicine'] }, V.NOT_ELIGIBLE],
  ['GH medical undergraduate', { citizenship: ['GH'], field_of_study: ['medicine'], enrolment_status: 'undergraduate' }, V.NOT_ELIGIBLE],
  ['NG+GH dual, graduate 2y',  { citizenship: ['GH', 'NG'], enrolment_status: 'graduate', experience_years: 2 }, V.ELIGIBLE_LISTED],
  ['NG graduate, experience unknown', { citizenship: ['NG'], enrolment_status: 'graduate', field_of_study: ['law'] }, V.NO_BLOCKERS],
  ['Citizenship unknown, medical UG', { field_of_study: ['medicine'], enrolment_status: 'undergraduate' }, V.NO_BLOCKERS],
  ['GH citizen, everything else unknown', { citizenship: ['GH'] }, V.NOT_ELIGIBLE],
  ['NG law undergraduate',     { citizenship: ['NG'], field_of_study: ['law'], enrolment_status: 'undergraduate' }, V.NOT_ELIGIBLE],
];
for (const [name, profile, expected] of TABLE) {
  test(`D-table: ${name}`, () => assert.equal(engine.verdict(MED, profile, ctx).verdict, expected));
}
