// Grantbase eligibility engine (v4). Pure, deterministic, no AI at match time.
// Three-valued (Kleene) logic: 'T' satisfied, 'F' definitively not satisfied, 'U' cannot be decided.
// Every 'U' carries a reason and an owner (user, source or team) so the UI can say why and who can fix it.
// Any lookup miss (unknown field, operator, kind, taxonomy value, unparseable grade, empty group) is a 'U' with a
// reason, never a definite T/F and never a throw. Spec: docs/06-eligibility.md. Pinned by engine.test.ts and
// engine.property.test.ts. `validateRule` lets publishers refuse a malformed rule before it reaches users.
import {
  CMP_OPS, DISCIPLINES, EDU_LEVELS, GRADE_CLASSES, NG_STATES, NODE_KINDS, PRED_FIELDS, SET_FIELDS, STUDY_LEVELS, enrolmentCode, graduateOverlap, normEdu,
} from './vocab.ts';
import { isCountryCode, profileCountryCode } from './countries.ts';

export type Tri = 'T' | 'F' | 'U';
const T: Tri = 'T', F: Tri = 'F';
export const U: Tri = 'U';

export const REASON = {
  MISSING_PROFILE: 'missing_profile_field',
  PARTIAL_PROFILE: 'partial_profile_value',
  EQUIVALENCE: 'equivalence_unconfirmed',
  SCALE: 'grade_scale_unconvertible',
  TEAM: 'depends_on_team',
  UNVERIFIED: 'rule_not_verified',
  CONFLICT: 'source_conflict',
  UNKNOWN_OP: 'unsupported_rule',
} as const;
export type Reason = (typeof REASON)[keyof typeof REASON];

/** Qualification ladder (shared with the taxonomy: see vocab.ts). */
const EQUIVALENCE: Record<string, { level: number; status: 'standard' | 'contested' }> = {
  hnd: { level: EDU_LEVELS.bachelor, status: 'contested' },
  pgd: { level: EDU_LEVELS.bachelor, status: 'standard' },
};
const NG5_CLASS: Array<[number, string]> = [[4.5, 'first'], [3.5, 'upper_second'], [2.4, 'lower_second'], [1.5, 'third']];
const SET_VOCAB: Record<string, ReadonlySet<string> | undefined> = { level: STUDY_LEVELS, state_of_origin: NG_STATES, field_of_study: DISCIPLINES };
const WILDCARD: Record<string, string | undefined> = { level: 'any', field_of_study: 'general' };

export interface Evidence { url: string; quote: string; retrieved_at: string }
export type SetField = 'citizenship' | 'residence_country' | 'state_of_origin' | 'level' | 'licences' | 'field_of_study';
export type Pred =
  | { field: SetField; value: string[]; quantifier?: 'any' | 'none' }
  | { field: 'licence_valid_on'; value: string; as_of: string }
  | { field: 'age'; op: Cmp; value: number[]; as_of?: string }
  | { field: 'education_level'; value: string; accepts_equivalents?: string[] }
  | { field: 'enrolment_status'; value: string[] }
  | { field: 'grade_class'; value: string }
  | { field: 'experience_years'; op: Cmp; value: number[] }
  | { field: 'team'; detail?: string };
export type Cmp = 'gte' | 'lte' | 'gt' | 'lt' | 'between';

export type Rule =
  | { kind: 'pred'; id: string; label?: string; pred: Pred; evidence?: Evidence; verified?: boolean; strength?: 'required' | 'preferred' }
  | { kind: 'all' | 'any'; children: Rule[] }
  | { kind: 'not'; children: [Rule] }
  | { kind: 'if'; children: [Rule, Rule] };

export interface Profile {
  citizenship?: string[]; residence_country?: string; state_of_origin?: string; level?: string;
  licences?: string[]; field_of_study?: string[];
  licence_records?: Array<{ type: string; expires?: string }>;
  date_of_birth?: string; birth_year?: number;
  highest_credential?: { type: string };
  enrolment_status?: string;
  grade?: { class?: string; scale?: number; value?: number };
  experience_years?: number;
  interests?: string[]; preferred_types?: string[];
}
/** `today` is the evaluation date as a calendar date in Africa/Lagos (WAT) - see `todayWAT`.
 *  `as_of` is the cycle deadline (a date, or an ISO timestamp which is converted to its WAT date). */
export interface Ctx { today: string; as_of?: string }
export interface TraceLeaf {
  id: string; label?: string; status: Tri; reason: Reason | null; detail?: string;
  evidence?: Evidence; strength: 'required' | 'preferred';
}
interface PredResult { status: Tri; reason: Reason | null; detail?: string }

const and3 = (vals: Tri[]): Tri => vals.includes(F) ? F : vals.includes(U) ? U : T;
const or3 = (vals: Tri[]): Tri => vals.includes(T) ? T : vals.includes(U) ? U : F;
const not3 = (v: Tri): Tri => (v === T ? F : v === F ? T : U);

// ---------- dates (all calendar dates are Africa/Lagos, UTC+1 with no DST) ----------
const WAT_OFFSET_MS = 3_600_000;
/** The calendar date (YYYY-MM-DD) in Africa/Lagos for an instant. Use this, never `toISOString().slice(0, 10)` (UTC). */
export function todayWAT(now: Date | string | number = new Date()): string {
  const ms = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.parse(now);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + WAT_OFFSET_MS).toISOString().slice(0, 10);
}
const isIsoDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
/** A date or an ISO timestamp -> WAT calendar date, or null when unparseable. */
const toDay = (s: unknown): string | null => {
  if (isIsoDate(s)) return s;
  if (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(s)) { const d = todayWAT(s); return isIsoDate(d) ? d : null; }
  return null;
};

function ageOn(profile: Profile, asOf: string): { exact: boolean; min: number; max: number } | null {
  const ref = new Date(asOf + 'T00:00:00Z');
  if (profile.date_of_birth) {
    if (!isIsoDate(profile.date_of_birth)) return null;
    const b = new Date(profile.date_of_birth + 'T00:00:00Z');
    const a = ref.getUTCFullYear() - b.getUTCFullYear();
    const before = ref.getUTCMonth() < b.getUTCMonth() || (ref.getUTCMonth() === b.getUTCMonth() && ref.getUTCDate() < b.getUTCDate());
    const age = a - (before ? 1 : 0);
    return { exact: true, min: age, max: age };
  }
  if (typeof profile.birth_year === 'number' && Number.isFinite(profile.birth_year)) { const a = ref.getUTCFullYear() - profile.birth_year; return { exact: false, min: a - 1, max: a }; }
  return null;
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
/** U (null) when the operator or its bounds are not usable; otherwise the three-valued comparison. */
function cmpRange(range: { min: number; max: number }, op: unknown, v: unknown): Tri | null {
  if (!Array.isArray(v) || !CMP_OPS.includes(op as Cmp)) return null;
  if (op === 'between') { if (v.length !== 2 || !isNum(v[0]) || !isNum(v[1]) || v[0] > v[1]) return null; }
  else if (v.length !== 1 || !isNum(v[0])) return null;
  const test = (x: number) => op === 'gte' ? x >= v[0] : op === 'lte' ? x <= v[0] : op === 'lt' ? x < v[0] : op === 'gt' ? x > v[0] : x >= v[0] && x <= v[1];
  const a = test(range.min), b = test(range.max);
  return a && b ? T : !a && !b ? F : U;
}

const why = (status: Tri, reason: Reason | null, detail?: string): PredResult => ({ status, reason, detail });
const isStrArr = (x: unknown): x is string[] => Array.isArray(x) && x.length > 0 && x.every((s) => typeof s === 'string');
const NUMERIC_LEVEL = /^\d{3}L$/;

function evalSet(p: Extract<Pred, { field: SetField }>, profile: Profile): PredResult {
  const raw = profile[p.field];
  const have = raw == null ? null : Array.isArray(raw) ? raw : [raw];
  if (p.field === 'citizenship' || p.field === 'residence_country') {
    if (!Array.isArray(p.value) || !p.value.length || !Array.from(p.value).every(isCountryCode)) return why(U, REASON.UNKNOWN_OP, `${p.field}: invalid rule country code`);
    const q = p.quantifier === undefined ? 'any' : p.quantifier;
    if (q !== 'any' && q !== 'none') return why(U, REASON.UNKNOWN_OP, 'invalid country quantifier');
    if (!have || !have.length) return why(U, REASON.MISSING_PROFILE, p.field);
    if ((p.field === 'citizenship' && !Array.isArray(raw)) || (p.field === 'residence_country' && typeof raw !== 'string'))
      return why(U, REASON.PARTIAL_PROFILE, p.field);
    const codes = Array.from(have, profileCountryCode);
    const hit = codes.find((code) => code !== null && p.value.includes(code));
    if (hit) return q === 'any' ? why(T, null, `matches ${hit}`) : why(F, null, `holds excluded ${hit}`);
    if (codes.includes(null)) return why(U, REASON.PARTIAL_PROFILE, p.field);
    return q === 'any' ? why(F, null, 'no listed country held') : why(T, null, 'no excluded country held');
  }
  if (!have || have.length === 0) return why(U, REASON.MISSING_PROFILE, p.field);
  if (!isStrArr(p.value)) return why(U, REASON.UNKNOWN_OP, `${p.field}: rule value is not a list of codes`);
  const q = p.quantifier ?? 'any';
  if (q !== 'any' && q !== 'none') return why(U, REASON.UNKNOWN_OP, `unknown quantifier ${String(q)}`);
  const vocab = SET_VOCAB[p.field];
  const wild = WILDCARD[p.field];
  if (wild && p.value.includes(wild)) {
    return q === 'any' ? why(T, null, `rule accepts any ${p.field}`) : why(U, REASON.UNKNOWN_OP, `"${wild}" cannot be excluded`);
  }
  const hit = have.filter((h) => p.value.includes(h));
  if (q === 'none' && hit.length) return why(F, null, `holds excluded ${hit.join(',')}`);
  if (q === 'any' && hit.length) return why(T, null, `matches ${hit.join(',')}`);
  // No match. That is only a definite answer when every code involved is one we understand.
  const badRule = vocab ? p.value.filter((v) => !vocab.has(v)) : [];
  if (badRule.length) return why(U, REASON.UNKNOWN_OP, `${p.field}: unknown rule value ${badRule.join(',')}`);
  const badProfile = vocab ? have.filter((h) => !vocab.has(h)) : [];
  if (badProfile.length) return why(U, REASON.PARTIAL_PROFILE, `${p.field}: unrecognised profile value ${badProfile.join(',')}`);
  if (p.field === 'level') {
    if (have.some(h => p.value.some(v => graduateOverlap(h, v))))
      return why(U, REASON.EQUIVALENCE, 'Confirm which graduate stages the organiser accepts');
    // "final_year" is a position within 100L-600L, not a level of its own: it neither matches nor excludes numeric levels.
    const ruleNumeric = p.value.some((v) => NUMERIC_LEVEL.test(v));
    const haveNumeric = have.some((h) => NUMERIC_LEVEL.test(h));
    if ((have.includes('final_year') && ruleNumeric) || (haveNumeric && p.value.includes('final_year')))
      return why(U, REASON.PARTIAL_PROFILE, 'level (which year of study, and is it your final year?)');
  }
  return q === 'any' ? why(F, null, `none of ${have.join(',')} in list`) : why(T, null, 'no excluded value held');
}

function evalPred(p: Pred, profile: Profile, ctx: Ctx): PredResult {
  if (p == null || typeof p !== 'object') return why(U, REASON.UNKNOWN_OP, 'predicate missing');
  switch (p.field) {
    case 'citizenship': case 'residence_country': case 'state_of_origin': case 'level': case 'licences': case 'field_of_study':
      return evalSet(p, profile);
    case 'licence_valid_on': {
      const asOf = toDay(p.as_of);
      if (!asOf || typeof p.value !== 'string') return why(U, REASON.UNKNOWN_OP, 'licence rule needs a licence type and an as_of date');
      if (!profile.licence_records) return why(U, REASON.MISSING_PROFILE, 'licence_records');
      const ofType = profile.licence_records.filter((l) => l.type === p.value);
      if (!ofType.length) return why(F, null, `no ${p.value} licence`);
      const valid = ofType.filter((l) => toDay(l.expires) !== null && (toDay(l.expires) as string) >= asOf);
      if (valid.length) return why(T, null, `valid to ${valid.map((l) => l.expires).join(',')}`);
      if (ofType.some((l) => toDay(l.expires) === null)) return why(U, REASON.PARTIAL_PROFILE, 'licence expiry unknown');
      return why(F, null, `expired ${ofType.map((l) => l.expires).join(',')}`);
    }
    case 'age': {
      // Reference date: the rule's own as_of, else the cycle deadline, else the evaluation date (WAT).
      const asOf = toDay(p.as_of ?? ctx.as_of ?? ctx.today);
      if (!asOf) return why(U, REASON.UNKNOWN_OP, 'age reference date is not a valid date');
      const r = ageOn(profile, asOf);
      if (!r) return why(U, REASON.MISSING_PROFILE, 'date_of_birth');
      const s = cmpRange(r, p.op, p.value);
      if (s === null) return why(U, REASON.UNKNOWN_OP, `age: unsupported operator or bounds (${String(p.op)})`);
      return why(s, s === U ? REASON.PARTIAL_PROFILE : null, `age ${r.min}${r.exact ? '' : '-' + r.max} on ${asOf}`);
    }
    case 'education_level': {
      const ruleKey = normEdu(p.value);
      if (!ruleKey) return why(U, REASON.UNKNOWN_OP, `unknown education level ${String(p.value)}`);
      const ed = profile.highest_credential;
      if (!ed) return why(U, REASON.MISSING_PROFILE, 'highest_credential');
      const edKey = normEdu(ed.type);
      if (!edKey) return why(U, REASON.EQUIVALENCE, `credential "${String(ed.type)}" has no known level`);
      const accepted = Array.isArray(p.accepts_equivalents) ? p.accepts_equivalents.map((a) => normEdu(a)) : [];
      let level = EDU_LEVELS[edKey]; let contested = false;
      const eq = Object.hasOwn(EQUIVALENCE, edKey) ? EQUIVALENCE[edKey] : undefined;
      if (eq) { if (eq.status === 'standard' || accepted.includes(edKey)) level = Math.max(level, eq.level); else contested = true; }
      const need = EDU_LEVELS[ruleKey];
      if (level >= need) return why(T, null, `${edKey} >= ${ruleKey}`);
      if (contested && eq && eq.level >= need) return why(U, REASON.EQUIVALENCE, `${edKey} vs ${ruleKey} not stated by organiser`);
      return why(F, null, `${edKey} < ${ruleKey}`);
    }
    case 'enrolment_status': {
      if (!isStrArr(p.value)) return why(U, REASON.UNKNOWN_OP, 'enrolment_status: rule value is not a list');
      const allowed = p.value.map(enrolmentCode);
      if (allowed.includes(undefined)) return why(U, REASON.UNKNOWN_OP, 'Unrecognised enrolment requirement');
      if (!profile.enrolment_status) return why(U, REASON.MISSING_PROFILE, 'enrolment_status');
      const status = enrolmentCode(profile.enrolment_status);
      if (!status) return why(U, REASON.PARTIAL_PROFILE, 'enrolment_status');
      return why(allowed.includes(status) ? T : F, null, status);
    }
    case 'grade_class': {
      if (typeof p.value !== 'string' || !Object.hasOwn(GRADE_CLASSES, p.value)) return why(U, REASON.UNKNOWN_OP, `unknown grade class ${String(p.value)}`);
      const g = profile.grade;
      if (!g) return why(U, REASON.MISSING_PROFILE, 'grade');
      let cls = g.class;
      if (!cls && g.scale === 5 && isNum(g.value)) cls = (NG5_CLASS.find(([min]) => (g.value as number) >= min) ?? [0, 'pass'])[1];
      if (!cls) return why(U, REASON.SCALE, `no class mapping for ${g.scale}-point scale`);
      if (!Object.hasOwn(GRADE_CLASSES, cls)) return why(U, REASON.SCALE, `grade class "${cls}" not recognised`);
      return why(GRADE_CLASSES[cls] >= GRADE_CLASSES[p.value] ? T : F, null, `${cls} vs ${p.value}`);
    }
    case 'experience_years': {
      if (!isNum(profile.experience_years)) return why(U, REASON.MISSING_PROFILE, 'experience_years');
      const s = cmpRange({ min: profile.experience_years, max: profile.experience_years }, p.op, p.value);
      if (s === null) return why(U, REASON.UNKNOWN_OP, `experience_years: unsupported operator or bounds (${String(p.op)})`);
      return why(s, null, `${profile.experience_years}y`);
    }
    case 'team': return why(U, REASON.TEAM, p.detail ?? 'team-level requirement');
    default: return why(U, REASON.UNKNOWN_OP, `unsupported field ${String((p as { field?: unknown }).field)}`);
  }
}

export interface EvalOptions { strictUnverified?: boolean }

const isPreferred = (r: Rule): boolean => r.kind === 'pred' && r.strength === 'preferred';

// Only the internal tree can have a missing IF operand. Keep the other operand in place:
// IF(U, B) is U or B, and IF(A, U) is (not A) or U. Neither depends on a preference.
type RequiredRule = undefined | Extract<Rule, { kind: 'pred' }> |
  { kind: Exclude<Rule['kind'], 'pred'>; children: (RequiredRule | null)[] };

/** Remove preferences, returning null for any subtree with no required criteria. */
function stripPreferred(r: Rule): RequiredRule | null {
  // Reserve null for preferences. An invalid node (including a literal null) must still evaluate to U.
  if (r == null || typeof r !== 'object') return undefined;
  if (r.kind === 'pred') return isPreferred(r) ? null : r;
  if (!Array.isArray(r.children)) return r;
  if ((r.kind === 'all' || r.kind === 'any') && r.children.length === 0) return r;
  const kids = Array.from(r.children, stripPreferred);
  if (r.kind === 'all' || r.kind === 'any') {
    const kept = kids.filter((k) => k !== null);
    return kept.length ? { ...r, children: kept } : null;
  }
  if (r.kind === 'not' && kids.length === 1 && kids[0] === null) return null;
  if (r.kind === 'if' && kids.length === 2 && kids.every((k) => k === null)) return null;
  return { ...r, children: kids };
}
function preferredLeaves(r: Rule, out: Array<Extract<Rule, { kind: 'pred' }>> = []): Array<Extract<Rule, { kind: 'pred' }>> {
  if (r == null || typeof r !== 'object') return out;
  if (r.kind === 'pred') { if (isPreferred(r)) out.push(r); } else if (Array.isArray(r.children)) r.children.forEach((c) => preferredLeaves(c, out));
  return out;
}

interface Run { profile: Profile; ctx: Ctx; opts: EvalOptions; trace: TraceLeaf[]; status: Map<object, Tri>; leaf: Map<object, TraceLeaf> }

function structural(run: Run, id: string, detail: string): Tri {
  run.trace.push({ id, status: U, reason: REASON.UNKNOWN_OP, detail, strength: 'required' });
  return U;
}
function evalLeaf(rule: Extract<Rule, { kind: 'pred' }>, run: Run, force?: 'preferred'): TraceLeaf {
  let r: PredResult;
  try { r = evalPred(rule.pred, run.profile, run.ctx); } catch (e) { r = why(U, REASON.UNKNOWN_OP, 'rule could not be evaluated'); }
  let status = r.status; let reason = r.reason;
  if (run.opts.strictUnverified && rule.verified === false && status !== U) { status = U; reason = REASON.UNVERIFIED; }
  if (status === F && rule.verified === false) { status = U; reason = REASON.UNVERIFIED; }
  return { id: String(rule.id), label: rule.label, status, reason, detail: r.detail, evidence: rule.evidence, strength: force ?? 'required' };
}
function evalNode(rule: RequiredRule, run: Run): Tri {
  let status: Tri;
  if (rule == null || typeof rule !== 'object') return structural(run, 'rule_structure', 'rule node is not an object');
  if (rule.kind === 'pred') {
    const leaf = evalLeaf(rule, run);
    run.trace.push(leaf); run.leaf.set(rule, leaf);
    status = leaf.status;
  } else {
    const { kind, children: kids } = rule;
    if (!NODE_KINDS.includes(kind) || !Array.isArray(kids)) return structural(run, 'rule_structure', `unsupported rule node "${String(kind)}"`);
    const arity = kind === 'not' ? 1 : kind === 'if' ? 2 : 0;
    if (kids.length === 0 || (arity && kids.length !== arity))
      return structural(run, 'rule_structure', kids.length === 0 ? `empty ${String(kind)} group` : `${String(kind)} needs ${arity} child(ren)`);
    const vals = kids.map((c) => c === null
      ? structural(run, 'rule_structure', 'IF operand contains no required criteria')
      : evalNode(c, run));
    switch (kind) {
      case 'all': status = and3(vals); break;
      case 'any': status = or3(vals); break;
      case 'not': status = not3(vals[0]); break;
      default: status = or3([not3(vals[0]), vals[1]]); break;   // 'if'
    }
  }
  run.status.set(rule, status);
  return status;
}
function runRule(rule: Rule, profile: Profile, ctx: Ctx, opts: EvalOptions, trace: TraceLeaf[] = []) {
  const run: Run = { profile, ctx, opts, trace, status: new Map(), leaf: new Map() };
  const stripped = stripPreferred(rule);
  const status = stripped === null ? structural(run, 'rule_structure', 'no required criteria are listed') : evalNode(stripped, run);
  // Preferred leaves are evaluated for display only; they never enter the verdict.
  if (!opts.strictUnverified) for (const p of preferredLeaves(rule)) trace.push(evalLeaf(p, run, 'preferred'));
  return { status, trace, run, root: stripped };
}

export function evaluate(rule: Rule, profile: Profile, ctx: Ctx, trace: TraceLeaf[] = [], opts: EvalOptions = {}): { status: Tri; trace: TraceLeaf[] } {
  const r = runRule(rule, profile, ctx, opts, trace);
  return { status: r.status, trace: r.trace };
}

/** Leaves responsible for `node` having value `want` (F or T), following polarity through NOT and IF.
 *  A NOT that fails because its child is true names that child: it is the requirement the user trips over. */
function culprits(node: RequiredRule | null, want: 'T' | 'F', run: Run, out: Set<TraceLeaf>): void {
  if (node == null || typeof node !== 'object') return;
  if (node.kind === 'pred') { const l = run.leaf.get(node); if (l) out.add(l); return; }
  const kids = node.children;
  const val = (c: RequiredRule | null) => c == null ? U : run.status.get(c);
  switch (node.kind) {
    case 'all': kids.forEach((c) => { if (want === 'F' ? val(c) === F : true) culprits(c, want, run, out); }); break;
    case 'any': kids.forEach((c) => { if (want === 'T' ? val(c) === T : true) culprits(c, want, run, out); }); break;
    case 'not': culprits(kids[0], want === 'F' ? 'T' : 'F', run, out); break;
    case 'if': {
      const [a, b] = kids;
      if (want === 'F') { culprits(a, 'T', run, out); culprits(b, 'F', run, out); }
      else { if (val(a) === F) culprits(a, 'F', run, out); if (val(b) === T) culprits(b, 'T', run, out); }
      break;
    }
  }
}

export const VERDICT = {
  NOT_ELIGIBLE: 'not_eligible',
  ELIGIBLE_LISTED: 'meets_listed_criteria',
  NO_BLOCKERS: 'no_blockers_found',
  CHECK_SOURCE: 'check_official_page',
} as const;
export type Verdict = (typeof VERDICT)[keyof typeof VERDICT];

export interface EligibilityInput { eligibility?: { rule?: Rule; completeness?: 'complete' | 'partial' | 'none'; source_conflict?: boolean } }
export interface VerdictResult {
  verdict: Verdict; status: Tri;
  /** Only for `not_eligible`: the required leaves that made the rule false (polarity-aware). Empty otherwise. */
  failed: TraceLeaf[]; ask_user_for: string[];
  needs_source_check: Array<{ id: string; reason: Reason | null }>; team_requirements: string[];
  advantages: string[]; trace: TraceLeaf[]; note?: string;
}

const USER_REASONS: Array<Reason | null> = [REASON.MISSING_PROFILE, REASON.PARTIAL_PROFILE];

export function verdict(opportunity: EligibilityInput, profile: Profile, ctx: Ctx): VerdictResult {
  const empty = (v: Verdict, note: string): VerdictResult => ({ verdict: v, status: U, failed: [], ask_user_for: [], needs_source_check: [], team_requirements: [], advantages: [], trace: [], note });
  if (opportunity.eligibility?.source_conflict) return empty(VERDICT.CHECK_SOURCE, 'Sources disagree on eligibility; editor review pending.');
  const rule = opportunity.eligibility?.rule;
  if (!rule) return empty(VERDICT.CHECK_SOURCE, 'Eligibility not structured for this listing.');

  const first = runRule(rule, profile, ctx, {});
  let status = first.status; const trace = first.trace;
  // A definite result that changes when unverified leaves are treated as unknown depends on unverified evidence
  // (e.g. NOT over an unverified leaf that is true, or an unverified leaf that happens to match). It is shown as
  // "check the official page": never "not eligible" (P-03) and never "meets the listed criteria" (LOG-09).
  let dependsOnUnverified = false;
  if (status !== U && runRule(rule, profile, ctx, { strictUnverified: true }).status !== status) { status = U; dependsOnUnverified = true; }

  const required = trace.filter((t) => t.strength !== 'preferred');
  const userFixable = required.filter((t) => t.status === U && USER_REASONS.includes(t.reason));
  const team = required.filter((t) => t.status === U && t.reason === REASON.TEAM);
  const sourceUnknown: Array<{ id: string; reason: Reason | null }> = required
    .filter((t) => t.status === U && !userFixable.includes(t) && !team.includes(t)).map((t) => ({ id: t.id, reason: t.reason }));
  if (dependsOnUnverified) sourceUnknown.push({ id: 'unverified_dependency', reason: REASON.UNVERIFIED });

  let v: Verdict;
  if (status === F) v = VERDICT.NOT_ELIGIBLE;
  else if (status === T) v = opportunity.eligibility?.completeness === 'complete' ? VERDICT.ELIGIBLE_LISTED : VERDICT.NO_BLOCKERS;
  else v = sourceUnknown.length ? VERDICT.CHECK_SOURCE : VERDICT.NO_BLOCKERS;

  const failed = new Set<TraceLeaf>();
  if (v === VERDICT.NOT_ELIGIBLE && first.root) culprits(first.root, 'F', first.run, failed);

  return {
    verdict: v, status,
    failed: required.filter((t) => failed.has(t)),
    ask_user_for: [...new Set(userFixable.map((t) => t.detail ?? t.id))],
    needs_source_check: sourceUnknown,
    team_requirements: team.map((t) => t.detail ?? t.id),
    advantages: trace.filter((t) => t.strength === 'preferred' && t.status === T).map((t) => t.label ?? t.id),
    trace,
  };
}

// ---------- publish-time validation ----------
export interface RuleProblem {
  /** JSON-path-like location, e.g. `$.children[1].pred.value`. */
  path: string;
  code:
    | 'not_an_object' | 'unknown_kind' | 'empty_group' | 'bad_arity' | 'missing_id' | 'duplicate_id' | 'missing_pred'
    | 'unknown_field' | 'unknown_op' | 'bad_value' | 'unknown_value' | 'bad_date' | 'missing_evidence'
    | 'unknown_strength' | 'preferred_in_negation' | 'no_required_criteria' | 'age_without_as_of';
  message: string;
  /** `error` problems must block publishing; `warning` problems should be shown to the editor. */
  severity: 'error' | 'warning';
}

/** Structural and vocabulary check of a rule. Returns [] for a rule the engine can evaluate without any U caused by
 *  the rule itself. Publishers (admin console, catalogue check) must refuse a rule with any `error` problem. Never throws. */
export function validateRule(rule: unknown, source: 'authoring' | 'public-snapshot' = 'authoring'): RuleProblem[] {
  const out: RuleProblem[] = [];
  const ids = new Set<string>();
  let required = 0;
  const add = (path: string, code: RuleProblem['code'], message: string, severity: RuleProblem['severity'] = 'error') => { out.push({ path, code, message, severity }); };
  const vocabCheck = (path: string, field: string, vals: string[]) => {
    const vocab = SET_VOCAB[field]; const wild = WILDCARD[field];
    for (const v of vals) if (vocab && !vocab.has(v)) add(path, 'unknown_value', `"${v}" is not a ${field} code in the taxonomy`);
    if (field === 'citizenship' || field === 'residence_country') for (const v of vals) if (!isCountryCode(v)) add(path, 'unknown_value', `"${v}" is not an ISO 3166-1 alpha-2 country code`);
    return wild;
  };
  const checkPred = (p: Record<string, unknown>, path: string) => {
    const pp = path + '.pred';
    const field = p.field as string;
    if ((SET_FIELDS as readonly string[]).includes(field)) {
      if (!isStrArr(p.value)) { add(pp + '.value', 'bad_value', `${field} needs a non-empty list of codes`); return; }
      if (p.quantifier !== undefined && p.quantifier !== 'any' && p.quantifier !== 'none') add(pp + '.quantifier', 'bad_value', 'quantifier must be "any" or "none"');
      const wild = vocabCheck(pp + '.value', field, p.value);
      if (wild && p.quantifier === 'none' && p.value.includes(wild)) add(pp + '.value', 'bad_value', `"${wild}" cannot be excluded`);
      return;
    }
    switch (field) {
      case 'licence_valid_on':
        if (typeof p.value !== 'string' || !p.value) add(pp + '.value', 'bad_value', 'licence type must be a non-empty string');
        if (!toDay(p.as_of)) add(pp + '.as_of', 'bad_date', 'as_of must be a YYYY-MM-DD date');
        return;
      case 'age': case 'experience_years': {
        if (!CMP_OPS.includes(p.op as Cmp)) add(pp + '.op', 'unknown_op', `unsupported operator ${String(p.op)}`);
        else if (cmpRange({ min: 0, max: 0 }, p.op, p.value) === null) add(pp + '.value', 'bad_value', p.op === 'between' ? 'between needs [low, high] with low <= high' : `${String(p.op)} needs exactly one number`);
        if (field === 'age') {
          if (p.as_of !== undefined && !toDay(p.as_of)) add(pp + '.as_of', 'bad_date', 'as_of must be a YYYY-MM-DD date');
          if (p.as_of === undefined) add(pp, 'age_without_as_of', 'no as_of: age is measured at the cycle deadline when the listing has one, otherwise on the day of the check', 'warning');
        }
        return;
      }
      case 'education_level':
        if (!normEdu(p.value)) add(pp + '.value', 'unknown_value', `"${String(p.value)}" is not an education level (${Object.keys(EDU_LEVELS).join(', ')})`);
        if (p.accepts_equivalents !== undefined) {
          if (!Array.isArray(p.accepts_equivalents) || p.accepts_equivalents.some((a) => !normEdu(a))) add(pp + '.accepts_equivalents', 'unknown_value', 'accepts_equivalents must list known education levels');
        }
        return;
      case 'enrolment_status':
        if (!isStrArr(p.value)) add(pp + '.value', 'bad_value', 'enrolment_status needs a non-empty list');
        else if (p.value.some(value => !enrolmentCode(value))) add(pp + '.value', 'unknown_value', 'Use undergraduate, postgraduate or graduate for enrolment status');
        return;
      case 'grade_class':
        if (typeof p.value !== 'string' || !Object.hasOwn(GRADE_CLASSES, p.value)) add(pp + '.value', 'unknown_value', `grade class must be one of ${Object.keys(GRADE_CLASSES).join(', ')}`);
        return;
      case 'team': return;
      default: add(pp + '.field', 'unknown_field', `unsupported field ${String(p.field)} (known: ${PRED_FIELDS.join(', ')})`);
    }
  };
  const walk = (r: unknown, path: string, context?: 'not' | 'if') => {
    if (r == null || typeof r !== 'object' || Array.isArray(r)) { add(path, 'not_an_object', 'rule node must be an object'); return; }
    const n = r as Record<string, unknown>;
    if (n.kind === 'pred') {
      if (typeof n.id !== 'string' || !n.id) add(path + '.id', 'missing_id', 'every leaf needs a non-empty id');
      else if (ids.has(n.id)) add(path + '.id', 'duplicate_id', `duplicate leaf id "${n.id}"`);
      else ids.add(n.id);
      if (n.strength !== undefined && n.strength !== 'required' && n.strength !== 'preferred') add(path + '.strength', 'unknown_strength', 'strength must be "required" or "preferred"');
      if (n.strength === 'preferred') {
        if (context === 'if') add(path, 'preferred_in_negation', 'move the preferred criterion outside IF so both sides express required criteria');
        else if (context === 'not') add(path, 'preferred_in_negation', 'a preferred criterion under NOT is ignored', 'warning');
      } else required++;
      if (n.pred == null || typeof n.pred !== 'object') add(path + '.pred', 'missing_pred', 'leaf has no predicate');
      else checkPred(n.pred as Record<string, unknown>, path);
      if (n.verified !== false) {
        const ev = n.evidence as (Partial<Evidence> & { quote_hash?: unknown }) | undefined;
        const url = typeof ev?.url === 'string' && URL.canParse(ev.url) ? new URL(ev.url) : null;
        const quote = typeof ev?.quote === 'string' && !!ev.quote.trim();
        // A digest is evidence only after editorial review and public projection.
        const reference = source === 'public-snapshot' && ev?.quote === undefined &&
          typeof ev?.quote_hash === 'string' && /^[a-f0-9]{64}$/.test(ev.quote_hash);
        const valid = url?.protocol === 'https:' && !url.username && !url.password && !url.port && (quote || reference);
        if (!valid) add(path + '.evidence', 'missing_evidence', source === 'public-snapshot'
          ? 'a verified public leaf needs a source URL and a quote or valid quote hash'
          : 'a leaf that is not marked unverified needs evidence with a url and a quote');
      }
      return;
    }
    if (!(NODE_KINDS as readonly string[]).includes(n.kind as string)) { add(path + '.kind', 'unknown_kind', `unsupported node kind ${String(n.kind)}`); return; }
    if (!Array.isArray(n.children)) { add(path + '.children', 'bad_arity', 'children must be a list'); return; }
    if (n.children.length === 0) { add(path, 'empty_group', `empty ${String(n.kind)} group`); return; }
    const arity = n.kind === 'not' ? 1 : n.kind === 'if' ? 2 : 0;
    if (arity && n.children.length !== arity) add(path + '.children', 'bad_arity', `${String(n.kind)} needs exactly ${arity} child(ren)`);
    const childContext = n.kind === 'if' || context === 'if' ? 'if' : n.kind === 'not' ? 'not' : context;
    n.children.forEach((c, i) => walk(c, `${path}.children[${i}]`, childContext));
  };
  try {
    walk(rule, '$');
    if (!out.some((p) => p.severity === 'error') && required === 0) add('$', 'no_required_criteria', 'the rule lists no required criteria');
  } catch (e) { add('$', 'not_an_object', 'rule could not be inspected'); }
  return out;
}

type UrgencyBand = 'closed' | 'closing_now' | 'soon' | 'plan_now' | 'later' | 'rolling_or_unknown';
export function urgency(deadlineIso: string | null | undefined, nowIso: string): { band: UrgencyBand; days: number | null } {
  if (!deadlineIso) return { band: 'rolling_or_unknown', days: null };
  const ms = Date.parse(deadlineIso) - Date.parse(nowIso);
  const days = Math.floor(ms / 86_400_000);
  const band: UrgencyBand = ms < 0 ? 'closed' : days <= 3 ? 'closing_now' : days <= 14 ? 'soon' : days <= 45 ? 'plan_now' : 'later';
  return { band, days };
}
