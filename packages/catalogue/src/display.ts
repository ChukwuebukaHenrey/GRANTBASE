// Display rules for public pages: what the site may say about a listing, and which listings it may feature.
// Pure functions; no I/O. Pages only render what these return (docs/05-screens.md). Tested in test/display.test.ts.
// Principle (I3, ADR-31): never turn "not recorded" into a fact. Empty means "not specified", not "open to all".
import { freeToApply, browse, formatDeadline, listingBoundary, reviewExpiry, type PublicDoc } from './index.ts';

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

export const DISCIPLINE_LABEL: Record<string, string> = {
  general: 'Open to all disciplines', medicine_health: 'Medicine and health', law: 'Law and legal studies', engineering: 'Engineering',
  computing: 'Software and computing', ai_data: 'AI and data science', web3: 'Web3 and blockchain', business: 'Business, finance and entrepreneurship',
  agriculture: 'Agriculture and food', sciences: 'Natural sciences', environment: 'Environment and climate', education: 'Education',
  social_sciences: 'Social sciences and policy', arts_design: 'Arts, design and media', humanities: 'Humanities and languages',
  development: 'Social impact and development', vocational: 'Vocational trades and artisans',
};

/** Filter options built only from values present in live listings (docs/05 S2, QA-06), in taxonomy order. */
export function filterOptions(docs: PublicDoc[]): { types: string[]; disciplines: string[]; levels: string[] } {
  const order = (map: Record<string, string>) => (a: string, b: string) => {
    const keys = Object.keys(map); const ia = keys.indexOf(a), ib = keys.indexOf(b);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b);
  };
  const types = [...new Set(docs.map((d) => d.type))];
  const disciplines = [...new Set(docs.flatMap((d) => d.disciplines))].filter((d) => d !== 'general').sort(order(DISCIPLINE_LABEL));
  const levels = [...new Set(docs.flatMap((d) => d.levels))].filter((l) => l !== 'any').sort(order(LEVEL_LABEL));
  return { types, disciplines, levels };
}

export const disciplineLabel = (code: string) => label(DISCIPLINE_LABEL, code);
export const levelLabel = (code: string) => label(LEVEL_LABEL, code);
export const stateLabel = (code: string) => label(STATE_LABEL, code);

export const NOT_SPECIFIED ='Not specified by the organiser';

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
export function deadlineText(d: Pick<PublicDoc, 'deadline_at' | 'deadline_on' | 'rolling' | 'open_when_checked'>): string {
  if (d.deadline_at) return formatDeadline(d.deadline_at);
  if (d.deadline_on) return shortDate(d.deadline_on) + ' (time not stated)';
  if (d.open_when_checked) return 'Deadline not listed. Check with the organiser before applying.';
  return d.rolling ? 'Rolling: applications reviewed as they arrive' : 'Not announced';
}

const watShortDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric' });

/** Date only, in WAT, e.g. "3 Jan 2027". */
export function shortDate(iso: string): string {
  return watShortDate.format(new Date(iso));
}

/** True when the listing is published and its deadline (if any) has not passed. */
export function isOpen(d: Pick<PublicDoc, 'status' | 'deadline_at' | 'deadline_on' | 'open_when_checked'> & { last_checked_at?: string | null; opens_at?: string | null; opens_confirmed?: boolean }, nowIso: string): boolean {
  if (d.status !== 'published' || (d.opens_confirmed && !(Date.parse(d.opens_at ?? '') <= Date.parse(nowIso)))) return false;
  const end = listingBoundary(d) ?? reviewExpiry({ ...d, last_checked_at: d.last_checked_at ?? null });
  return !end || Date.parse(end) > Date.parse(nowIso);
}

export interface ClosedNotice { title: string; body: string }
/**
 * Closed banner (S3). Says only what the data supports (GB-F-030 / LOG-25): which cycle this was and when it closed.
 * "Usually runs every year" appears only when the programme is recorded as annual.
 */
export function closedNotice(d: Pick<PublicDoc, 'programme_name' | 'label' | 'deadline_at' | 'deadline_on'> & { recurring?: string | null }): ClosedNotice {
  const date = d.deadline_at ?? d.deadline_on;
  const when = date ? ` Its deadline was ${shortDate(date)}.` : '';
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
  else if (d.deadline_on) ld.endDate = d.deadline_on;
  if (d.org_name) ld.organizer = { '@type': 'Organization', name: d.org_name, url: d.official_url };
  const mode = MODE[d.participation_mode ?? ''];
  if (mode) ld.eventAttendanceMode = mode;
  const free = freeToApply(d);
  if (free !== null) ld.isAccessibleForFree = free;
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

// ---------------------------------------------------------------- Discover URL state (docs/05 S2; ADR-40)
export function normaliseText(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
/** Simple local search: every word of the query must appear in the listing text. Never broadens to "any word". */
export function matchesQuery(haystack: string, q: string): boolean {
  const words = normaliseText(q).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const text = normaliseText(haystack);
  const plurals: Record<string, string> = { scholarships: 'scholarship', fellowships: 'fellowship', grants: 'grant',
    internships: 'internship', competitions: 'competition', awards: 'award', programmes: 'programme' };
  return words.every((w) => text.includes(w) || (Object.hasOwn(plurals, w) && text.includes(plurals[w])));
}

export interface DiscoverState { q: string; type: string; discipline: string; level: string; closing: '' | 'week' | 'month'; nofee: boolean; fee: boolean; paid: boolean; placements: boolean; funded: boolean; sort: 'deadline' | 'recent' | 'relevance' }

/** Reads /discover?q=&type=&discipline=&level=&closing=&nofee=1&funded=1&sort=recent. Unknown values are dropped, never guessed. */
export function parseDiscover(params: URLSearchParams): DiscoverState {
  const closing = params.get('closing');
  const q = (params.get('q') ?? '').trim().slice(0, 200);
  const sort = params.get('sort');
  return { q, type: params.get('type') ?? '', discipline: params.get('discipline') ?? '',
    level: params.get('level') ?? '', closing: closing === 'week' || closing === 'month' ? closing : '',
    nofee: params.get('nofee') === '1' && params.get('fee') !== '1', fee: params.get('fee') === '1',
    paid: params.get('paid') === '1', placements: params.get('placements') === '1', funded: params.get('funded') === '1', sort: sort === 'recent' ? 'recent' : q && sort !== 'deadline' ? 'relevance' : 'deadline' };
}
/** The shareable query string for a state (defaults omitted, stable key order). */
export function discoverQuery(s: DiscoverState): string {
  const p = new URLSearchParams();
  if (s.q) p.set('q', s.q);
  for (const k of ['type', 'discipline', 'level', 'closing'] as const) if (s[k]) p.set(k, s[k]);
  if (s.nofee) p.set('nofee', '1');
  for (const k of ['funded', 'fee', 'paid', 'placements'] as const) if (s[k]) p.set(k, '1');
  if (s.sort === 'recent' || (s.q && s.sort === 'deadline')) p.set('sort', s.sort);
  const str = p.toString();
  return str ? `?${str}` : '';
}
/** Number of filters applied (shown on the mobile Filters button). Search text and sort are not filters. */
export function appliedFilterCount(s: DiscoverState): number {
  return [s.type, s.discipline, s.level, s.closing].filter(Boolean).length + [s.nofee, s.funded, s.fee, s.paid, s.placements].filter(Boolean).length;
}
