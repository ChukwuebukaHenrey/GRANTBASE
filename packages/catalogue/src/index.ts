import { offersRecipientPayment, type BenefitEvidence } from './recipient-payments.ts';
// Catalogue helpers shared by the site build, admin and Worker. Pure functions; no I/O.
// Spec: docs/02-database.md (catalogue), docs/05-screens.md (deadline display), v1 §14.4 (risk rules).

/** URL slug: lowercase ASCII, hyphen-separated, max 80 chars. Matches the DB check on programme.slug. */
export function slugify(input: string): string {
  return input.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/g, '');
}

const WAT = 'Africa/Lagos';
// Reuse the two fixed formats across cards, countdown refreshes and deadline filters.
const watDeadline = new Intl.DateTimeFormat('en-GB', {
  timeZone: WAT, weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});
const watCalendar = new Intl.DateTimeFormat('en-CA', { timeZone: WAT, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Formats a deadline for display in West Africa Time, e.g. "Fri 12 Feb 2027, 23:59 WAT". */
export function formatDeadline(iso: string): string {
  const d = new Date(iso);
  const parts = watDeadline.formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('weekday')} ${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')} WAT`;
}

/** Whole calendar days until the deadline in WAT (0 = today). Negative when past. */
export function daysLeft(deadlineIso: string, nowIso: string): number {
  const ymd = (iso: string) => watCalendar.format(new Date(iso));
  const a = Date.parse(ymd(nowIso) + 'T00:00:00Z'), b = Date.parse(ymd(deadlineIso) + 'T00:00:00Z');
  return Math.round((b - a) / 86_400_000);
}

/** Badge beside a deadline (docs/05 Dates): "Closes in N days" · "Closes today" · "Closes tomorrow" · "Closed" ·
 *  "Rolling" (no fixed deadline) · "Deadline not announced" (no date and not rolling; QA-03). A recorded date wins over
 *  the rolling flag, because the date is the stronger fact. Recomputed in the browser from data attributes (GB-F-024). */
export function countdownLabel(deadlineIso: string | null, nowIso: string, rolling = false): string {
  if (!deadlineIso) return rolling ? 'Rolling' : 'Deadline not announced';
  if (Date.parse(deadlineIso) <= Date.parse(nowIso)) return 'Closed';
  const d = daysLeft(deadlineIso, nowIso);
  if (d === 0) return 'Closes today';
  if (d === 1) return 'Closes tomorrow';
  return `Closes in ${d} days`;
}

/** Tone for the countdown badge: urgent when it closes within 7 days, closed once past. Text always carries the meaning. */
export function countdownTone(deadlineIso: string | null, nowIso: string): 'urgent' | 'closed' | 'neutral' {
  if (!deadlineIso) return 'neutral';
  if (Date.parse(deadlineIso) <= Date.parse(nowIso)) return 'closed';
  return daysLeft(deadlineIso, nowIso) <= 7 ? 'urgent' : 'neutral';
}

// ---------------------------------------------------------------- fraud risk score (rules, not ML)
export interface RiskInput {
  text: string;                       // source text the editor pasted or extracted
  official_url: string; apply_url?: string | null; contact_email?: string | null;
  org_domain?: string | null; known_funder_domains?: string[];
  claims_government?: boolean; source_is_official_api?: boolean; org_previously_verified?: boolean;
}
export interface RiskResult { score: number; signals: string[]; action: 'quarantine' | 'second_review' | 'normal' }

const FEE_PATTERN = /\b(processing|registration|verification|application|admin(istrative)?)\s+fee\b|\bpay\s+(a\s+)?fee\b|\bfee\s+of\s+(₦|n|ngn)\s?\d/i;
const FREEMAIL = /@(gmail|yahoo|hotmail|outlook|aol|proton(mail)?|ymail)\.(com|co\.uk|me)$/i;
const SHORTENERS = /^(bit\.ly|tinyurl\.com|t\.co|goo\.gl|is\.gd|cutt\.ly|rb\.gy|shorturl\.at)$/i;

export function host(url: string | null | undefined): string | null {
  const m = /^https?:\/\/([^/:?#]+)/i.exec(url ?? '');
  return m ? m[1].toLowerCase() : null;
}
function onDomain(h: string | null, domain: string | null | undefined): boolean {
  return !!h && !!domain && (h === domain || h.endsWith('.' + domain));
}
/** Levenshtein distance, used for lookalike-domain detection. */
export function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

export function riskScore(r: RiskInput): RiskResult {
  let score = 0; const signals: string[] = [];
  const add = (n: number, s: string) => { score += n; signals.push(s); };
  if (FEE_PATTERN.test(r.text)) add(50, 'mentions a fee payment');
  if (r.contact_email && FREEMAIL.test(r.contact_email) && r.org_domain) add(25, 'free-mail contact for an institutional programme');
  const h = host(r.apply_url ?? r.official_url);
  if (r.org_domain && !onDomain(h, r.org_domain)) add(25, 'link is off the organisation domain');
  if (h && (r.known_funder_domains ?? []).some((k) => k !== h && !h.endsWith('.' + k) && editDistance(h.replace(/^www\./, ''), k) <= 2)) add(40, 'lookalike of a known funder domain');
  if (r.claims_government && !(h ?? '').endsWith('.gov.ng')) add(40, 'claims government affiliation without a .gov.ng link');
  if (h && SHORTENERS.test(h)) add(20, 'URL shortener used as official link');
  if (r.source_is_official_api) add(-30, 'official API source');
  if (r.org_previously_verified) add(-20, 'organisation previously verified');
  score = Math.max(0, score);
  return { score, signals, action: score >= 40 ? 'quarantine' : score >= 20 ? 'second_review' : 'normal' };
}

/** Editorial category visibility rule (v1 §5.2): a discipline shows in navigation only when it has
 *  at least 15 live cycles and at least 3 published in the last 14 days. */
export function disciplineVisible(live: number, newIn14Days: number): boolean {
  return live >= 15 && newIn14Days >= 3;
}

// ---------------------------------------------------------------- browse (site build + client filters)
/** One public catalogue entry: the approved snapshot plus live status (v_public_cycle.doc). */
export interface PublicDoc {
  cycle_id: string; programme_slug: string; programme_name: string; type: string; disciplines: string[]; summary: string;
  org_name: string | null; label: string; deadline_at: string | null; deadline_on?: string | null; open_when_checked?: boolean; rolling: boolean; opens_at: string | null;
  benefit: string | null; funding_level: string | null; fee_required: boolean; fee_note: string | null;
  levels: string[]; eligible_states: string[]; eligible_nationalities: string[]; participation_mode: string | null;
  official_url: string; apply_url: string | null; last_checked_at: string | null; status: 'published' | 'closed' | 'archived'; recurring?: string | null;
  version_id: number; evidence?: BenefitEvidence[]; eligibility?: { rule: unknown; verified: boolean; source_conflict: boolean; version: number } | null;
}
/** Internal WAT boundary for sorting and day badges only. Never a stated application time. */
export function listingBoundary(d: Pick<PublicDoc, 'deadline_at' | 'deadline_on'>): string | null {
  return d.deadline_at ?? (d.deadline_on ? d.deadline_on + 'T23:59:59.999+01:00' : null);
}
export function reviewExpiry(d: Pick<PublicDoc, 'open_when_checked' | 'last_checked_at'>): string | undefined {
  if (!d.open_when_checked) return;
  return new Date(d.last_checked_at ? Date.parse(d.last_checked_at) + 7 * 86400000 : 0).toISOString();
}
// When staff have recorded a caveat instead of confirming the cost, avoid
// promising free entry in the search filters, metadata and listing.
export function freeToApply(d: { fee_required?: unknown; fee_note?: unknown }): boolean | null {
  if (d.fee_required === true) return false;
  return d.fee_required === false && !d.fee_note ? true : null;
}

export interface BrowseQuery { type?: string; discipline?: string; level?: string; state?: string;
  closing?: 'week' | 'month'; noFee?: boolean; feeRequired?: boolean; recipientPayment?: boolean; fullyFunded?: boolean; includeClosed?: boolean; sort?: 'deadline' | 'recent' }

/** The facts a filter looks at. Shared by browse() (build time) and the Discover page script (data attributes on each card),
 *  so the client filter cannot drift from the tested rule (docs/CANONICAL_SPEC "browse page must mirror browse"). */
export interface FilterFacts { type: string; disciplines: string[]; levels: string[]; states: string[]; deadline: string | null; free: boolean | null; recipientPayment?: boolean; funding?: string | null }

/** One listing against the filters. Empty levels/states never exclude (docs/08); "closing" needs a dated deadline. */
export function matchesFilters(f: FilterFacts, q: BrowseQuery, nowIso: string): boolean {
  if (q.type && f.type !== q.type) return false;
  if (q.discipline && !f.disciplines.includes(q.discipline) && !f.disciplines.includes('general')) return false;
  if (q.level && f.levels.length > 0 && !f.levels.includes(q.level) && !f.levels.includes('any')) return false;
  if (q.state && f.states.length > 0 && !f.states.includes(q.state)) return false;
  if (q.noFee && f.free !== true) return false;
  if (q.feeRequired && f.free !== false) return false;
  if (q.recipientPayment && !f.recipientPayment) return false;
  if (q.fullyFunded && f.funding !== 'full') return false;
  const horizon = q.closing === 'week' ? 7 : q.closing === 'month' ? 31 : Infinity;
  if (horizon !== Infinity) {
    if (!f.deadline) return false;
    const days = (Date.parse(f.deadline) - Date.parse(nowIso)) / 86_400_000;
    if (days < 0 || days > horizon) return false;
  }
  return true;
}

/** Sort used by Discover: deadline soonest first with undated last, or newest version first for `recent`. */
export function compareListings(sort: BrowseQuery['sort'], a: { deadline: string | null; version: number; name: string }, b: { deadline: string | null; version: number; name: string }): number {
  if (sort === 'recent') return b.version - a.version;
  const dl = (x: { deadline: string | null }) => (x.deadline ? Date.parse(x.deadline) : Number.MAX_SAFE_INTEGER);
  return dl(a) - dl(b) || a.name.localeCompare(b.name);
}

/** Filter + sort used by /discover. Closed items are hidden unless asked for; rolling items sort after dated ones. */
export function browse(docs: PublicDoc[], q: BrowseQuery, nowIso: string): PublicDoc[] {
  const facts = (d: PublicDoc): FilterFacts => ({ type: d.type, disciplines: d.disciplines, levels: d.levels, states: d.eligible_states, deadline: listingBoundary(d), funding: d.funding_level, free: freeToApply(d), recipientPayment: offersRecipientPayment(d.evidence) });
  const key = (d: PublicDoc) => ({ deadline: listingBoundary(d), version: d.version_id, name: d.programme_name });
  return docs.filter((d) => {
    const expires = reviewExpiry(d);
    const active = d.status === 'published' && (!expires || Date.parse(expires) > Date.parse(nowIso));
    return (q.includeClosed || active) && matchesFilters(facts(d), q, nowIso);
  })
    .sort((a, b) => compareListings(q.sort, key(a), key(b)));
}

/** Display labels for opportunity types. Keys must equal opp_type codes in the seed migration (test C-TAX). */
export const TYPE_LABEL: Record<string, string> = {
  scholarship: 'Scholarship',
  fellowship: 'Fellowship',
  internship: 'Internship',
  siwes: 'SIWES / industrial training',
  graduate_programme: 'Graduate programme',
  job: 'Job',
  grant: 'Grant',
  competition: 'Competition',
  hackathon: 'Hackathon',
  conference: 'Conference',
  training: 'Training',
  bootcamp: 'Bootcamp',
  award: 'Award',
  exchange: 'Exchange programme',
  research: 'Research position',
  accelerator: 'Accelerator / incubator',
  volunteer: 'Volunteering',
  other: 'Other',
};
