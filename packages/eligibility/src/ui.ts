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

export interface FitView { badge: string; tone: string; line: string; reasons: string[]; ask: string[] }

/** What the "Check my fit" panel shows. Never claims eligibility from an unverified or conflicting rule. */
export function fitView(e: SnapshotEligibility | null | undefined, completeness: string | null | undefined, profile: Profile, today: string): FitView {
  const r: VerdictResult = verdict(inputFromSnapshot(e, completeness), profile, { today });
  const c = VERDICT_COPY[r.verdict];
  return { badge: c.badge, tone: c.tone, line: c.line,
    reasons: r.failed.map((f) => f.label ?? f.detail ?? f.id), ask: r.ask_user_for };
}
