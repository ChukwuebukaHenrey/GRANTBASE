import { validateRule } from '../../eligibility/src/engine.ts';

/** Build-time last line of defence for rules that have already reached the public view.
 *  Rules are optional. A present rule is excluded when the eligibility engine reports an
 *  error; warnings remain visible to editors and do not make a listing disappear. */
export function eligibilityRuleProblems(doc: { eligibility?: { rule?: unknown } | null }): string[] {
  const rule = doc.eligibility?.rule;
  if (rule === undefined || rule === null) return [];
  return validateRule(rule, 'public-snapshot')
    .filter((problem) => problem.severity === 'error')
    .map((problem) => `${problem.path}: ${problem.code} (${problem.message})`);
}
