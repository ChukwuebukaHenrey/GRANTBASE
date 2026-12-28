// Controlled vocabulary shared by the eligibility engine and validateRule.
// Single source of truth for the taxonomy values a rule or profile may use. The three code lists below are
// copied from db/migrations/0004_seed_taxonomy.sql (docs/08-taxonomy.md); test V-TAX asserts they stay equal.
// Codes are permanent (docs/08), so a copy cannot silently drift without that test failing.

export const DISCIPLINE_CODES = [
  'general', 'medicine_health', 'law', 'engineering', 'computing', 'ai_data', 'web3', 'business', 'agriculture',
  'sciences', 'environment', 'education', 'social_sciences', 'arts_design', 'humanities', 'development', 'vocational',
] as const;

export const STUDY_LEVEL_CODES = [
  'secondary', 'pre_university', '100L', '200L', '300L', '400L', '500L', '600L', 'final_year', 'graduate', 'nysc',
  'masters', 'phd', 'postdoc', 'early_career', 'professional', 'any',
] as const;

export const NG_STATE_CODES = [
  'AB', 'AD', 'AK', 'AN', 'BA', 'BY', 'BE', 'BO', 'CR', 'DE', 'EB', 'ED', 'EK', 'EN', 'FC', 'GO', 'IM', 'JI', 'KD', 'KN',
  'KT', 'KE', 'KO', 'KW', 'LA', 'NA', 'NI', 'OG', 'ON', 'OS', 'OY', 'PL', 'RI', 'SO', 'TA', 'YO', 'ZA',
] as const;

export const DISCIPLINES: ReadonlySet<string> = new Set(DISCIPLINE_CODES);
export const STUDY_LEVELS: ReadonlySet<string> = new Set(STUDY_LEVEL_CODES);
export const NG_STATES: ReadonlySet<string> = new Set(NG_STATE_CODES);

// These are separate categories in the published enrolment rules. A study level
// alone cannot tell us whether someone is currently enrolled.
export const ENROLMENT_STATUS = {
  undergraduate: 'Undergraduate student',
  postgraduate: 'Postgraduate student',
  graduate: 'Graduate (no longer enrolled)',
} as const;
export function enrolmentCode(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const code = value.trim().toLowerCase();
  return Object.hasOwn(ENROLMENT_STATUS, code) ? code : undefined;
}

const graduateStages = new Set(['nysc', 'masters', 'phd', 'postdoc']);
/** A single study-level choice cannot resolve whether the organiser includes this group. */
export function graduateOverlap(a: string, b: string): boolean {
  return (a === 'graduate' && graduateStages.has(b)) || (b === 'graduate' && graduateStages.has(a));
}

/** Qualification ladder used by `education_level` rules and `highest_credential.type` profile values.
 *  `secondary`, `masters` and `phd` are also study_level codes; `phd` is stored as `doctorate` here. */
export const EDU_LEVELS: Record<string, number> = { secondary: 1, ond: 2, nce: 2, hnd: 3, bachelor: 4, pgd: 4.5, masters: 5, doctorate: 6 };
/** Spellings accepted for the same qualification (taxonomy code or older engine spelling -> canonical key). */
export const EDU_ALIASES: Record<string, string> = { master: 'masters', phd: 'doctorate' };
export const normEdu = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const k = Object.hasOwn(EDU_ALIASES, v) ? EDU_ALIASES[v] : v;
  return Object.hasOwn(EDU_LEVELS, k) ? k : undefined;
};

export const GRADE_CLASSES: Record<string, number> = { first: 4, upper_second: 3, lower_second: 2, third: 1, pass: 0 };

/** Predicate fields, comparison operators and node kinds the engine understands. */
export const SET_FIELDS = ['citizenship', 'residence_country', 'state_of_origin', 'level', 'licences', 'field_of_study'] as const;
export const PRED_FIELDS = [...SET_FIELDS, 'licence_valid_on', 'age', 'education_level', 'enrolment_status', 'grade_class', 'experience_years', 'team'] as const;
export const CMP_OPS = ['gte', 'lte', 'gt', 'lt', 'between'] as const;
export const NODE_KINDS = ['pred', 'all', 'any', 'not', 'if'] as const;
