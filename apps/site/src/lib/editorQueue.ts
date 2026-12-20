import { daysLeft, listingBoundary, reviewExpiry, type PublicDoc } from '../../../../packages/catalogue/src/index.ts';
import { deadlineText } from '../../../../packages/catalogue/src/display.ts';
import { nextMidnightWAT } from '../scripts/deadline-updates';

export type QueueRow = Pick<PublicDoc, 'deadline_at' | 'deadline_on' | 'rolling' | 'open_when_checked' | 'last_checked_at' | 'label'> & {
  id: string; status: string; risk_score: number;
  programme: { name: string; slug: string };
};

// A draft has no weekly schedule. Staff must check the source before publishing
// even if a previous check is recorded. Only the live registration queue uses expiry.
export const reviewGroups = {
  soon:'Deadline in 0–7 days', later:'Later deadline', registration:'Check registration',
  missing:'Missing deadline', rolling:'Rolling', past:'Deadline passed',
};
export const weeklyGroups = { due:'Recheck now', next:'Due within 24 hours', scheduled:'Later checks' };

export function queueTiming(c: QueueRow, now: number) {
  if (c.open_when_checked && ['published','quarantined'].includes(c.status)) {
    const expiry = c.last_checked_at && reviewExpiry(c);
    const at = expiry ? Date.parse(expiry) : 0;
    const soon = at - 86_400_000;
    const group = at <= now ? 'due' : soon <= now ? 'next' : 'scheduled';
    return {
      group, order:at, refresh:soon > now ? soon : at > now ? at : Infinity,
      detail:expiry ? 'recheck by ' + new Date(at).toLocaleString('en-GB', {timeZone:'Africa/Lagos'}) + ' WAT' : 'No check recorded',
      flag:group === 'scheduled' ? '' : weeklyGroups[group],
    };
  }
  const boundary = listingBoundary(c);
  if (!boundary) {
    const group = c.open_when_checked ? 'registration' : c.rolling ? 'rolling' : 'missing';
    return {group, order:0, refresh:Infinity, detail:group === 'registration' ? 'Check registration before publishing' :
      group === 'rolling' ? 'Rolling' : 'Deadline unconfirmed', flag:''};
  }
  const at = Date.parse(boundary);
  const days = daysLeft(boundary, new Date(now).toISOString());
  const group = at <= now ? 'past' : days <= 7 ? 'soon' : 'later';
  return {
    group, order:group === 'past' ? -at : at, refresh:at > now ? Math.min(at, nextMidnightWAT(now)) : Infinity,
    detail:'Deadline ' + deadlineText(c),
    flag:group === 'past' ? 'Deadline passed' : group === 'later' ? '' :
      days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : 'Due in ' + days + ' days',
  };
}
