import { createHash } from 'node:crypto';
import { freeToApply, listingBoundary, type PublicDoc } from '../../catalogue/src/index.ts';
import { deadlineText, disciplineLabel, levelsText, shortDate, statesText } from '../../catalogue/src/display.ts';
import { cyclePath } from '../../catalogue/src/routes.ts';
import { isCountryCode, profileCountryCode } from '../../eligibility/src/countries.ts';
import { todayWAT, verdict, type Rule } from '../../eligibility/src/engine.ts';
import { DISCIPLINES, NG_STATES, STUDY_LEVELS } from '../../eligibility/src/vocab.ts';
import { safeTarget } from '../../platform/src/index.ts';
import type { Card, CardItem, Post } from './types.ts';

const HOUR = 3_600_000;
const SAMPLE_HOST = /(?:\.example|(?:^|\.)example\.org)$/;
const RESERVED_HOST = /(?:^|\.)(example\.(?:com|org|net)|example|test|invalid|localhost|local|internal)$/;
const REDIRECT_HOST = /(?:^|\.)(bit\.ly|tinyurl\.com|t\.co|goo\.gl|is\.gd|cutt\.ly|rb\.gy|shorturl\.at|wa\.me|t\.me|linktr\.ee)$/;
const SITE_HOSTS = new Set(['grantbase.ng', 'www.grantbase.ng', 'staging.grantbase.ng', 'grantbase-staging.pages.dev']);
const FIXTURE = /GRANTBASE-FIXTURE|\[TEST FIXTURE\]|\(TEST\)/i;
const UNSAFE_COPY = /[<>*_~`@\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\b(?:https?|ftp|file|data|javascript|mailto|www):|\/\/|[\p{L}\p{N}-]+\.[\p{L}]{2,}\b/iu;
const UNKNOWN = /^(?:(?:not (?:yet )?(?:stated|announced|confirmed|specified|available)|unknown|tbc|tbd|n\/a|none|see (?:the )?(?:website|(?:official )?page)|sample evidence\b.*)[.!]?|[-–—]+)$/i;
const NO_FEE = /\b(?:no|without|zero|free of)\s+(?:(?:a|an|any|the)\s+)?(?:(?:application|admission|processing|registration|screening|verification|administrative)\s+)?fees?\b|\b(?:application|admission|processing|registration|screening|verification|administrative)\s+fees?\s+(?:(?:is|are)\s+)?(?:waived|not required)\b|\bfree to apply\b|\b(?:the )?applications?(?: process)? (?:is |are )?free(?: of charge)?\b/gi;
const FEE = /\b(?:application|admission|processing|registration|screening|verification|administrative)\s+(?:fees?|charges?)\b|\b(?:application|registration)(?:s| process)?\s+(?:is|are)\s+not free\b|\b(?:pay|payment of|requires?)\s+(?:(?:a|an|the|any)\s+)?(?:fees?|deposit)\b|\b(?:pay|payment of|fees? of)\s+(?:₦|NGN|USD|\$|£|€)\s*\d|\b(?:non[- ]refundable|mandatory)\s+(?:fees?|charges?|payments?|deposit)\b/i;
const OPEN_CONFLICT = /\b(?:(?:this |the )?(?:scholarship )?(?:applications?|application (?:period|portal)|registration)\s+(?:(?:is|are|has|have)\s+)?(?:now\s+|currently\s+|already\s+)?(?:closed|ended|not yet open|not open|yet to open|suspended)|no longer accepting applications|deadline (?:has |is )?(?:passed|unconfirmed))\b/i;
const FUNDING = /\b(?:tuition|stipend|allowance|bursary|discount|waiver|fully funded|full[- ]board|accommodation|housing|research materials|books|insurance|award of|living costs|travel expenses)\b|(?:[₦$€£¥]|\b(?:NGN|USD|EUR|GBP|JPY)\s*)\d/i;
const NO_FUNDING = /\b(?:no (?:financial )?funding|unfunded|funding (?:is )?(?:unconfirmed|not (?:available|stated|confirmed)|to be announced))\b/i;
const NEGATED_AWARD = /\bno\s+(?:full |monthly )?(?:tuition|housing|accommodation|insurance|stipend|allowance|meals?|books)\b/i;
const FUNDING_ITEMS = [
  /\btuition\b/i, /\b(?:full tuition|tuition (?:is )?(?:in full|fully covered))\b/i,
  /\b(?:housing|accommodation|lodging)\b/i, /\bmeals?\b/i, /\b(?:stipend|allowance)\b/i,
  /\binsurance\b/i, /\b(?:equipment|laptop)\b/i, /\b(?:books|learning materials)\b/i,
  /\b(?:travel supplement|travel allowance|airfare|flights?)\b/i,
  /\b(?:waiver|waives?|won't have to pay)\b/i, /\bparticipation costs?\b/i,
  /\bresearch materials\b/i, /\bfieldwork\b/i, /\btransport\b/i, /\bfull[- ]board\b/i, /\bfully funded\b/i,
  /\bbursary\b/i, /\bdiscount\b/i, /\bliving (?:costs|expenses)\b/i,
];
const MONEY = /([₦$€£¥]|\b(?:NGN|USD|EUR|GBP|JPY)\b)\s*(\d+(?:[,.]\d+)*)|(\d+(?:[,.]\d+)*)\s*(NGN|USD|EUR|GBP|JPY)\b/gi;
const CURRENCY: Record<string, string> = { '₦': 'NGN', '$': 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY' };
const MONTH = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const DAY = '\\d{1,2}(?:st|nd|rd|th)?';
const QUOTED_DATE = new RegExp(`\\b(?:deadline(?: for submission)?|closing date|closes?)\\s*:?\\s*(?:(?:is|on)\\s+)?(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day[ ,]+)?(\\d{4}-\\d{2}-\\d{2}|${DAY}\\s+${MONTH}\\s+\\d{4}|${MONTH}\\s+${DAY},?\\s+\\d{4})\\b`, 'i');
const NIGERIA = /\bNigeria(?:n(?:s)?)?\b/i;
const NIGERIAN_AUDIENCE = /\b(?:Nigerians|Nigerian (?:citizens?|applicants?|nationals?|students?|residents?|graduates?|teachers?)|(?:eligible|qualified|young) Nigerian|(?:citizens?|applicants?|nationals?|students?|residents?|candidates?) (?:of|from|in|living in) Nigeria)\b/i;
const WORLDWIDE = /\b(?:all (?:nationalities|countries)|any (?:nationality|country)|(?:students|applicants|candidates) worldwide|regardless of nationality)\b/i;
const LIMITED = /\b(?:not (?:all|any|open)|except|excluding|restricted|only)\b/i;
const INCLUDES_NIGERIA = /\b(?:(?:all|any) African (?:countries|students|citizens|nationals)|(?:students|applicants|candidates|nationals|citizens) from any country in (?:sub[- ]Saharan )?Africa|all non[- ]EU\/non[- ]EEA countries)\b/i;
const EXCLUDES_NIGERIA = /\b(?:except(?: for)?|excluding|excludes?|not (?:open|available) to|non[- ])\s*Nigeria(?:n(?:s)?)?\b|\bNigeria(?:n(?:s)?)?\b[^.?!]{0,20}\b(?:ineligible|excluded|not (?:eligible|allowed))\b|\b(?:not eligible|ineligible|excluded)\b[^.?!]{0,25}\bNigeria(?:n(?:s)?)?\b/i;
const EXCLUSIVE_AREA = /\b(?:only|exclusively)\s+(?:(?:for|to)\s+)?(?:citizens|nationals|residents|applicants|students)\s+(?:of|from|in)\b|\b(?:citizens|nationals|residents|applicants|students)\s+(?:of|from|in)\b[^.?!]{1,40}\bonly\b/i;
const countryNames = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
const join = new Intl.ListFormat('en-GB');

// These columns are present on public database snapshots but optional in the shared catalogue type.
type EditorialDoc = PublicDoc & {
  eligible_residence?: string[]; opens_confirmed?: boolean; official_domain?: string | null; allowed_domains?: string[];
  deadline_tz?: string;
};
type Candidate = { path: string; slug: string; cycle: string; item: CardItem; compactEligibility: string; remaining: number; checkedAt: number; version: number };

function safeUrl(raw: unknown, demo: boolean): URL | null {
  if (typeof raw !== 'string' || /[\p{Cc}\p{Cf}<>"']/u.test(raw)) return null;
  const domain = /^https:\/\/([a-z\d.-]+)(?=[/?#]|$)/i.exec(raw)?.[1].toLowerCase();
  if (!domain || !/\.[a-z][a-z\d-]*$/.test(domain) || /(?:^|\.)xn--/.test(domain) || REDIRECT_HOST.test(domain)) return null;
  if (demo ? !SAMPLE_HOST.test(domain) : RESERVED_HOST.test(domain)) return null;
  const safe = safeTarget(raw, { allowedHosts: [domain] });
  return safe.ok ? new URL(safe.href) : null;
}

function text(value: unknown): string | null {
  if (typeof value !== 'string' || UNSAFE_COPY.test(value.normalize('NFKC'))) return null;
  const clean = value.trim().replace(/\s+/g, ' ');
  return clean && !UNKNOWN.test(clean) ? clean : null;
}

function calendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function timestamp(value: unknown): number {
  return typeof value === 'string' && calendarDate(value.slice(0, 10)) &&
    /^T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value.slice(10))
    ? Date.parse(value) : NaN;
}

function deadlineAgrees(doc: EditorialDoc, quotes: string[]): boolean {
  return quotes.every(quote => {
    const match = QUOTED_DATE.exec(quote);
    const token = match?.[1] ?? (/^\d{4}-\d{2}-\d{2}$/.test(quote) ? quote : null);
    if (!token) return true;
    const date = /^\d{4}-/.test(token) ? new Date(`${token}T00:00:00Z`) :
      new Date(`${token.replace(/(\d)(?:st|nd|rd|th)\b/i, '$1')} UTC`);
    if (!Number.isFinite(date.getTime())) return false;
    const quotedDay = date.toISOString().slice(0, 10);
    if (/^\d{4}-/.test(token) && quotedDay !== token) return false;
    if (doc.deadline_on) return doc.deadline_on === quotedDay;
    // A local organiser cutoff can occur on a different calendar day in WAT.
    const suffix = match ? quote.slice(match.index + match[0].length).split(/\bdeadline\b/i, 1)[0] : '';
    const explicitZone = suffix.match(/\b(?:UTC|GMT|WAT)\b/i)?.[0].toUpperCase();
    const timeZone = explicitZone === 'WAT' ? 'Africa/Lagos' : explicitZone ?? doc.deadline_tz ?? 'Africa/Lagos';
    try {
      const localDate = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
      return localDate.format(timestamp(doc.deadline_at)) === quotedDay;
    } catch {
      return false;
    }
  });
}

function supportsFunding(benefit: string, quotes: string[]): boolean {
  const source = quotes.filter(q => !NO_FUNDING.test(q) && !NEGATED_AWARD.test(q)).join(' ');
  if (!FUNDING.test(source)) return false;
  const award = benefit.split(/(?<=[.!?])\s+/).filter(line => !/^Plan to pay\b/i.test(line)).join(' ');
  if (FUNDING_ITEMS.some(item => item.test(award) && !item.test(source))) return false;
  const amounts = (value: string) => [...value.matchAll(MONEY)].map(([, prefix, amount, suffixAmount, suffix]) => {
    const unit = (prefix ?? suffix).toUpperCase();
    return (CURRENCY[unit] ?? unit) + (amount ?? suffixAmount).replaceAll(',', '');
  });
  const knownAmounts = amounts(source);
  const knownNumbers = (source.match(/\d+(?:[,.]\d+)*/g) ?? []).map(n => n.replaceAll(',', ''));
  return amounts(award).every(amount => knownAmounts.includes(amount)) &&
    (award.match(/\d+(?:[,.]\d+)*/g) ?? []).every(n => knownNumbers.includes(n.replaceAll(',', '')));
}

function knowsFee(doc: PublicDoc): boolean {
  const note = doc.fee_note ?? '';
  const feeText = [note, doc.summary, doc.benefit, ...(doc.evidence ?? []).map(e => e.quote)].filter(Boolean).join('\n');
  if (doc.fee_review || doc.fee_required !== false || FEE.test(feeText.replace(NO_FEE, ' ')) || /\b(?:no application fee|free to apply)\b[^.!?]*\b(?:except|unless|if)\b/i.test(note)) return false;
  // Extra costs (such as visa or test charges) don't require payment to submit the application.
  return freeToApply(doc) === true || /\b(?:no application fee|free to apply|application (?:is free|process is free))\b/i.test(note);
}

function formatCountries(codes: string[]): string {
  return join.format([...new Set(codes)].map(code => countryNames.of(code) ?? code));
}

function nigeriaIsListed(quote: string): boolean {
  if (NIGERIAN_AUDIENCE.test(quote) || INCLUDES_NIGERIA.test(quote)) return true;
  const countries = quote.replace(/\.$/, '').split(',').map(profileCountryCode);
  return countries.every(Boolean) && countries.includes('NG');
}

const degreeCriterion = 'first class or upper second class (2.1) bachelor’s degree, or an internationally recognised equivalent';
const finalYearCriterion = 'applicants in the final year of their bachelor’s degree may apply';
const degreeWithFinalYear = '1st or 2:1 bachelor’s degree or internationally recognised equivalent. Final-year students may apply.';
const compactDegreeWithFinalYear = '1st/2:1 bachelor’s or equivalent. Final-year students may apply.';

// Edits are keyed to the full approved source wording so changed evidence never inherits an old claim.
const editedCriteria = new Map([
  [degreeCriterion, '1st or 2:1 bachelor’s degree or internationally recognised equivalent'],
  ['must be ranked among the top 10,000 universities worldwide by the webometrics ranking of world universities', 'Your university must be in the Webometrics top 10,000'],
  [finalYearCriterion, 'Final-year bachelor’s students can apply'],
  ['an undergraduate degree in physics and/or math. in exceptional cases, students with other degrees may be considered', 'Physics or maths degree. Other degrees may be considered'],
  ['required for certain international students: elp (toefl, ielts, c1 advanced, c2 proficiency)', 'English test required for some international applicants'],
  ['hold a university degree with a minimum of second class upper, obtained no earlier than five years ago.', 'At least a 2:1 degree earned in the past five years'],
  ['have completed the mandatory national youth service corps (nysc) scheme.', 'Completed NYSC'],
  ["bachelor's degree in mathematics, applied mathematics, physics, engineering", 'Bachelor’s degree in maths, applied maths, physics or engineering'],
  ['those who have already benefited from an erasmus mundus joint master (emjm) scholarship are not eligible to apply for an additional scholarship.', 'Previous Erasmus Mundus Joint Master scholarship recipients are ineligible'],
]);

function eligibilityLines(doc: EditorialDoc, quotes: string[]): { lines: string[]; compact: string } | null {
  const { eligible_nationalities: nations, eligible_states: states, levels, disciplines } = doc;
  const residence = doc.eligible_residence ?? [];
  if (![nations, residence, states, levels, disciplines].every(Array.isArray)) return null;
  if (![...nations, ...residence].every(isCountryCode) || states.some(s => !NG_STATES.has(s)) ||
      levels.some(l => !STUDY_LEVELS.has(l)) || disciplines.some(d => !DISCIPLINES.has(d))) return null;
  if ((nations.length && !nations.includes('NG')) || (residence.length && !residence.includes('NG')) ||
      quotes.some(q => EXCLUDES_NIGERIA.test(q) || EXCLUSIVE_AREA.test(q) && !NIGERIA.test(q) && !INCLUDES_NIGERIA.test(q))) return null;

  const lines: string[] = [];
  if (nations.length) lines.push(nations.length === 1 ? 'Nigerian citizens' : `Citizens of ${formatCountries(nations)}`);
  if (residence.length) lines.push(`Residents of ${formatCountries(residence)}`);
  const stateRequirement = statesText(states);
  if (stateRequirement) lines.push(stateRequirement);

  if (!lines.length) {
    if (quotes.some(q => WORLDWIDE.test(q) && !LIMITED.test(q))) lines.push('Open to applicants worldwide');
    else if (quotes.some(nigeriaIsListed)) lines.push('Applicants from Nigeria can apply');
    else return null;
  }

  // Lead with the organiser's actual entry requirements, over the broader catalogue filter tags.
  const criteria = quotes.map(quote => quote.toLowerCase());
  const combineDegree = criteria.includes(degreeCriterion) && criteria.includes(finalYearCriterion);
  const specifics = quotes.flatMap(q => {
    const key = q.toLowerCase();
    if (combineDegree && key === degreeCriterion) return [degreeWithFinalYear];
    if (combineDegree && key === finalYearCriterion) return [];
    const edited = editedCriteria.get(key);
    if (edited) return [edited];
    // Subjectless fragments can change meaning when removed from their original context.
    if (WORLDWIDE.test(q) || q.length > 112 ||
        !/^(?:Applicants?|Candidates?|Students?|Graduates?|Teachers?)\b/i.test(q) ||
        !/\b(?:degree|diploma|years?|grades?|CGPA|experience|university|NYSC|studying|English|IELTS|TOEFL|required|resid(?:e|ing|ent|ence))\b/i.test(q)) return [];
    return [q];
  });
  for (const line of specifics) {
    if (lines.length === 3) break;
    if (!lines.includes(line)) lines.push(line);
  }
  if (lines.length < 3) {
    const fields = disciplines.filter(d => d !== 'general');
    if (levels.length && !levels.includes('any')) lines.push(levelsText(levels));
    if (fields.length && lines.length < 3) lines.push(join.format(fields.map(disciplineLabel)));
  }
  const primary = lines[1] ?? lines[0];
  const compact = primary === degreeWithFinalYear ? compactDegreeWithFinalYear : primary;
  return { lines, compact };
}

function candidate(doc: EditorialDoc, now: number, demo: boolean): Candidate | null {
  if (doc.status !== 'published' || doc.type !== 'scholarship' || doc.rolling || doc.open_when_checked ||
      (doc.eligibility && (doc.eligibility.source_conflict || !doc.eligibility.verified))) return null;
  if (doc.eligibility?.rule && verdict({ eligibility: { rule: doc.eligibility.rule as Rule } },
    { citizenship: ['NG'], residence_country: 'NG' }, { today: todayWAT(now) }).status === 'F') return null;
  const title = text(doc.programme_name);
  const benefit = text(doc.benefit);
  if (!title || !benefit || doc.funding_level === 'none' || !FUNDING.test(benefit) || NO_FUNDING.test(benefit) ||
      typeof doc.summary !== 'string' || /[<>\p{Cf}]/u.test(doc.summary) ||
      (!demo && ('fixture_marker' in doc || [title, doc.org_name, doc.summary, benefit].some(s => s && FIXTURE.test(s))))) return null;
  const evidence = doc.evidence;
  if (!Array.isArray(evidence) || !evidence.every((e): e is typeof e & {quote:string} =>
      !!e && typeof e.field === 'string' && typeof e.quote === 'string' && !!e.quote.trim() &&
      !!safeUrl(e.url, demo) && (demo || !FIXTURE.test(e.quote))) || !knowsFee(doc)) return null;

  const checkedAt = timestamp(doc.last_checked_at);
  if (!Number.isFinite(checkedAt) || checkedAt > now || now - checkedAt > 30 * 24 * HOUR) return null;
  if (doc.opens_at != null) {
    const opens = timestamp(doc.opens_at);
    if (!Number.isFinite(opens) || opens > now || (doc.opens_confirmed === false && checkedAt < opens)) return null;
  } else if (doc.opens_confirmed) return null;
  const timed = doc.deadline_at != null;
  const dated = doc.deadline_on != null;
  if (timed === dated || (timed && !Number.isFinite(timestamp(doc.deadline_at))) || (dated && !calendarDate(doc.deadline_on))) return null;
  const remaining = Date.parse(listingBoundary(doc) ?? '') - now;
  if (!(remaining > 0)) return null;

  const official = safeUrl(doc.official_url, demo);
  if (!official || (doc.apply_url != null && !safeUrl(doc.apply_url, demo))) return null;
  const approved = { orgDomain: doc.official_domain ?? official.hostname, allowedHosts: doc.allowed_domains };
  if (!safeTarget(doc.official_url, approved).ok) return null;
  const primaryQuotes = (fields: RegExp) => evidence.flatMap(e => {
    if (!fields.test(e.field) || !safeTarget(e.url, approved).ok) return [];
    const quote = e.quote.replace(/[\r\n\t]+/g, ' ');
    if (demo && /^Sample evidence for (?:deadline|benefit|eligibility)$/.test(quote)) return [quote];
    const clean = text(quote);
    return clean ? [clean] : [];
  });
  const deadlineQuotes = primaryQuotes(/^deadline(?:\.|$)/);
  const benefitQuotes = primaryQuotes(/^(?:benefit|funding)(?:\.|$)/);
  const eligibilityQuotes = primaryQuotes(/^eligibility(?:\.|$)/);
  if (!deadlineQuotes.length || !benefitQuotes.length || !eligibilityQuotes.length ||
      (!demo && !supportsFunding(benefit, benefitQuotes)) || !deadlineAgrees(doc, deadlineQuotes) || OPEN_CONFLICT.test(doc.summary) ||
      evidence.some(e => /^(?:deadline|open_status)(?:\.|$)/.test(e.field) && OPEN_CONFLICT.test(e.quote))) return null;

  const eligibility = eligibilityLines(doc, eligibilityQuotes);
  if (!eligibility || !Number.isSafeInteger(doc.version_id) || doc.version_id < 1) return null;

  let path: string;
  try { path = cyclePath(doc); } catch { return null; }
  const seconds = doc.deadline_at?.slice(16).match(/^:(\d\d(?:\.\d+)?)/)?.[1];
  const deadline = Number(seconds) ? deadlineText(doc).replace(/ WAT$/, `:${seconds} WAT`) : deadlineText(doc);
  return {
    path, slug: doc.programme_slug, cycle: doc.cycle_id, checkedAt, remaining, version: doc.version_id, compactEligibility: eligibility.compact,
    item: { title, benefit, eligibility: eligibility.lines, deadline, source: official.hostname.replace(/^www\./, ''), checked: shortDate(doc.last_checked_at!) },
  };
}

export function composePost(docs: PublicDoc[], kind: Card['kind'], at: Date, origin: string, demo: boolean): Post {
  if (!['drop', 'deadline', 'roundup'].includes(kind)) throw new Error('Unknown channel post type');
  const site = safeUrl(origin, demo);
  if (!site || site.pathname !== '/' || site.search || site.hash || (!demo && !SITE_HOSTS.has(site.hostname))) {
    throw new Error(demo ? 'Use a reserved sample site origin' : 'Use a GrantBase site origin');
  }
  const now = at.getTime();
  if (!Number.isFinite(now)) throw new Error('Invalid editorial check time');
  const matches = docs.flatMap(doc => {
    const item = candidate(doc, now, demo);
    return item && (kind !== 'deadline' || item.remaining <= 72 * HOUR) ? [item] : [];
  });
  matches.sort((a, b) => (kind === 'drop' ? b.checkedAt - a.checkedAt : a.remaining - b.remaining) || a.path.localeCompare(b.path));

  const selected: Candidate[] = [];
  for (const match of matches) {
    if (!selected.some(s => s.cycle === match.cycle || s.slug === match.slug)) selected.push(match);
    if (selected.length === (kind === 'roundup' ? (demo ? 3 : 2) : 1)) break;
  }
  if (selected.length < (kind === 'roundup' ? 2 : 1)) {
    throw new Error(kind === 'deadline' ? 'No verified scholarship closing within 72 hours' : `Too few verified scholarships for a ${kind}`);
  }

  const items = selected.map(({ item }) => kind === 'roundup' ? {
    ...item,
    eligibility: item.eligibility.map(line => line === degreeWithFinalYear ? compactDegreeWithFinalYear : line),
  } : item);
  const code = createHash('sha256').update(JSON.stringify([kind, demo, selected.map(s => [s.path, s.version])])).digest('hex').slice(0, 10);
  const links = selected.map(s => {
    const url = new URL(s.path, site);
    url.search = new URLSearchParams({ utm_source: 'whatsapp', utm_medium: 'channel', utm_campaign: kind, utm_content: code }).toString();
    return url.href;
  });

  const intro = demo ? '*SAMPLE · Fictional scholarship examples*' : '';
  const caption = kind === 'roundup' ? [intro, `*Compare ${items.length} scholarships on GrantBase*`,
    ...items.map((item, i) => [
      `*${item.title}*`, item.benefit, selected[i].compactEligibility,
      `By ${item.deadline}`, `${item.source} · checked ${item.checked}`, links[i],
    ].join('\n')),
  ].filter(Boolean).join('\n\n') : [intro, [
    kind === 'deadline' ? `*Apply by ${items[0].deadline}*` : '',
    `*${items[0].title}*`, items[0].benefit,
    'Who can apply', ...items[0].eligibility.map(line => `• ${line}`),
    kind === 'drop' ? `Apply by ${items[0].deadline}` : '',
    `${demo ? 'Sample source' : 'Official source'} · ${items[0].source} · checked ${items[0].checked}`,
    `${demo ? 'See the sample listing' : 'Check the full requirements on GrantBase'}\n${links[0]}`,
  ].filter(Boolean).join('\n')].filter(Boolean).join('\n\n');
  return { card: { kind, items, demo }, caption, links };
}
