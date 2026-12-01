// Display rules for public pages: what the site may say about a listing, and which listings it may feature.
// Pure functions; no I/O. Pages only render what these return (docs/05-screens.md). Tested in test/display.test.ts.
// Principle (I3, ADR-31): never turn "not recorded" into a fact. Empty means "not specified", not "open to all".
import { browse, formatDeadline, type PublicDoc } from './index.ts';

export const LEVEL_LABEL: Record<string, string> = {
  secondary: 'Secondary school', pre_university: 'Awaiting university admission', '100L': '100 level', '200L': '200 level',
  '300L': '300 level', '400L': '400 level', '500L': '500 level', '600L': '600 level', final_year: 'Final year', graduate: 'Graduate',
  nysc: 'NYSC corps member', masters: "Master's", phd: 'PhD', postdoc: 'Postdoctoral', early_career: 'Early-career professional',
  professional: 'Experienced professional', any: 'Any level',
};

/** ISO 3166-2:NG codes without the prefix (docs/08-taxonomy.md). */
export const STATE_LABEL: Record<string, string> = {
  AB: 'Abia', AD: 'Adamawa', AK: 'Akwa Ibom', AN: 'Anambra', BA: 'Bauchi', BY: 'Bayelsa', BE: 'Benue', BO: 'Borno', CR: 'Cross River',
  DE: 'Delta', EB: 'Ebonyi', ED: 'Edo', EK: 'Ekiti', EN: 'Enugu', FC: 'Federal Capital Territory', GO: 'Gombe', IM: 'Imo', JI: 'Jigawa',
  KD: 'Kaduna', KN: 'Kano', KT: 'Katsina', KE: 'Kebbi', KO: 'Kogi', KW: 'Kwara', LA: 'Lagos', NA: 'Nasarawa', NI: 'Niger', OG: 'Ogun',
  ON: 'Ondo', OS: 'Osun', OY: 'Oyo', PL: 'Plateau', RI: 'Rivers', SO: 'Sokoto', TA: 'Taraba', YO: 'Yobe', ZA: 'Zamfara',
};

export const NOT_SPECIFIED = 'Not specified by the organiser';

export const FUNDING_LABEL: Record<string, string> = { full: 'Fully funded', partial: 'Partly funded', none: 'No funding' };

const label = (map: Record<string, string>, code: string) => map[code] ?? code.replaceAll('_', ' ');

/** "Who can apply: level". Empty levels are shown as not specified, never as "Any level" (GB-F-030). */
export function levelsText(levels: string[]): string {
  if (!levels.length) return NOT_SPECIFIED;
  return levels.map((l) => label(LEVEL_LABEL, l)).join(', ');
}

/** State-of-origin restriction, or null when none is recorded (the column is state of origin, not residence: ADR-31). */
export function statesText(states: string[]): string | null {
  if (!states.length) return null;
  return `State of origin: ${states.map((s) => label(STATE_LABEL, s)).join(', ')}`;
}

export function fundingText(level: string | null | undefined): string | null {
  return level ? FUNDING_LABEL[level] ?? null : null;
}

/** Deadline line for the facts list and cards. */
export function deadlineText(d: Pick<PublicDoc, 'deadline_at' | 'rolling'>): string {
  if (d.deadline_at) return formatDeadline(d.deadline_at);
  return d.rolling ? 'Rolling: applications reviewed as they arrive' : 'Not announced';
}

/** Date only, in WAT, e.g. "3 Jan 2027". */
export function shortDate(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
}

/** True when the listing is published and its deadline (if any) has not passed. */
export function isOpen(d: Pick<PublicDoc, 'status' | 'deadline_at'>, nowIso: string): boolean {
  if (d.status !== 'published') return false;
  return !d.deadline_at || Date.parse(d.deadline_at) > Date.parse(nowIso);
}

export interface ClosedNotice { title: string; body: string }
/**
 * Closed banner (S3). Says only what the data supports (GB-F-030 / LOG-25): which cycle this was and when it closed.
 * "Usually runs every year" appears only when the programme is recorded as annual.
 */
export function closedNotice(d: Pick<PublicDoc, 'programme_name' | 'label' | 'deadline_at'> & { recurring?: string | null }): ClosedNotice {
  const when = d.deadline_at ? ` Its deadline was ${shortDate(d.deadline_at)}.` : '';
  const again = d.recurring === 'annual' ? ` ${d.programme_name} usually runs every year.` : '';
  return { title: 'Applications have closed.', body: `This page shows a past cycle (${d.label}).${when}${again}` };
}

const MODE: Record<string, string> = {
  remote: 'https://schema.org/OnlineEventAttendanceMode',
  in_person: 'https://schema.org/OfflineEventAttendanceMode',
  hybrid: 'https://schema.org/MixedEventAttendanceMode',
};
/** Event JSON-LD with only recorded facts: attendance mode only when participation_mode is known (GB-F-030). */
export function listingJsonLd(d: PublicDoc, pageUrl: string): Record<string, unknown> {
  const ld: Record<string, unknown> = { '@context': 'https://schema.org', '@type': 'Event', name: d.programme_name, description: d.summary, url: pageUrl };
  if (d.opens_at) ld.startDate = d.opens_at;
  if (d.deadline_at) ld.endDate = d.deadline_at;
  if (d.org_name) ld.organizer = { '@type': 'Organization', name: d.org_name, url: d.official_url };
  const mode = MODE[d.participation_mode ?? ''];
  if (mode) ld.eventAttendanceMode = mode;
  ld.isAccessibleForFree = !d.fee_required;
  if (d.status !== 'published') ld.eventStatus = 'https://schema.org/EventScheduled';
  return ld;
}

/**
 * Home page selection (homepage contract): one spotlight plus up to `n` featured cards, drawn only from open,
 * published, organic rows. Sponsored cycles are excluded so payment never buys an organic slot. Order is deadline
 * order (soonest first); the featured row prefers a mix of types but never invents filler: fewer rows → fewer cards.
 */
export function homeSelection(docs: PublicDoc[], nowIso: string, opts: { exclude?: Iterable<string>; n?: number } = {}): { spotlight: PublicDoc | null; featured: PublicDoc[] } {
  const exclude = new Set(opts.exclude ?? []);
  const n = opts.n ?? 3;
  const open = browse(docs, {}, nowIso).filter((d) => isOpen(d, nowIso) && !exclude.has(d.cycle_id));
  const [spotlight = null, ...rest] = open;
  const featured: PublicDoc[] = []; const seen = new Set<string>();
  for (const d of rest) if (featured.length < n && !seen.has(d.type)) { featured.push(d); seen.add(d.type); }
  for (const d of rest) if (featured.length < n && !featured.includes(d)) featured.push(d);
  return { spotlight, featured };
}

export interface Placement { placement_id: string; cycle_id: string; slot: string; label?: string | null; starts_at: string; ends_at: string }
/** Active paid placements for a slot, resolved to open listings. Kept separate from organic results (I13, I23). */
export function placementsFor(slot: string, placements: Placement[], docs: PublicDoc[], nowIso: string): PublicDoc[] {
  const now = Date.parse(nowIso);
  const byId = new Map(docs.map((d) => [d.cycle_id, d]));
  const out: PublicDoc[] = [];
  for (const p of placements) {
    if (p.slot !== slot || Date.parse(p.starts_at) > now || Date.parse(p.ends_at) <= now) continue;
    const d = byId.get(p.cycle_id);
    if (d && isOpen(d, nowIso) && !out.includes(d)) out.push(d);
  }
  return out;
}

/** Opportunity types offered as home-page category shortcuts (homepage contract). */
export const HOME_CATEGORIES = [
  { type: 'scholarship', title: 'Scholarships', hint: 'Study and funding' },
  { type: 'grant', title: 'Grants', hint: 'Ideas and enterprise' },
  { type: 'internship', title: 'Internships', hint: 'Early-career experience' },
  { type: 'fellowship', title: 'Fellowships', hint: 'Research and development' },
] as const;
