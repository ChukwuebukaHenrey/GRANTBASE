// Grantbase eligibility engine (v3). Pure, deterministic, no AI at match time.
// Three-valued (Kleene) logic: 'T' satisfied, 'F' definitively not satisfied, 'U' cannot be decided.
// Every 'U' carries a reason and an owner (user, source or team) so the UI can say why and who can fix it.
// Spec: docs/06-eligibility.md. Behaviour is pinned by engine.test.ts and engine.property.test.ts.

export type Tri = 'T' | 'F' | 'U';
export const T: Tri = 'T', F: Tri = 'F', U: Tri = 'U';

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

export const LEVELS: Record<string, number> = { secondary: 1, ond: 2, nce: 2, hnd: 3, bachelor: 4, pgd: 4.5, master: 5, doctorate: 6 };
export const EQUIVALENCE: Record<string, { level: number; status: 'standard' | 'contested' }> = {
  hnd: { level: LEVELS.bachelor, status: 'contested' },
  pgd: { level: LEVELS.bachelor, status: 'standard' },
};
const NG5_CLASS: Array<[number, string]> = [[4.5, 'first'], [3.5, 'upper_second'], [2.4, 'lower_second'], [1.5, 'third']];
const CLASS_RANK: Record<string, number> = { first: 4, upper_second: 3, lower_second: 2, third: 1, pass: 0 };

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
export interface Ctx { today: string }
export interface TraceLeaf {
  id: string; label?: string; status: Tri; reason: Reason | null; detail?: string;
  evidence?: Evidence; strength: 'required' | 'preferred';
}
interface PredResult { status: Tri; reason: Reason | null; detail?: string }

const and3 = (vals: Tri[]): Tri => vals.includes(F) ? F : vals.includes(U) ? U : T;
const or3 = (vals: Tri[]): Tri => vals.includes(T) ? T : vals.includes(U) ? U : F;
const not3 = (v: Tri): Tri => (v === T ? F : v === F ? T : U);

function ageOn(profile: Profile, asOf: string): { exact: boolean; min: number; max: number } | null {
  const ref = new Date(asOf + 'T00:00:00Z');
  if (profile.date_of_birth) {
    const b = new Date(profile.date_of_birth + 'T00:00:00Z');
    const a = ref.getUTCFullYear() - b.getUTCFullYear();
    const before = ref.getUTCMonth() < b.getUTCMonth() || (ref.getUTCMonth() === b.getUTCMonth() && ref.getUTCDate() < b.getUTCDate());
    const age = a - (before ? 1 : 0);
    return { exact: true, min: age, max: age };
  }
  if (profile.birth_year) { const a = ref.getUTCFullYear() - profile.birth_year; return { exact: false, min: a - 1, max: a }; }
  return null;
}

function cmpRange(range: { min: number; max: number }, op: Cmp, v: number[]): Tri {
  const test = (x: number) => op === 'gte' ? x >= v[0] : op === 'lte' ? x <= v[0] : op === 'lt' ? x < v[0] : op === 'gt' ? x > v[0] : x >= v[0] && x <= v[1];
  const a = test(range.min), b = test(range.max);
  return a && b ? T : !a && !b ? F : U;
}

function evalPred(p: Pred, profile: Profile, ctx: Ctx): PredResult {
  const why = (status: Tri, reason: Reason | null, detail?: string): PredResult => ({ status, reason, detail });
  switch (p.field) {
    case 'citizenship': case 'residence_country': case 'state_of_origin': case 'level': case 'licences': case 'field_of_study': {
      const raw = profile[p.field];
      const have = raw == null ? null : Array.isArray(raw) ? raw : [raw];
      if (!have || have.length === 0) return why(U, REASON.MISSING_PROFILE, p.field);
      const hit = have.filter((h) => p.value.includes(h));
      const q = p.quantifier ?? 'any';
      if (q === 'any') return why(hit.length ? T : F, null, hit.length ? `matches ${hit.join(',')}` : `none of ${have.join(',')} in list`);
      if (q === 'none') return why(hit.length ? F : T, null, hit.length ? `holds excluded ${hit.join(',')}` : 'no excluded value held');
      return why(U, REASON.UNKNOWN_OP, String(q));
    }
    case 'licence_valid_on': {
      if (!profile.licence_records) return why(U, REASON.MISSING_PROFILE, 'licence_records');
      const lic = profile.licence_records.find((l) => l.type === p.value);
      if (!lic) return why(F, null, `no ${p.value} licence`);
      if (!lic.expires) return why(U, REASON.PARTIAL_PROFILE, 'licence expiry unknown');
      return why(lic.expires >= p.as_of ? T : F, null, `expires ${lic.expires}`);
    }
    case 'age': {
      const asOf = p.as_of ?? ctx.today;
      const r = ageOn(profile, asOf);
      if (!r) return why(U, REASON.MISSING_PROFILE, 'date_of_birth');
      const s = cmpRange(r, p.op, p.value);
      return why(s, s === U ? REASON.PARTIAL_PROFILE : null, `age ${r.min}${r.exact ? '' : '-' + r.max} on ${asOf}`);
    }
    case 'education_level': {
      const ed = profile.highest_credential;
      if (!ed) return why(U, REASON.MISSING_PROFILE, 'highest_credential');
      const accepted = p.accepts_equivalents ?? [];
      let level = LEVELS[ed.type] ?? 0; let contested = false;
      const eq = EQUIVALENCE[ed.type];
      if (eq) { if (eq.status === 'standard' || accepted.includes(ed.type)) level = eq.level; else contested = true; }
      if (level >= LEVELS[p.value]) return why(T, null, `${ed.type} >= ${p.value}`);
      if (contested && eq && eq.level >= LEVELS[p.value]) return why(U, REASON.EQUIVALENCE, `${ed.type} vs ${p.value} not stated by organiser`);
      return why(F, null, `${ed.type} < ${p.value}`);
    }
    case 'enrolment_status': {
      if (!profile.enrolment_status) return why(U, REASON.MISSING_PROFILE, 'enrolment_status');
      return why(p.value.includes(profile.enrolment_status) ? T : F, null, profile.enrolment_status);
    }
    case 'grade_class': {
      const g = profile.grade;
      if (!g) return why(U, REASON.MISSING_PROFILE, 'grade');
      let cls = g.class;
      if (!cls && g.scale === 5 && typeof g.value === 'number') cls = (NG5_CLASS.find(([min]) => (g.value as number) >= min) ?? [0, 'pass'])[1];
      if (!cls) return why(U, REASON.SCALE, `no class mapping for ${g.scale}-point scale`);
      return why(CLASS_RANK[cls] >= CLASS_RANK[p.value] ? T : F, null, `${cls} vs ${p.value}`);
    }
    case 'experience_years': {
      if (profile.experience_years == null) return why(U, REASON.MISSING_PROFILE, 'experience_years');
      return why(cmpRange({ min: profile.experience_years, max: profile.experience_years }, p.op, p.value), null, `${profile.experience_years}y`);
    }
    case 'team': return why(U, REASON.TEAM, p.detail ?? 'team-level requirement');
  }
}

export interface EvalOptions { strictUnverified?: boolean }

export function evaluate(rule: Rule, profile: Profile, ctx: Ctx, trace: TraceLeaf[] = [], opts: EvalOptions = {}): { status: Tri; trace: TraceLeaf[] } {
  if (rule.kind === 'pred') {
    const r = evalPred(rule.pred, profile, ctx);
    let status = r.status; let reason = r.reason;
    if (opts.strictUnverified && rule.verified === false && status !== U) { status = U; reason = REASON.UNVERIFIED; }
    if (status === F && rule.verified === false) { status = U; reason = REASON.UNVERIFIED; }
    const strength = rule.strength ?? 'required';
    trace.push({ id: rule.id, label: rule.label, status, reason, detail: r.detail, evidence: rule.evidence, strength });
    return { status: strength === 'preferred' ? T : status, trace };
  }
  const kids = rule.children.map((c) => evaluate(c, profile, ctx, trace, opts).status);
  let status: Tri;
  switch (rule.kind) {
    case 'all': status = and3(kids); break;
    case 'any': status = or3(kids); break;
    case 'not': status = not3(kids[0]); break;
    case 'if': status = or3([not3(kids[0]), kids[1]]); break;
  }
  return { status, trace };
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
  verdict: Verdict; status: Tri; failed: TraceLeaf[]; ask_user_for: string[];
  needs_source_check: Array<{ id: string; reason: Reason | null }>; team_requirements: string[];
  advantages: string[]; trace: TraceLeaf[]; note?: string;
}

const USER_REASONS: Array<Reason | null> = [REASON.MISSING_PROFILE, REASON.PARTIAL_PROFILE];

export function verdict(opportunity: EligibilityInput, profile: Profile, ctx: Ctx): VerdictResult {
  const empty = (v: Verdict, note: string): VerdictResult => ({ verdict: v, status: U, failed: [], ask_user_for: [], needs_source_check: [], team_requirements: [], advantages: [], trace: [], note });
  if (opportunity.eligibility?.source_conflict) return empty(VERDICT.CHECK_SOURCE, 'Sources disagree on eligibility; editor review pending.');
  const rule = opportunity.eligibility?.rule;
  if (!rule) return empty(VERDICT.CHECK_SOURCE, 'Eligibility not structured for this listing.');

  const first = evaluate(rule, profile, ctx);
  let status = first.status; const trace = first.trace;
  // An F that disappears when unverified leaves are treated as unknown depends on unverified evidence
  // (e.g. NOT over an unverified leaf that is true). It must not be shown as "not eligible". (Found by P-03.)
  let dependsOnUnverified = false;
  if (status === F && evaluate(rule, profile, ctx, [], { strictUnverified: true }).status !== F) { status = U; dependsOnUnverified = true; }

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

  return {
    verdict: v, status,
    failed: required.filter((t) => t.status === F),
    ask_user_for: [...new Set(userFixable.map((t) => t.detail ?? t.id))],
    needs_source_check: sourceUnknown,
    team_requirements: team.map((t) => t.detail ?? t.id),
    advantages: trace.filter((t) => t.strength === 'preferred' && t.status === T).map((t) => t.label ?? t.id),
    trace,
  };
}

export type UrgencyBand = 'closed' | 'closing_now' | 'soon' | 'plan_now' | 'later' | 'rolling_or_unknown';
export function urgency(deadlineIso: string | null | undefined, nowIso: string): { band: UrgencyBand; days: number | null } {
  if (!deadlineIso) return { band: 'rolling_or_unknown', days: null };
  const ms = Date.parse(deadlineIso) - Date.parse(nowIso);
  const days = Math.floor(ms / 86_400_000);
  const band: UrgencyBand = ms < 0 ? 'closed' : days <= 3 ? 'closing_now' : days <= 14 ? 'soon' : days <= 45 ? 'plan_now' : 'later';
  return { band, days };
}

export function relevance(opp: { disciplines?: string[]; type?: string; local?: boolean }, profile: Profile): number {
  const interests = new Set(profile.interests ?? []);
  const hits = (opp.disciplines ?? []).filter((d) => interests.has(d)).length;
  const typeHit = opp.type && (profile.preferred_types ?? []).includes(opp.type) ? 1 : 0;
  return hits * 2 + typeHit + (opp.local ? 1 : 0);   // ordering key only; never shown to users
}
