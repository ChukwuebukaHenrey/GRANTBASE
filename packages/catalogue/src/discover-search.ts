// Local search over public listing fields. Scores describe textual relevance only.
// Eligibility checks, fee confirmations and recipient payments stay separate.
import { TYPE_LABEL, type PublicDoc } from './index.ts';
import { disciplineLabel, levelLabel, normaliseText, stateLabel } from './display.ts';

type SearchDoc = Pick<PublicDoc, 'programme_name' | 'type' | 'org_name' | 'summary' | 'benefit' | 'label' |
  'disciplines' | 'levels' | 'eligible_states' | 'eligible_nationalities' | 'funding_level' | 'participation_mode'> &
  { participation_location?: string | null; free: boolean | null; recipientPayment: boolean };

const aliases = new Map<string, string>();
for (const group of [
  'nigeria nigerian nigerians naija ng', 'undergraduate undergrad ug bachelor bsc beng',
  'postgraduate postgrad pg', 'master msc meng', 'phd doctorate doctoral', 'postdoc postdoctoral',
  'secondary highschool', 'nysc corper', 'computing computer cs',
  'programming coding', 'technology tech', 'engineering engineer', 'law legal', 'math maths mathematics',
  'medicine medical', 'agriculture agric agricultural', 'woman women female', 'competition contest',
  'internship intern', 'programme program', 'opportunity opportunities', 'university universities uni',
  'remote virtual online', 'funding funded', 'scholarship bursary bursaries', 'certificate certification',
]) {
  const list = group.split(' ');
  for (const word of list) aliases.set(word, list[0]);
}

function words(text: string) {
  const clean = normaliseText(text).replace(/['’]/g, '')
    .replace(/\b([bm])\.\s*sc\b/g, '$1sc').replace(/\bph\.\s*d\b/g, 'phd')
    .replace(/\b([1-6]00)\s*(?:l|level)\b/g, '$1l')
    .replace(/\bfinal[ -]year\b/g, 'finalyear').replace(/\b(?:secondary|high) school\b/g, 'secondary')
    .replace(/\b(?:computer science|comp sci)\b/g, 'computing')
    .replace(/\bartificial intelligence\b/g, 'ai').replace(/\b(?:school|tuition) fees?\b/g, 'tuition')
    .replace(/\b(?:under|post)[ -]grad/g, s => s.replace(/[ -]/, ''));
  return (clean.match(/[\p{L}\p{N}]+/gu) ?? []).map(w => {
    const singular = w.length > 3 && !/(?:ss|us|is|os)$/.test(w) ? w.replace(/s$/, '') : w;
    return aliases.get(w) ?? aliases.get(singular) ?? singular;
  });
}

export function indexSearch(d: SearchDoc) {
  const weights = new Map<string, number>();
  function add(text: string, weight: number) {
    for (const word of words(text)) weights.set(word, Math.max(weight, weights.get(word) ?? 0));
  }
  const title = words(d.programme_name);
  for (const word of title) weights.set(word, word === 'nigeria' ? 7 : 10);
  add(d.org_name ?? '', 8);
  add(TYPE_LABEL[d.type] ?? d.type, 9);
  add([...d.disciplines.map(disciplineLabel), ...d.levels.map(levelLabel),
    ...d.eligible_states.map(stateLabel), ...d.eligible_nationalities, d.participation_location, d.label].join(' '), 6);
  if (d.disciplines.includes('computing')) add('tech', 4);
  if (d.eligible_states.includes('FC')) add('FCT Abuja', 6);
  if (d.levels.some(l => /^[1-6]00L$/.test(l))) add('undergraduate', 6);
  if (d.participation_mode && d.participation_mode !== 'unknown') add(d.participation_mode, 6);
  // Avoid treating an exclusion, a prerequisite degree or an online submission
  // instruction as an offer for that audience or an online course.
  const summary = d.summary.split(/(?<=[.!?])\s+/)
    .filter(s => !/\b(ineligible|excluded|exclusions|cannot apply|does not accept)\b/i.test(s))
    .join(' ').replace(/\b(?:their bachelor['’]?s|(?:bachelor['’]?s|undergraduate) degree|bachelor['’]?s or master['’]?s degree)\b/gi, 'degree')
    .replace(/\bno \w+ chapter\b|\bgrants an? \w+\b/gi, '')
    .replace(/\bfull[ -]time\b/gi, 'fulltime')
    .replace(/\b(?:apply|submit|register) online\b|\bonline (?:application|portal|cutoff)\b/gi, '');
  add(summary, 2);
  const benefit = (d.benefit ?? '').split(/(?<=[.!?])\s+/).filter(s => !/\bno\b.*\b(stipend|salary|prize)\b/i.test(s)).join(' ');
  add(benefit.replace(/\b(?:medical|health) insurance\b/gi, 'insurance'), 4);
  if (/\b(?:full tuition|tuition free|waives? all tuition|100% of tuition)\b/i.test(benefit.replaceAll('-', ' '))) add('fulltuition', 4);
  if (weights.has('master') || weights.has('phd')) add('postgraduate', 3);
  if (d.funding_level === 'full' || d.funding_level === 'partial' || ['grant','scholarship'].includes(d.type)) add('funding', 6);
  return { weights, title: title.join(' '), free: d.free, funding: d.funding_level,
    paid: d.recipientPayment, mode: d.participation_mode };
}
type SearchIndex = ReturnType<typeof indexSearch>;

// Bounded, linear one-edit comparison, including a transposition. Never turn
// a short acronym, year or numeric level into a different one.
function nearby(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1 || b.length < 5) return false;
  if (b.length > a.length) return nearby(b, a);
  let i = 0;
  while (i < b.length && a[i] === b[i]) i++;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

const filler = new Set(('a an the i im am me my please find show get want need looking can could are there is any what which ' +
  'available current open now still apply applying for to in from and of with on at as that this by student applicant opportunity state').split(' '));

/** Prepare once per keystroke. Every substantive term must match. Never let
 * full-page boilerplate override the catalogue's structured money fields. */
export function prepareSearch(query: string) {
  const raw = normaliseText(query.slice(0, 200)).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  let free = false, fee = false, paid = false, full = false, partial = false, funded = false;
  const text = raw
    .replace(/\b(?:no tuition fees?|tuition free|free tuition|full tuition(?: fees?)?)\b/g, 'fulltuition')
    .replace(/\b(?:(?:no|without|zero)(?: paying)?(?: an?)? (?:application |registration |entry |processing )?(?:fees?|charges?|costs?)|(?:application )?fee free|free to (?:apply|enter|join)|free applications?|free)\b/g, () => { free = true; return ''; })
    .replace(/\b(?:(?:application|entry|registration) fees?(?: required)?|fees? required)\b/g, () => { fee = true; return ''; })
    .replace(/\b(?:full(?:y)? (?:fund(?:ing|ed)|ride|sponsored)|full(?= scholarships?)|100% funded)\b/g, () => { full = true; return ''; })
    .replace(/\bpartial(?:ly)? (?:funded|funding)\b|\bpartly funded\b/g, () => { partial = true; return ''; })
    .replace(/\b(?:money|funding|financial (?:aid|assistance|support)|help|support|pay|paying) (?:for |with |to pay )?(?:my )?(?:school|tuition)\b(?: fees?)?/g, 'tuition')
    .replace(/\bfinancial (?:aid|assistance|support)\b/g, 'funding')
    .replace(/\b(?:paid|pays?|paying|salaried)\b/g, () => { paid = true; return ''; })
    .replace(/\bfunded\b/g, () => { funded = true; return ''; })
    .replace(/\b(?:university|college) students?\b/g, 'student')
    .replace(/\b(?:master['’]?s?|bachelor['’]?s?) degree\b/g, s => s.split(' ')[0]);
  const tokens = words(text);
  const terms = [...new Set(tokens.filter(w => !filler.has(w)))];
  const constrained = free || fee || paid || full || partial || funded;
  if (!terms.length && !constrained && raw) terms.push(...tokens);
  const phrase = terms.join(' ');
  const allowPagefind = !constrained && terms.length > 0 && terms.every(w => w.length >= 4 &&
    !/^(?:stipend|salary|cash|prize|remote|tuition|fulltuition|nigeria|niger|undergraduate|master|postgraduate|fee|funding)$/.test(w));
  function score(row: SearchIndex, pagefind = false) {
    if (raw && !tokens.length && !constrained) return 0;
    if ((free && row.free !== true) || (fee && row.free !== false) || (paid && !row.paid) ||
        (full && row.funding !== 'full') || (partial && row.funding !== 'partial') ||
        (funded && row.funding !== 'full' && row.funding !== 'partial')) return 0;
    if (terms.includes('remote') && row.mode === 'in_person') return 0;
    let total = 2;
    for (const term of terms) {
      const exact = row.weights.get(term);
      if (exact) { total += exact; continue; }
      let best = 0;
      if (term.length >= 4 && !/\d/.test(term)) for (const [word, weight] of row.weights) {
        if (word.startsWith(term) && weight >= 6 && term !== 'niger') best = Math.max(best, weight / 3);
        else if (term.length >= 5 && nearby(term, word)) best = Math.max(best, weight / 5);
      }
      if (!best) return pagefind && allowPagefind ? 1 : 0;
      total += best;
    }
    if (phrase && row.title === phrase) total += 30;
    else if (phrase && (' ' + row.title + ' ').includes(' ' + phrase + ' ')) total += 10;
    else if (terms.length > 1 && (' ' + row.title + ' ').includes(' ' + terms.slice(0, 2).join(' ') + ' ')) total += 6;
    return total;
  }
  return { score, allowPagefind };
}
