// Bridges the published snapshot to the engine and owns the user-facing verdict copy (docs/06-eligibility.md §5).
// The copy is part of the product's safety case: no verdict may promise eligibility the source does not state.
import { verdict, type EligibilityInput, type Profile, type Rule, type VerdictResult, VERDICT } from './engine.ts';

export interface SnapshotEligibility { rule: Rule; verified: boolean; source_conflict: boolean; version: number }

/** A rule that has not been encoded by two people (verified=false) is never used for a verdict. */
export function inputFromSnapshot(e: SnapshotEligibility | null | undefined, completeness: string | null | undefined): EligibilityInput {
  if (!e || !e.verified) return {};
  return { eligibility: { rule: e.rule, source_conflict: e.source_conflict,
    completeness: completeness === 'complete' ? 'complete' : completeness === 'partial' ? 'partial' : 'none' } };
}

export const VERDICT_COPY: Record<string, { badge: string; tone: 'ok' | 'neutral' | 'urgent' | 'danger'; line: string }> = {
  [VERDICT.ELIGIBLE_LISTED]: { badge: 'You meet the listed criteria', tone: 'ok',
    line: 'Based on what you told us, you meet every requirement the organiser lists. They may still check things we can\'t, so read the official page before you apply.' },
  [VERDICT.NO_BLOCKERS]: { badge: 'Nothing rules you out', tone: 'neutral',
    line: 'We found nothing in the listed requirements that rules you out, but the organiser\'s list may not be complete. Read the official page before you apply.' },
  [VERDICT.CHECK_SOURCE]: { badge: 'Check the official page', tone: 'urgent',
    line: 'We can\'t tell from the information we have. Read the requirements on the official page.' },
  [VERDICT.NOT_ELIGIBLE]: { badge: 'Doesn\'t match your profile', tone: 'danger',
    line: 'Based on what you told us, one or more listed requirements don\'t match. If your profile is out of date, update it and check again.' },
};

export interface FitView { badge: string; tone: string; line: string; reasons: string[]; ask: string[]; advantages: string[] }

/** What the "Check my fit" panel shows. Never claims eligibility from an unverified or conflicting rule.
 *  `reasons` lists unmet required criteria and is non-empty only for the "doesn't match" badge; unknowns are
 *  returned in `ask` (things the user can add to their profile), never as failures. `today` is the WAT calendar
 *  date (use `todayWAT`); `deadline` is the cycle deadline (date or ISO timestamp) used to measure age. */
export function fitView(e: SnapshotEligibility | null | undefined, completeness: string | null | undefined, profile: Profile, today: string, deadline?: string | null): FitView {
  const r: VerdictResult = verdict(inputFromSnapshot(e, completeness), profile, deadline ? { today, as_of: deadline } : { today });
  const fields: Record<string,string> = { citizenship:'Citizenship', state_of_origin:'State of origin', level:'Study level', enrolment_status:'Enrolment status' };
  const c = r.status === 'U' && r.verdict === VERDICT.NO_BLOCKERS && r.ask_user_for.length
    ? { badge:'More information needed', tone:'neutral', line:'We cannot check this requirement without more details. You can also check the official page.' }
    : VERDICT_COPY[r.verdict];
  const notEligible = r.verdict === VERDICT.NOT_ELIGIBLE;
  return { badge: c.badge, tone: c.tone, line: c.line,
    reasons: notEligible ? r.failed.map((f) => f.label ?? f.evidence?.quote ?? f.detail ?? f.id) : [],
    ask: notEligible ? [] : r.ask_user_for.map(field => fields[field] ?? field.replaceAll('_', ' ')),
    advantages: r.advantages };
}
