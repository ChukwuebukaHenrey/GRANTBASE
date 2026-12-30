import { createHash } from 'node:crypto';
import { actionHint, audienceFacts, benefit, eligibilityHint, feeAmount, feeSuggestion, materials, subjects, supportHint } from './prose.ts';
import { htmlParts, official, readSource, type Candidate, type Correction, type Source } from './extract.ts';

export type { Correction };
type Options = { draft?: boolean; portalLead?: string; fingerprint?: string; corrections?: Correction[] };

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
    catch (error) {
      if (error instanceof InspectionError) throw error;
      throw new InspectionError('The page timed out or is temporarily unavailable.', true);
    }
  };
  try {
    const { body, type } = await readSource(source, fetchOnce);
    if (!['text/html','application/xhtml+xml'].includes(type)) hold('A visible official HTML notice is required.');
    if (/<base\b/i.test(body)) hold('The page changes the base address used by its application links.');
    const fingerprint = createHash('sha256').update(source.url+'\n'+body).digest('hex');
    return {...htmlParts(body),fingerprint};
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
  return parseDate(value,now);
}

function parseDate(value:string,now:number,allowPast=false) {
  value = value.trim().replace(/^([A-Za-z]+) (\d{1,2}), (\d{4})/, '$2 $1 $3');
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
  if (!allowPast && printed < today) hold('The student deadline has passed.');
  if (!allowPast && printed === today) hold('A student deadline dated today requires manual review.');
  if (!match[9]) {
    return { deadline_on: printed, wat: printed + ' · time not stated' };
  }
  const zone = match[9].toUpperCase();
  const offset = offsets[zone] ?? (zone[0] === '-' ? -1 : 1) * (+zone.slice(1,3)*60 + +zone.slice(4));
  if (Math.abs(offset) > 840 || zone === '-00:00') hold('The deadline UTC offset is not valid.');
  const instant = midnight + 60000 * (Number(match[7])*60 + Number(match[8]) - offset);
  if (!allowPast && instant <= now) hold('The student deadline has passed.');
  return { deadline_on: printed, deadline_at: new Date(instant).toISOString(), wat: wat(instant).slice(0,16).replace('T',' ') + ' WAT' };
}

type Line = { text: string; number: number };
const directApplication = /^(?:apply(?: online)?|submit (?:your |the )?application) (?:through|via|using) (?:the )?(?:official |organiser['’]s |organizer['’]s )?((?:online |admissions |scholarship |application )?(?:portal|online form|application form))[.!]?$/i;
const registration = /^register(?: online)? (?:through|via|using) (?:the )?(?:official )?((?:registration |online )?(?:portal|form))$/i;
const registrationCutoff = /^(?:registration deadline|registration closes|register by)(?: is| on|:)? (.+)$/i;
const universityNomination = /^(?:your |the )?(?:university|institution) (?:must nominate you|submits the nomination|must submit (?:your |the )?nomination)[.!]?$/i;
const refereeApplication = /^(?:your |the )?referee (?:must submit|submits|will submit) (?:your |the )?application[.!]?$/i;
const confirmedCost = /^((?:visa|travel|relocation|travel and moving) costs?) (?:is|are) (covered|included|not covered|not included)[.!]?$/i;
const sectionHeading = /^(?:overview|eligibility|eligibility requirements|what you receive|funding|benefits|application fee|application process|required documents|how to apply\??|who (?:can apply|is eligible)\??|costs?|key dates|important dates|application deadline|application instructions|what (?:the (?:award|scholarship|grant|fellowship)|interns) (?:covers|provides|receive)|applying|contact(?: us)?)\s*:?$/i;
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
      /(?:^|\/)(?:redirect|out|goto|jump|forward)(?:\/|$)/i.test(link.pathname) ||
      /%(?:2f|5c|23|3a|3f|25)/i.test(link.pathname) ||
      [...link.searchParams].some(([k,v]) => /token|password|secret|signature|api.?key|session|authorization|email|redirect|next|destination|return|url|target|continue/i.test(k) || /:\/\/|^\/\//.test(v))) return null;
  return link.href;
}

function sourceAt(url: string, line: Line, text: string) {
  return { text, url, source: 'Official page · line ' + line.number };
}

// This only proposes a destination. The caller must check permission and the
// actual network destination independently before requesting a single byte.
export function leadTarget(html:string,leadUrl:string) {
  if (/<base\b/i.test(html) || new TextEncoder().encode(html).length>256*1024)
    hold('The lead has an ambiguous base address or is too large.');
  const lead = new URL(leadUrl).hostname.replace(/^www\./,'');
  const links = htmlParts(html).anchors.filter(a =>
    /^(?:(?:visit|view|see|go to|read|open|check) (?:the )?)?(?:official (?:website|site|source|link|announcement|notice|(?:programme |program |scholarship |application )?(?:page|portal))|(?:programme|program|organiser|organizer) (?:website|page)|apply (?:now|here))\.?$/i.test(a.label));
  const destinations = [...new Set(links.map(a=>a.href))];
  if (destinations.length !== 1 || !URL.canParse(destinations[0])) hold('Need one unambiguous official link on the lead.');
  const [url] = destinations;
  const host = new URL(url).hostname;
  const checked = official(url,{id:'',url,domain:host,organisation:''});
  if (host.replace(/^www\./,'')===lead || checked!==url && checked!==url+'/')
    hold('The official link must point to a separate public HTTPS host.');
  return url;
}

const studentCutoff = /^(?:(?:student |internal |application |student application )?(?:deadline(?: for (?:student )?applications)?|applications? close|closing date(?: for applications)?|apply by|submit by)|(?:please )?submit (?:your |the )?(?:degree |funding )?application by|applications? (?:must be (?:submitted|received)|are due) by)(?: is| on|:)? (.+)$/i;
const separateSubjects = /^(?:(?:eligible )?(?:fields?(?: of study)?|disciplines?|subjects?)(?::| include| are)|applicants must (?:study|be studying|be enrolled in)) (.+)$/i;
const documentLine = /^(?:required (?:documents|materials): |(?:applicants (?:must|should) |you (?:must|should) |please )?(prepare|provide|upload|attach|include) (?:your )?|(?:your |the )?application must include )(.+)$/i;
const emailApplication = /^(?:e-?mail|send) (?:your |the )?(.+?) (?:by email )?to ([\w.+-]+@[a-z0-9.-]+\.[a-z]{2,})$/i;
const numbered = /^(?:(?:step )?\d{1,2}[).:] |(?:first|next|then|finally),? )/i;
const contactLine = /^(?:contact:? |(?:email|e-mail): )(?:(?:the )?(international office|admissions office)(?: at |: |, )?)?([\w.+-]+@[a-z0-9.-]+\.[a-z]{2,})?$/i;
const forbidden = /\b(closed|cancelled|postponed|suspended|withdrawn|expired|except|exclud\w*|ineligible|not eligible|non[- ]nigerian|restricted|reside\w*|residen\w*|citizenship|not open|cannot apply|no longer|subject to|unless|conditional on)\b/i;
const issueCost = /\b(fees?|payments?|deposits?|pay|pays|payable|charges?|charged|surcharge|levy|reimbursement|costs?|billed|free|waiver|waived)\b|[£₦€$]/i;
const kindWords = /\b(scholarship|fellowship|internship|grant|hackathon)s?\b/gi;
const namedProgramme = /^(?:the|this|each) (scholarship|fellowship|internship|grant|hackathon) (?:is|covers|provides|offers|includes)\b/i;
const safeIntro = /^(?:(?:(?:is )?(?:now )?accepting|invites|welcomes|has opened) applications|(?:offers|administers|runs|organises|organizes) (?:a|the|its) (scholarship|fellowship|internship|grant|hackathon))$/i;

function provider(text:string,src:Source,title:string,kind?:string) {
  const org = src.organisation.toLowerCase();
  const sentence = text.toLowerCase().replace(/^the /,'');
  if (text.replace(/^(?:organiser|organizer|provider|offered by)\s*:\s*/i,'').toLowerCase()===org) return true;
  if (sentence===title.toLowerCase()+' is offered by '+org) return true;
  if (!sentence.startsWith(org+' ')) return false;
  const [action,programme,...extra] = sentence.slice(org.length+1).split(' for ');
  const intro=safeIntro.exec(action);
  if (!intro || extra.length || intro[1] && intro[1]!==kind) return false;
  if (!programme) return true;
  return programme.replace(/^(?:its|the) /,'')===title.toLowerCase() ||
    !!kind && /^(?:(?:the|its|our) )?(?:\d{4} )?(?:(?:research|student|annual|summer) )?(scholarship|fellowship|internship|grant|hackathon)(?: program(?:me)?)?$/.exec(programme)?.[1]===kind;
}

function extract(page: Awaited<ReturnType<typeof readPage>>, src: Source, original: string, now: number, opts:Options): Candidate {
  const {title,fingerprint}=page;
  const url=src.url;
  const blocks = page.body.split(/\n/).map(s => s.replace(/\s+/g,' ').trim()).filter(Boolean)
    .map((text,i)=>({text,number:i+1}));
  const titleLines = blocks.filter(l=>l.text===title);
  if (!title || page.multiple || title.length > 160 || !titleLines.length || /@|https?:|[\p{Cc}\p{Cf}]/u.test(title))
    hold('Need one visible opportunity title.');
  if (blocks.length>1000 || page.body.length>100000) hold('This notice is too long to check reliably.');
  if (opts.fingerprint!==undefined && opts.fingerprint!==fingerprint) hold('The official page has changed. Check the new draft.');
  const corrections=opts.corrections ?? [];
  if (!Array.isArray(corrections) || corrections.length && (!opts.fingerprint || !opts.draft || corrections.length>4))
    hold('An edit needs the original official evidence.');
  const suggestions:Correction[]=[], accepted:Correction[]=[];
  const disputed=new Set<string>();
  const lines:Record<string,number>={}, profile:Record<string,string|null>={
    nationality:null,fields:null,applicationCost:null,contact:null,deadlineWAT:null,level:null,age:null,degree:null,year:null,visa:null,relocation:null,
  };
  const quotes:Candidate['quotes']={eligibility:null,funding:null,deadline:null,fee:null};
  const flags=new Set<string>();
  const unchecked:number[]=[];
  function issue(reason:string) {
    if (!opts.draft) hold(reason);
    flags.add(reason);
  }
  function record(key:string,line:Line) {
    if (lines[key]) {
      disputed.add(key);
      issue('Multiple or unclear statements for '+key+' on lines '+lines[key]+' and '+line.number+'.');
      return false;
    }
    lines[key]=line.number;
    quotes[key]=line.text;
    return true;
  }
  function confirm(field:string,line:Line,value:string) {
    const verified={field,line:line.number,value};
    if (corrections.some(c=>c?.field===field && c.line===line.number && c.value===value)) {
      accepted.push(verified);
      return true;
    }
    suggestions.push(verified);
    issue('Confirm '+field+' on line '+line.number+'.');
    return false;
  }
  record('title',titleLines[0]);
  // A publisher name such as “Grant Foundation” cannot establish the type.
  const name=title.toLowerCase(), org=src.organisation.toLowerCase();
  const kinds=(name.startsWith(org+' ') ? name.slice(org.length+1) : name).match(kindWords);
  const kind = kinds?.length===1 ? kinds[0].replace(/s$/,'') : undefined;
  if (!kind) issue('The opportunity type is unclear.');
  if (/\b(?:bachelors?|doctorate|hnd|women|female|male|men|stem|only|fully funded|paid|unpaid|free|guaranteed|apply)\b|[£₦€$]/i.test(title))
    issue('The opportunity title suggests a qualification or cost that needs manual confirmation.');
  if (/[\p{Cf}]/u.test(page.body)) issue('The notice contains ambiguous formatting.');
  if (forbidden.test(page.body)) issue('Eligibility, exclusions or open status need manual confirmation for Nigeria.');
  const sentences=blocks.filter(b=>b!==titleLines[0]).flatMap(({text,number})=>
    text.replace(numbered,'').split(/(?<=[.!?])\s+(?=[A-Z])|;\s+/).map(part=>({text:part,number})));
  const orgs=sentences.filter(l=>l.text.length<=400 && provider(l.text.replace(/[.!]$/,''),src,title,kind));
  if (orgs.length===1) record('organiser',orgs[0]);
  else issue('The named organiser does not match the verified source.');
  const contactDomain=src.domain.toLowerCase().replace(/^www\./,'');
  const conditions:string[]=[];
  const actions: {line:Line;text:string}[]=[];
  let audience:string|null=null,funding:string|null=null,applyUrl:string|undefined;
  let route='', destination:string|undefined, docs=0;
  let portal:string|undefined;
  let deadline:Line|undefined, institution:Line|undefined;
  let clock:ReturnType<typeof studentDeadline>|undefined, institutionClock:typeof clock;
  let unclearCost=false;
  function parseClock(value:string) {
    try {return studentDeadline(value,now);}
    catch (error) {
      if (!(error instanceof InspectionError)) throw error;
      issue(error.message);
    }
  }
  function addMaterials(line:Line,value:string,verb?:string) {
    const names=materials(value);
    if (!names) {issue('Cannot confirm the required documents on line '+line.number+'.');return;}
    const action = verb && /^(?:upload|attach)$/i.test(verb) ? verb[0].toUpperCase()+verb.slice(1).toLowerCase()+' these documents for your application — ' : 'Prepare the required ';
    const key=docs++ ? 'documents'+docs : 'documents';
    record(key,line);
    actions.push({line,text:action+names+'.'});
  }
  for (const line of sentences) {
    if (line===orgs[0] || sectionHeading.test(line.text)) continue;
    const text=line.text.replace(numbered,'').replace(/[.!]$/,'');
    if (line.text.length>400) {
      if (issueCost.test(text)) unclearCost=true;
      issue('Long statement on line '+line.number+' needs review.');
      continue;
    }
    if (/^(?:organiser|organizer|provider|offered by)\s*:/i.test(text)) {issue('The named organiser does not match the verified source.');continue;}
    if (/^(?:(?:the )?\d{4} (?:intake|applications)|applications) (?:is|are) (?:now )?open$/i.test(text)) continue;
    const programme=namedProgramme.exec(text);
    if (programme && programme[1].toLowerCase()!==kind) issue('The notice names a different opportunity type on line '+line.number+'.');
    const group=audienceFacts(text);
    if (group) {
      if (record('eligibility',line)) {
        audience=group.label;
        profile.nationality=group.nationality;
        if (group.names && record('fields',line)) profile.fields=group.names;
        if (group.level && record('level',line)) profile.level=group.level;
      }
      continue;
    }
    const named=separateSubjects.exec(text), scope=/^(?:subject area|area of study|study area): (.+)$/i.exec(text);
    if (named || scope) {
      const names=subjects((named ?? scope)![1]);
      if (!names) issue('Check the disciplines on line '+line.number+'.');
      else if ((!scope || confirm('fields',line,names)) && record('fields',line)) profile.fields=names;
      continue;
    }
    const charge=feeAmount(text), proposed=feeSuggestion(text);
    if (charge || proposed) {
      if (proposed && !confirm('fee',line,proposed)) unclearCost=true;
      else if (record('fee',line)) profile.applicationCost=charge ?? proposed;
      else unclearCost=true;
      continue;
    }
    const support=benefit(text);
    if (support) {if (record('funding',line)) funding=support;continue;}
    if (institutionalLabel.test(text)) {
      if (institution) issue('Multiple or unclear statements for institutional deadline.');
      else {
        institution=line;
        institutionClock=parseClock(text.replace(institutionalLabel,'').replace(/^:?\s*/,''));
      }
      continue;
    }
    const cutoff=studentCutoff.exec(text) ?? (kind==='hackathon' && registrationCutoff.exec(text));
    if (cutoff) {
      if (deadline) {issue('Multiple or unclear statements for student deadline.');clock=undefined;}
      else {deadline=line;clock=parseClock(cutoff[1]);}
      continue;
    }
    const register=kind==='hackathon' && (registration.exec(text) ?? /^register (?:now|here)$/i.exec(text));
    const direct=register || directApplication.exec(text) || /^apply (?:now|here)$/i.exec(text);
    const email=emailApplication.exec(text);
    const nomination=universityNomination.test(text), referee=refereeApplication.test(text);
    if (/^(?:create|register) (?:an?|your) account (?:on|in) (?:the )?(?:application |online )?portal$/i.test(text)) {
      if (lines.form || docs || route) issue('Check when the account needs to be created.');
      record('account',line);
      continue;
    }
    if (/^(?:complete|fill in|fill out) (?:the |your )?(?:online )?application form$/i.test(text)) {
      if (docs || route) issue('Check the order of the form and submission.');
      record('form',line);
      continue;
    }
    if (direct || nomination || referee || email) {
      if (!record('route',line)) continue;
      if (direct) {
        const label=direct[1]?.toLowerCase() ?? direct[0];
        const anchors=page.anchors.filter(anchor=>[label,text.toLowerCase()].includes(anchor.label.toLowerCase().replace(/[.!]$/,'')));
        if (anchors.length!==1) {issue('Need one visible link to the named application portal or form.');continue;}
        const href=anchors[0].href;
        // An organiser can attest to the exact public programme form the
        // owner pasted. Cite the notice and never create an outbound portal URL.
        if (opts.draft && href===opts.portalLead && /^https:\/\/[a-z0-9-]+\.smapply\.(?:io|ca)\/prog\/[a-zA-Z0-9_-]+\/?$/.test(href)) {
          record('apply_url',{text:href,number:line.number});
        } else {
          const target=portalTarget(href,url);
          if (!target || target===url || new URL(target).hash || official(href,src,url)!==target) {
            issue('The application link must be on the organiser’s site or match the exact SurveyMonkey Apply programme link you sent.');
            continue;
          }
          applyUrl=target;
          record('apply_url',{text:target,number:line.number});
        }
        portal=label;
        route=register ? 'Direct registration' : 'Direct application';
      } else if (email) {
        if (email[2].split('@')[1].toLowerCase()!==contactDomain) {issue('The submission email needs a domain check.');continue;}
        if (!/^(?:completed )?application(?: form)?$/i.test(email[1])) addMaterials(line,email[1]);
        destination=email[2];
        profile.contact=destination;
        record('contact',line);
        route='Email submission';
      } else route=nomination ? 'University nomination' : 'Referee submission';
      continue;
    }
    const list=documentLine.exec(text);
    if (list) {addMaterials(line,list[2],list[1]);continue;}
    const contact=contactLine.exec(text);
    if (contact) {
      if (contact[2] && contact[2].split('@')[1].toLowerCase()!==contactDomain) {issue('The contact email needs a domain check.');continue;}
      if (record('contact',line)) destination=contact[2] ?? contact[1];
      if (!destination) issue('The contact details need a human check.');
      profile.contact=destination ?? null;
      continue;
    }
    const cost=confirmedCost.exec(text);
    if (cost) {
      const key=/^visa/i.test(text)?'visa':'relocation';
      if (record(key,line)) {
        profile[key]=cost[2].toLowerCase();
        const name=cost[1].toLowerCase();
        conditions.push(name[0].toUpperCase()+name.slice(1)+(name.endsWith('s')?' are ':' is ')+profile[key]+'.');
      }
      continue;
    }
    const level=/^(?:study )?level: (.+)$/i.exec(text);
    if (level) {
      const value=levelKey(level[1]);
      if (!Object.hasOwn(levelValues,value)) issue('The level of study is ambiguous.');
      else if (record('level',line)) profile.level=levelValues[value].value;
      continue;
    }
    const age=/^(?:age(?: range)?: |applicants must be (?:aged )?)(\d{1,3})\s*(?:-|to|–)\s*(\d{1,3})(?: years(?: old)?)?$/i.exec(text);
    if (age && +age[1]>=1 && +age[1]<+age[2] && +age[2]<=120) {
      if (record('age',line)) profile.age=+age[1]+'–'+ +age[2];
      continue;
    }
    const degree=/^(?:degree: |applicants must (?:hold|have) (?:a |an )?)(.+)$/i.exec(text);
    if (degree && Object.hasOwn(degreeValues,levelKey(degree[1]))) {
      if (record('degree',line)) profile.degree=degreeValues[levelKey(degree[1])];
      continue;
    }
    const year=/^(?:year of study: |applicants must be in their )((?:first|second|third|fourth|fifth|sixth|final) year|[1-6]00 level)$/i.exec(text);
    if (year) {if (record('year',line)) profile.year=year[1].toLowerCase();continue;}
    if (issueCost.test(text) && !/^(?!.*\b(?:application|registration|processing|deposit|pay|charge)\b).*\b(?:visa|moving|travel|relocation|participation costs)\b/i.test(text)) unclearCost=true;
    if (opts.draft) unchecked.push(line.number);
    else if (/\b(?:apply|referee|nomination)\b/i.test(text)) issue('The official submission role or visible link needs a human check on line '+line.number+'.');
    else issue('Line '+line.number+' needs a human check.');
  }
  if (unchecked.length) {
    const locations=[...new Set(unchecked)];
    issue('Check '+(locations.length===1?'line ':'lines ')+locations.slice(0,6).join(', ')+(locations.length>6?' and other unverified details.':'.'));
  }
  if (accepted.length!==corrections.length || new Set(accepted.map(c=>c.field)).size!==accepted.length)
    hold('A correction did not match the proposed fact and line on the official page.');
  if (disputed.has('eligibility') || disputed.has('fields')) {
    profile.fields=null;
    if (disputed.has('eligibility')) {audience=null;profile.nationality=null;}
  }
  if (disputed.has('funding')) funding=null;
  if (disputed.has('route')) {route='';applyUrl=undefined;}
  if (!audience) issue('Missing positive evidence for Nigerian eligibility.');
  if (!profile.fields) issue('Confirm eligible fields of study.');
  if (!funding) issue('The benefit or its conditions need review.');
  if (!opts.draft && !profile.applicationCost) hold('Missing official evidence for application costs.');
  if (!clock) issue('Confirm the current student deadline.');
  if (!route) issue('Confirm the official application route.');
  if (!docs) issue('Cannot confirm the required documents.');
  if ((lines.account || lines.form) && !portal?.endsWith('portal')) issue('Confirm where to complete the online steps.');
  const nomination=route==='University nomination', referee=route==='Referee submission';
  const registering=route==='Direct registration';
  if (registering && lines.form) issue('Confirm whether an application form is required before registration.');
  if (kind==='hackathon' && route && deadline && registering!==registrationCutoff.test(deadline.text)) {
    issue('The registration and application steps need their own matching deadline.');
    clock=undefined;
  }
  if ((nomination || referee) && !/^student\b/i.test(deadline?.text ?? ''))
    issue('An institutional deadline cannot replace an earlier student deadline.');
  if (nomination && !destination) issue('Need a confirmed university nomination contact.');
  if (clock && deadline) {
    profile.deadlineWAT=clock.wat;
    record('deadline',deadline);
    if (institutionClock && institution) {
      if (!nomination) issue('An additional institutional deadline requires manual review.');
      const ordered = clock.deadline_at && institutionClock.deadline_at
        ? Date.parse(clock.deadline_at) < Date.parse(institutionClock.deadline_at)
        : clock.wat.slice(0,10) < institutionClock.wat.slice(0,10);
      if (!ordered) issue('The institutional cutoff must follow the confirmed student cutoff.');
      profile.institutionDeadlineWAT=institutionClock.wat;
      profile.institutionDeadlineOn=institutionClock.deadline_on;
      if (institutionClock.deadline_at) profile.institutionDeadlineAt=institutionClock.deadline_at;
      record('institutionDeadline',institution);
      conditions.push('The university nomination deadline is '+deadlineDisplay(institutionClock));
    }
  }
  const titleLevel=levelName.exec(title);
  if (titleLevel && levelValues[levelKey(titleLevel[1])].value!==profile.level)
    issue('The level of study is ambiguous or contradicts the title.');
  if (profile.level) conditions.push(Object.values(levelValues).find(l=>l.value===profile.level)!.description+' required.');
  if (profile.age) conditions.push('Age range '+profile.age.replace('–',' to ')+'.');
  if (profile.degree) conditions.push('Degree requirement '+profile.degree+'.');
  if (profile.year) conditions.push('Required year of study '+profile.year+'.');
  if (unclearCost) profile.applicationCost=null;
  const cost=profile.applicationCost;
  const fee=cost===null?null:cost!=='No application fee';
  const warning=fee===null?'Application fee unknown.':fee?'Application fee of '+cost+'.':'No application fee.';
  const eligibility=audience && profile.fields ? audience+(profile.fields==='All disciplines'?'':' in '+profile.fields) : audience;
  const summary=(funding?src.organisation+' offers '+funding+'. ':'Benefit unconfirmed. ')+
    (eligibility && profile.fields ? eligibility+' can apply'+(profile.fields==='All disciplines'?' across disciplines':'')+
      (profile.level || profile.age || profile.degree || profile.year ? ' if they meet the listed requirements.' : '.') : 'Eligibility unconfirmed.');
  const watchOut=[warning,...conditions,!profile.visa || !profile.relocation ?
    'Confirm any unlisted visa or moving costs before you commit.' : 'Review the full funding terms before you commit.'].join(' ');
  const steps=actions.map(action=>sourceAt(url,action.line,action.text));
  const cite=(key:string,text:string)=>sourceAt(url,{number:lines[key],text:''},text);
  if (lines.form) steps.unshift(cite('form','Enter your details on the application form.'));
  if (lines.account) steps.unshift(cite('account','Register for access to the application portal.'));
  if (nomination && destination) steps.unshift(cite('contact','Ask '+destination+' how to submit your nomination file to the university.'));
  if (route) {
    steps.push(cite('route',nomination ? 'Follow the university’s instructions for putting your file forward. The university submits the nomination.'
      : referee ? 'Ask your referee to make the submission and confirm when it has been sent.'
      : route==='Email submission' ? 'Email your application to '+destination+'.'
      : /^(?:register|apply) (?:now|here)$/i.test(portal ?? '') ? 'On the organiser’s notice, select “'+portal+'” to '+(registering?'register.':'apply.')
      : registering ? 'Use the organiser’s '+portal+' to register.'
      : !applyUrl ? 'Open the organiser’s notice and follow its '+portal+' link to submit your application.'
      : 'Use the organiser’s '+portal+' to submit your application.'));
  }
  if (destination && !nomination && route!=='Email submission') steps.push(cite('contact','If you need help with your submission, contact '+destination+'.'));
  if (clock) steps.push(cite('deadline',(registering?'Complete registration by ':'Confirm submission by ')+deadlineDisplay(clock)));
  if (steps.length>8 || new Set(steps.map(s=>s.text)).size!==steps.length || watchOut.length>500 || summary.length>500)
    issue('The application guide needs a human check.');
  const candidate:Candidate={
    url,...(applyUrl ? {apply_url:applyUrl} : {}),original_url:original,title,kind,organiser:src.organisation,
    eligibility,funding,fee_required:fee,deadline_on:clock?.deadline_on ?? null,
    ...(clock?.deadline_at?{deadline_at:clock.deadline_at}:{}),quotes,
    flags:[...flags].slice(0,12),confidence:flags.size?'review':'high',lines,profile,
    guide:{route,summary,watchOut,steps:steps.slice(0,8)},
  };
  const legacy = !opts.draft && kind!=='hackathon' && !/^apply (?:now|here)$/i.test(portal ?? '') && profile.fields==='All disciplines' && lines.fields===lines.eligibility &&
    fee===false && route!=='Email submission' && !lines.account && !lines.form && docs===1;
  if (!legacy) {
    if (flags.size) reviewDetails(candidate,sentences,now);
    candidate.parser='prose-v1';
    candidate.fingerprint=fingerprint;
    if (suggestions.length) candidate.suggestions=suggestions.slice(0,4);
    // Preserve confirmation order so the publication transaction can compare
    // the revised draft with the owner's sequence, not the order in the HTML.
    if (accepted.length) candidate.corrections=corrections.map(c=>accepted.find(a=>a.field===c.field)!);
  } else {
    // Preserve the four original evidence excerpts for callers of the strict API.
    candidate.quotes={eligibility:quotes.eligibility,funding:quotes.funding,deadline:quotes.deadline,fee:quotes.fee};
    candidate.eligibility=quotes.eligibility;
    candidate.funding=quotes.funding;
    delete profile.fields;
    delete profile.institutionDeadlineOn;
    delete profile.institutionDeadlineAt;
    delete lines.apply_url;
    if (lines.fields===lines.eligibility) delete lines.fields;
  }
  return candidate;
}

export async function inspectLink(url:string,sources:Source[],fetcher:typeof fetch,now = Date.now(),opts:Options={}) {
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
  return {source,candidate:extract(page,source,url,now,opts)};
}

// Preserve explicit evidence even when a closed call, missing role or complex
// conditions prevent approval. No hints are used by the readiness calculation.
function reviewDetails(d:Candidate,sentences:Line[],now:number) {
  const lines=d.lines!, profile=d.profile!, guide=d.guide!;
  const evidence=(key:string,line:Line)=>{
    lines[key]=line.number;
    d.quotes[key]=line.text;
  };
  const safe=sentences.filter(l=>l.text.length<=400 && !/https?:\/\/|@|[\p{Cf}\p{Cc}]/u.test(l.text));
  // A monetary grant, an internship requirement or a link to a related
  // programme is not a type declaration. Body hints never override a title.
  if (!d.kind && !d.title.match(kindWords)) {
    const declarations=safe.filter(line=>namedProgramme.test(line.text));
    const types=new Set(declarations.map(line=>namedProgramme.exec(line.text)![1].toLowerCase()));
    if (types.size===1) {
      d.kind=[...types][0];
      evidence('kind',declarations[0]);
    }
  }
  for (const line of safe) {
    if (!d.funding && !lines.funding) {
      const hint=supportHint(line.text);
      if (hint) {d.funding=hint;evidence('funding',line);}
    }
    if (!d.eligibility && !lines.eligibility) {
      const hint=eligibilityHint(line.text);
      if (hint) {d.eligibility=hint;evidence('eligibility',line);}
    }
  }
  const feeMentions=sentences.filter(l=>/\b(?:application|applying|apply)\b.{0,40}\b(?:fees?|charges?|costs?|free)\b|\b(?:fees?|charges?|costs?|free)\b.{0,40}\b(?:application|applying|apply)\b/i.test(l.text));
  if (!lines.fee && feeMentions.length===1 && safe.includes(feeMentions[0])) {
    const line=feeMentions[0];
    if (/^(?:[A-Z][A-Z0-9]{1,14}|We) (?:does|do) not charge (?:any )?(?:processing or )?application fees?(?: for any of its programs?(?: at any stage)?)?\.?$/.test(line.text)
      || /^applying is free, and (?:you|applicants) may (?:have|submit) (?:only )?one (?:active )?(?:[A-Z]{2,12} )?application at a time\.?$/i.test(line.text)) {
      d.fee_required=false;
      profile.applicationCost='No application fee';
      guide.watchOut=guide.watchOut.replace(/^Application fee unknown\./,'No application fee.');
      evidence('fee',line);
    }
  }
  // Dates on a lapsed notice are useful when explaining why it was held.
  if (!d.deadline_on) {
    const dates=safe.filter(l=>/\b(?:deadline|applications? clos(?:e|ed)|registration closes|register by|apply by|submit by|closing date)\b/i.test(l.text) && /\d{4}/.test(l.text));
    if (dates.length===1) {
      const line=dates[0];
      const printed=/^(?:applications? closed on|(?:the )?deadline for submission of (?:project )?(?:bids|applications|proposals) is) (.+)$/i.exec(line.text) ?? studentCutoff.exec(line.text) ?? (d.kind==='hackathon' && registrationCutoff.exec(line.text));
      if (printed) {
        try {
          const past=parseDate(printed[1],now,true);
          if (past.deadline_on < new Date(now+3600000).toISOString().slice(0,10)) {
            d.deadline_on=past.deadline_on;
            if (past.deadline_at) d.deadline_at=past.deadline_at;
            profile.deadlineWAT=past.wat;
            evidence('deadline',line);
            if (!d.flags.includes('The student deadline has passed.')) d.flags.unshift('The student deadline has passed.');
          }
        } catch (error) { if (!(error instanceof InspectionError)) throw error; }
      }
    }
  }
  if (!guide.steps.length) {
    for (const line of safe) {
      const action=actionHint(line.text);
      if (!action || guide.steps.some(s=>s.text===action)) continue;
      guide.steps.push(sourceAt(d.url,line,action));
      evidence('step'+guide.steps.length,line);
      if (guide.steps.length===4) break;
    }
  }
}
