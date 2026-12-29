import { htmlParts, readSource, type Candidate, type Source } from './extract.ts';

export class InspectionError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

function hold(reason: string): never { throw new InspectionError(reason); }

async function readPage(source: Source, fetcher: typeof fetch) {
  const fetchOnce: typeof fetch = async (input, options) => {
    try { return await fetcher(input,options); }
    catch { throw new InspectionError('The page timed out or is temporarily unavailable.', true); }
  };
  try {
    const { body, type } = await readSource(source, fetchOnce);
    if (!['text/html','application/xhtml+xml'].includes(type)) hold('A visible official HTML notice is required.');
    if (/<base\b/i.test(body)) hold('The page changes the base address used by its application links.');
    return htmlParts(body);
  } catch (error) {
    if (error instanceof InspectionError) throw error;
    if (error instanceof DOMException && /^(?:AbortError|TimeoutError)$/.test(error.name) ||
        error instanceof Error && /\((408|429|5\d\d)\)$/.test(error.message)) {
      throw new InspectionError('The page timed out or is temporarily unavailable.', true);
    }
    hold('The source returned an unreadable, redirected or oversized page.');
  }
}

const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const offsets: Record<string, number> = { UTC: 0, GMT: 0, WAT: 60, CET: 60, CEST: 120, Z: 0 };
const maxLeadTime = 366 * 86400000;

// Keep the printed day for comparison to the source. A date with no clock
// stays a date. Only a timestamp with an explicit offset becomes an instant.
export function studentDeadline(value: string, now: number) {
  const match = /^(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2}) (January|February|March|April|May|June|July|August|September|October|November|December) (\d{4}))(?:(?:T|,? (?:at )?)([01]\d|2[0-3]):([0-5]\d) ?(WAT|UTC|GMT|CEST|CET|Z|[+-](?:0\d|1[0-4]):[0-5]\d))?\.?$/i.exec(value.trim());
  if (!match) hold('Use a single student deadline with a date and an explicit time zone if timed.');
  const year = +(match[1] || match[6]), month = match[2] ? +match[2] : months.indexOf(match[5].slice(0,3).toLowerCase()) + 1;
  const day = +(match[3] || match[4]);
  const printed = [year,month,day].map(v => String(v).padStart(2,'0')).join('-');
  const midnight = Date.UTC(year,month-1,day);
  if (new Date(midnight).toISOString().slice(0,10) !== printed) hold('The student deadline is not a valid calendar date.');
  if (midnight - now > maxLeadTime) hold('The student deadline is more than one year away. Check the intake date.');
  const wat = (ms: number) => new Date(ms + 3600000).toISOString();
  const today = wat(now).slice(0,10);
  if (printed < today) hold('The student deadline has passed.');
  if (printed === today) hold('A student deadline dated today requires manual review.');
  if (!match[9]) {
    return { deadline_on: printed, wat: printed + ' · time not stated' };
  }
  const zone = match[9].toUpperCase();
  const offset = offsets[zone] ?? (zone[0] === '-' ? -1 : 1) * (+zone.slice(1,3)*60 + +zone.slice(4));
  if (Math.abs(offset) > 840 || zone === '-00:00') hold('The deadline UTC offset is not valid.');
  const instant = midnight + 60000 * (Number(match[7])*60 + Number(match[8]) - offset);
  if (instant <= now) hold('The student deadline has passed.');
  return { deadline_on: printed, deadline_at: new Date(instant).toISOString(), wat: wat(instant).slice(0,16).replace('T',' ') + ' WAT' };
}

type Line = { text: string; number: number };
const documentNames: Record<string, string> = {
  'academic transcript': 'academic transcript', transcript: 'academic transcript', cv: 'CV', résumé: 'CV', resume: 'CV',
  passport: 'passport', 'passport copy': 'passport copy', 'copy of your passport': 'passport copy',
  'motivation letter': 'motivation letter', 'personal statement': 'personal statement', 'reference letter': 'reference letter',
};
const eligibilityGroup = '(?:Nigerian students|Nigerians|students from Nigeria|all nationalities|students of all nationalities|students from all countries|students worldwide)';
const eligibilityFields = '(?:all fields(?: of study)?|all disciplines|any field(?: of study)?|any discipline)';
const explicitEligibility = new RegExp('^(?:open to ' + eligibilityGroup + '|' + eligibilityGroup + ' (?:can|may) apply) in ' + eligibilityFields + '[.!]?$', 'i');
const tuition = 'full tuition(?: coverage)?';
const stipend = '(?:a )?(?:monthly )?stipend';
const explicitFunding = new RegExp('^(?:(?:funding|benefits): )?(?:' + tuition + '(?: and ' + stipend + ')?|' + stipend + ')[.!]?$', 'i');
const directApplication = /^(?:apply(?: online)?|submit (?:your |the )?application) (?:through|via|using) (?:the )?(?:official |organiser['’]s |organizer['’]s )?((?:online |admissions |scholarship |application )?(?:portal|online form|application form))[.!]?$/i;
const universityNomination = /^(?:your |the )?(?:university|institution) (?:must nominate you|submits the nomination|must submit (?:your |the )?nomination)[.!]?$/i;
const refereeApplication = /^(?:your |the )?referee (?:must submit|submits|will submit) (?:your |the )?application[.!]?$/i;
const confirmedCost = /^(.+?) (?:is|are) (covered|included|not covered|not included)[.!]?$/i;
const sectionHeading = /^(?:overview|eligibility|eligibility requirements|what you receive|funding|benefits|application fee|how to apply|application process|required documents|contact(?: us)?)\s*:?$/i;
const institutionalLabel = /^(?:institutional|institution|university(?: nomination)?|nomination) (?:submission )?deadline\b/i;
const levelName = /\b(undergraduate|masters?|master['’]s|ph\.?d\.?|doctoral|postdoctoral|postgraduate)\b/i;
const levelValues: Record<string, { value:string; description:string }> = {
  undergraduate: {value:'undergraduate',description:'Undergraduate study'},
  master: {value:'masters',description:'Master’s study'},
  masters: {value:'masters',description:'Master’s study'},
  phd: {value:'phd',description:'Doctoral study'},
  doctoral: {value:'phd',description:'Doctoral study'},
  postdoctoral: {value:'postdoc',description:'Postdoctoral applicants'},
  postgraduate: {value:'postgraduate',description:'Postgraduate study'},
};
const degreeValues: Record<string,string> = {
  'bachelor degree':'Bachelor’s degree', 'bachelors degree':'Bachelor’s degree',
  'master degree':'Master’s degree', 'masters degree':'Master’s degree', doctorate:'Doctorate', phd:'PhD',
  hnd:'HND', diploma:'Diploma',
};
const levelKey = (text: string) => text.toLowerCase().replace(/[.'’]/g,'');

function deadlineDisplay(clock: ReturnType<typeof studentDeadline>) {
  if (clock.deadline_at) return clock.wat + '.';
  return new Intl.DateTimeFormat('en-GB',{year:'numeric',month:'long',day:'numeric',timeZone:'UTC'})
    .format(new Date(clock.deadline_on)) + '. The closing time is unstated.';
}

function portalTarget(href: string, pageUrl: string) {
  if (/[\s\\\p{Cc}]/u.test(href) || href.startsWith('//') || !URL.canParse(href,pageUrl)) return null;
  const link = new URL(href,pageUrl);
  const rawAuthority = /^https:\/\/([^/?#]*)/i.exec(href)?.[1];
  if (link.protocol !== 'https:' || link.hostname !== new URL(pageUrl).hostname || link.username || link.password || link.port ||
      /^[a-z][a-z0-9+.-]*:/i.test(href) && rawAuthority?.toLowerCase() !== link.hostname || link.href.length > 2000 ||
      [...link.searchParams.keys()].some(k => /token|password|secret|signature|api.?key|session|authorization|email/i.test(k))) return null;
  return link.href;
}

function sourceAt(url: string, line: Line, text: string) {
  return { text, url, source: 'Official page · line ' + line.number };
}

function extract(page: ReturnType<typeof htmlParts>, src: Source, original: string, now: number): Candidate {
  const lines: Line[] = page.body.split(/\n/).map(s => s.replace(/\s+/g,' ').trim()).filter(Boolean)
    .map((text, i) => ({ text, number: i + 1 }));
  const taken = new Set<number>();
  function one(pattern: RegExp, name: string, optional = false): Line {
    const hits = lines.filter(l => !taken.has(l.number) && !sectionHeading.test(l.text) && pattern.test(l.text));
    if (!hits.length && optional) return {text:'',number:0};
    if (hits.length !== 1 || hits[0].text.length > 400)
      hold(!hits.length ? 'Missing official evidence for ' + name + '.' : 'Multiple or unclear statements for ' + name + '.');
    taken.add(hits[0].number);
    return hits[0];
  }
  const body = lines.map(l => l.text).join('\n');
  const title = page.title;
  const titles = lines.filter(l => l.text === title);
  if (!title || page.multiple || title.length > 160 || titles.length !== 1) hold('Need one visible opportunity title.');
  taken.add(titles[0].number);
  const kinds = title.toLowerCase().match(/\b(scholarship|fellowship|internship|grant)\b/g);
  if (kinds?.length !== 1) hold('The opportunity type is unclear.');
  if (/\b(?:bachelors?|doctorate|hnd|women|female|male|men|stem)\b/i.test(title))
    hold('The opportunity title suggests a qualification that needs manual confirmation.');
  if (/[\u200b-\u200f\u202a-\u202e\u2060-\u2069]/.test(body)) hold('The notice contains ambiguous formatting.');
  if (/\b(closed|cancelled|postponed|suspended|withdrawn|except|exclud\w*|ineligible|not eligible|non[- ]nigerian|restricted|reside\w*|residen\w*|citizens? of|citizenship|only|not open|cannot apply|no longer|subject to|unless|conditional on)\b/i.test(body))
    hold('Eligibility, exclusions or open status need manual confirmation for Nigeria.');
  const organiserLabel = /^(?:organiser|organizer|provider|offered by)\s*:\s*/i;
  const organisers = lines.filter(l => organiserLabel.test(l.text) || l.text.toLowerCase() === src.organisation.toLowerCase());
  if (organisers.length !== 1 || organisers[0].text.replace(organiserLabel,'').toLowerCase() !== src.organisation.toLowerCase())
    hold('The named organiser does not match the verified source.');
  const [organiser] = organisers;
  taken.add(organiser.number);
  const eligibility = one(/\b(?:nigeria|nigerians?|all nationalities|all countries|worldwide)\b/i,'Nigerian eligibility');
  if (!explicitEligibility.test(eligibility.text))
    hold('Need positive Nigeria eligibility and a confirmed field of study.');
  const fee = one(/\b(fees?|free to apply|applications? (?:are |is )?free|payments?|deposits?|pay|pays|payable|charges?|charged|surcharge|levy|reimbursement)\b/i,'application costs');
  if (!/^(?:no (?:application )?fees?(?: (?:is|are) required)?|free to apply|applications? (?:are |is )?free)[.!]?$/i.test(fee.text))
    hold('A fee, payment condition or waiver requires manual cost review.');
  const funding = one(/\b(tuition|stipend|bursary|funding|award of|fully funded)\b/i,'scholarship benefits');
  if (!explicitFunding.test(funding.text))
    hold('The benefit amount or coverage has conditions. Check the official funding terms.');
  const benefits = [/\btuition\b/i.test(funding.text) && 'tuition support', /\bstipend\b/i.test(funding.text) && 'a stipend'].filter(Boolean);
  if (!benefits.length) hold('The source does not specify what the student receives.');
  const institutional = one(institutionalLabel,'institutional deadline',true);
  const deadline = one(/\b(?:deadline|closes?|closing date|apply by|submit by|cut-?off)\b/i,'student deadline');
  const cutoff = /^(student |internal |application |student application )?(?:deadline|applications? close|closing date|apply by|submit by)\s*:?\s+(.+)$/i.exec(deadline.text);
  if (!cutoff) hold('Cannot establish the student deadline from the official wording.');
  const clock = studentDeadline(cutoff[2],now);
  const routeLine = one(/\b(?:nominat\w*|referee|apply (?:online|through|via|directly|using)|submit (?:your |the )?(?:application|form))\b/i,'application route');
  const nomination = universityNomination.test(routeLine.text);
  const referee = refereeApplication.test(routeLine.text);
  const direct = directApplication.exec(routeLine.text);
  if (!nomination && !referee && !direct) hold('The official submission role or destination is unclear.');
  if ((nomination || referee) && !/^student\b/i.test(deadline.text))
    hold('An institutional deadline cannot replace an earlier student deadline.');
  const institutionDate = institutional.text.replace(institutionalLabel,'').replace(/^\s*:\s*/,'').trim();
  const institutionClock = institutional.number ? studentDeadline(institutionDate,now) : null;
  if (institutionClock) {
    if (!nomination) hold('An additional institutional deadline requires manual review.');
    const ordered = clock.deadline_at && institutionClock.deadline_at
      ? Date.parse(clock.deadline_at) < Date.parse(institutionClock.deadline_at)
      : clock.wat.slice(0,10) < institutionClock.wat.slice(0,10);
    if (!ordered) hold('The institutional cutoff must follow the confirmed student cutoff.');
  }
  const docs = one(/\b(?:documents?|prepare|provide|upload|attach|required materials)\b/i,'required documents');
  const list = /^(?:required documents: |required materials: |(?:prepare|provide|upload|attach) (?:your )?)(.+?)[.]?$/i.exec(docs.text);
  const documents = list?.[1].toLowerCase().split(/,\s*(?:and )?| and /).map(s => s.replace(/^(?:your|a|an|the) /,''));
  if (!documents?.length || documents.some(s => !Object.hasOwn(documentNames,s))) hold('Cannot confirm the required documents.');
  const materials = documents.map(s => documentNames[s]);
  if (new Set(materials).size !== materials.length) hold('Cannot confirm the required documents.');
  const contact = one(/\b(?:contact|admissions office|international office)\b|[\w.-]+@[\w.-]+/i,'official contact',true);
  const contactInfo = /^(?:contact:? |(?:email|e-mail): )(?:(?:the )?(international office|admissions office)(?: at |: |, )?)?([\w.+-]+@[a-z0-9.-]+\.[a-z]{2,})?\.?$/i.exec(contact.text);
  const email = contactInfo?.[2];
  if (email && email.split('@')[1].toLowerCase() !== src.domain.toLowerCase().replace(/^www\./,'')) hold('The contact email needs a domain check.');
  const destination = email ?? contactInfo?.[1];
  if (contact.number && !destination) hold('The contact details need a human check.');
  if (nomination && !destination) hold('Need a confirmed university nomination contact.');
  const url = src.url;
  let applyUrl: string | undefined;
  if (direct) {
    const label = direct[1].toLowerCase();
    const anchors = page.anchors.filter(anchor => [label,routeLine.text.toLowerCase().replace(/[.!]$/,'')].includes(anchor.label.toLowerCase().replace(/[.!]$/,'')));
    if (anchors.length !== 1) hold('Need one visible link to the named application portal or form.');
    const target = portalTarget(anchors[0].href,url);
    if (!target || target === url || new URL(target).hash) hold('The named application link does not lead to a separate HTTPS page on the verified organiser host.');
    applyUrl = target;
  }
  const route = nomination ? 'University nomination' : referee ? 'Referee submission' : 'Direct application';
  const steps = [sourceAt(url,docs,'Prepare the required ' + new Intl.ListFormat('en',{style:'long',type:'conjunction'}).format(materials) + '.')];
  if (nomination) steps.unshift(sourceAt(url,contact,'Ask ' + destination + ' how to submit your nomination file to the university.'));
  steps.push(sourceAt(url,routeLine,nomination ? 'Follow the university’s instructions for putting your file forward. The university submits the nomination.'
    : referee ? 'Ask your referee to make the submission and confirm when it has been sent.'
    : 'Use the organiser’s ' + direct![1].toLowerCase() + ' to submit your application.'));
  if (destination && !nomination) steps.push(sourceAt(url,contact,'If you need help with your submission, contact ' + destination + '.'));
  steps.push(sourceAt(url,deadline,'Confirm submission by ' + deadlineDisplay(clock)));
  const profile: Record<string,string | null> = { nationality: /nigeria/i.test(eligibility.text) ? 'Nigeria' : 'International',
    applicationCost: 'No application fee', contact: destination ?? null, deadlineWAT: clock.wat };
  const refs: Record<string,number> = {title:lines.find(l => l.text === title)!.number, organiser:organiser.number,
    eligibility:eligibility.number, funding:funding.number, deadline:deadline.number, fee:fee.number, route:routeLine.number, documents:docs.number};
  if (destination) refs.contact = contact.number;
  const conditions: string[] = [];
  if (institutionClock) {
    refs.institutionDeadline = institutional.number;
    profile.institutionDeadlineWAT = institutionClock.wat;
    conditions.push('The university nomination deadline is ' + deadlineDisplay(institutionClock));
  }
  const level = one(/^(?:study )?level\s*:/i,'level',true);
  const levelMatch = /^(?:study )?level: (undergraduate|masters?|master['’]s|ph\.?d\.?|doctoral|postdoctoral|postgraduate)\.?$/i.exec(level.text);
  const matchedLevel = levelMatch ? levelValues[levelKey(levelMatch[1])] : null;
  const titleLevel = levelName.exec(title);
  if (level.number && !matchedLevel || titleLevel && (!matchedLevel || levelValues[levelKey(titleLevel[1])].value !== matchedLevel.value))
    hold('The level of study is ambiguous or contradicts the title.');
  profile.level = matchedLevel?.value ?? null;
  if (matchedLevel) { refs.level = level.number; conditions.push(matchedLevel.description + ' required.'); }
  const age = one(/^age(?: range)?\s*:/i,'age',true);
  const range = /^age(?: range)?: (\d{1,3})\s*(?:-|to|–)\s*(\d{1,3})(?: years(?: old)?)?\.?$/i.exec(age.text);
  if (age.number && (!range || +range[1]<1 || +range[1]>=+range[2] || +range[2]>120)) hold('The age condition needs a human check.');
  profile.age = range ? +range[1] + '–' + +range[2] : null;
  if (range) { refs.age = age.number; conditions.push('Age range ' + +range[1] + ' to ' + +range[2] + '.'); }
  const degree = one(/^degree\s*:/i,'degree',true);
  const degreeMatch = /^degree: (.+?)\.?$/i.exec(degree.text);
  const degreeKey = degreeMatch ? levelKey(degreeMatch[1]) : '';
  profile.degree = Object.hasOwn(degreeValues,degreeKey) ? degreeValues[degreeKey] : null;
  if (degree.number && !profile.degree) hold('The degree condition needs a human check.');
  if (profile.degree) { refs.degree = degree.number; conditions.push('Degree requirement ' + profile.degree + '.'); }
  const year = one(/^year of study\s*:/i,'year of study',true);
  const yearMatch = /^year of study: ((?:first|second|third|fourth|fifth|sixth|final) year|[1-6]00 level)\.?$/i.exec(year.text);
  if (year.number && !yearMatch) hold('The year of study condition needs a human check.');
  profile.year = yearMatch ? yearMatch[1].toLowerCase() : null;
  if (profile.year) { refs.year = year.number; conditions.push('Required year of study ' + profile.year + '.'); }
  for (const [key,pattern] of Object.entries({visa:/^visa costs?\b/i,relocation:/^(?:relocation|travel) costs?\b/i})) {
    const line = one(pattern,key + ' costs',true);
    profile[key] = null;
    if (!line.number) continue;
    refs[key] = line.number;
    const match = confirmedCost.exec(line.text);
    if (!match) hold('The ' + key + ' costs need a human check.');
    const value = match[2].toLowerCase();
    profile[key] = value;
    conditions.push(match[1] + ' ' + (match[1].toLowerCase().endsWith('costs') ? 'are' : 'is') + ' ' + value + '.');
  }
  // An unparsed line can contain a binding restriction or a second process.
  // This narrow fast path sends custom notices to review instead of inferring omissions.
  if (lines.some(line => !taken.has(line.number) && !sectionHeading.test(line.text)))
    hold('The notice contains unverified eligibility, costs or application instructions.');
  const eligibleAudience = profile.nationality === 'Nigeria' ? 'Nigerian students' : 'Students of any nationality';
  const summary = src.organisation + ' offers ' + benefits.join(' and ') + '. ' + eligibleAudience + ' can apply across disciplines' +
    (profile.level || profile.age || profile.degree || profile.year ? ' if they meet the listed requirements.' : '.');
  const watchOut = (conditions.length ? conditions.join(' ') + ' ' : '') +
    (!profile.visa || !profile.relocation ? 'Confirm any unlisted visa or moving costs before you commit.' : 'Review the full funding terms before you commit.');
  return {url,...(applyUrl ? {apply_url:applyUrl} : {}),original_url:original,title,kind:kinds[0],organiser:src.organisation,
    eligibility:eligibility.text,funding:funding.text,fee_required:false,deadline_on:clock.deadline_on,
    ...('deadline_at' in clock ? {deadline_at:clock.deadline_at} : {}),
    quotes:{eligibility:eligibility.text,funding:funding.text,deadline:deadline.text,fee:fee.text},
    flags:[],confidence:'high',lines:refs,profile,guide:{route,summary,watchOut,steps}};
}

export async function inspectLink(url:string,sources:Source[],fetcher:typeof fetch,now = Date.now()) {
  const matches = sources.filter(s => s.url === url);
  if (matches.length !== 1) hold('No unambiguous permission to read this exact page.');
  let [source] = matches;
  let page = await readPage(source,fetcher);
  if (source.lead) {
    const targets = sources.filter(s => !s.lead && page.links.includes(s.url));
    if (targets.length !== 1) hold('Need exactly one permitted official page linked by this lead.');
    [source] = targets;
    page = await readPage(source,fetcher);
  }
  return {source,candidate:extract(page,source,url,now)};
}
