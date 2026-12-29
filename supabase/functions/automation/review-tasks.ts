import { createHash } from 'node:crypto';
import { htmlParts, type Candidate } from './extract.ts';

type Task = NonNullable<Candidate['guide']>['steps'][number];

// Private checks for the editor. These are prompts to inspect a particular part
// of the notice, not inferred requirements or a second path to publication.
const prompts: [string, RegExp, string][] = [
  ['guidance', /^(?:please )?(?:refer to|see|follow|use) the link below for (?:the )?(?:detailed )?application guidelines and (?:application )?(?:document )?templates?:?$/i,
    'Find the linked application instructions and check which document templates to use.'],
  ['guidance', /^read (?:the )?(?:application )?guidelines and (?:the )?faqs? before (?:applying|creating a request|starting your application)$/i,
    'Check the guidelines and FAQ before opening a request.'],
  ['group', /^(?:find|choose|identify) (?:a |one )(?:suitable )?research group(?: or staff scientist)?$/i,
    'Identify a research group that fits the proposed work.'],
  ['groupRules', /^(?:make sure to )?follow (?:any )?(?:additional |specific )?instructions(?: or requirements)? (?:specified |provided )?on the research group['’]s website$/i,
    'Look for group-specific instructions before using the general process.'],
  ['nomination', /^(?:your |the )?(?:home )?(?:university|institution) must (?:nominate (?:you|applicants)|submit (?:a |the |your )?nomination)(?: through the (?:online )?portal)?$/i,
    'Ask the university which office handles nominations and when it needs the file.'],
  ['degree', /^(?:the )?(?:main )?degree application is sufficient to be considered for (?:a |the )?scholarship$/i,
    'Check how the degree application enters scholarship consideration.'],
  ['referee', /^referees? (?:have until |must submit (?:their )?(?:letters|references) by )\d{1,2} [a-z]+ \d{4}\b/i,
    'Check the separate reference cutoff with the referee.'],
  ['cv', /^(?:an? attached |attach (?:your |a )?)cv (?:\(in pdf format\)|as a pdf)(?:, listing relevant experience and education history)?$/i,
    'Check the CV attachment is in PDF format.'],
  ['dates', /^(?:your )?preferred (?:internship['’]s )?start date and expected duration$/i,
    'Include the proposed start date and length of the placement.'],
  ['timing', /^(?:your )?(?:proposed )?start date must be at least (?:three|3) months after (?:the date you submit your application|submission)$/i,
    'Check that the planned start falls at least three months after applying.'],
  ['delivery', /^(?:send|post|deliver)(?: or deliver)? the hard[- ]copy (?:form|application) and supporting documents to\b/i,
    'Check the receiving office and address for the paper form and supporting documents.'],
  ['handoff', /^send your application email directly to the research group leader(?: \(pi\))? or staff scientist\b/i,
    'Check the group leader or staff scientist’s official address and any CC instructions.'],
  ['portal', /^submit your (?:funding )?application through the application box on this page(?: by \d{1,2} [a-z]+ \d{4})?$/i,
    'Locate the application box on the official notice and check its closing date.'],
];

export function reviewTasks(html:string,candidate:Candidate):Task[] {
  if (candidate.confidence!=='review' || candidate.fingerprint!==createHash('sha256').update(candidate.url+'\n'+html.trim()).digest('hex')) return [];
  const {body}=htmlParts(html);
  if (/\b(?:closed|withdrawn|expired|cancelled|suspended|postponed|no longer accepting)\b|[\p{Cf}]/iu.test(body)
      || candidate.flags.some(f=>/deadline (?:has passed|dated today)|multiple or unclear statements for (?:student deadline|route)/i.test(f))) return [];
  const rows=body.split(/\n/).map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean);
  const tasks=new Map<string,Task>();
  for (const [index,raw] of rows.entries()) {
    if (raw.length>600 || /\b(?:unless|except|do not|instead|not required|fees?|charges?|payment|pay|waiver)\b|[£₦€$]/i.test(raw)) continue;
    const sentences=raw.replace(/^(?:step )?\d{1,2}[).:] /i,'').split(/[.!?](?:\s|$)/);
    for (const [key,pattern,text] of prompts) {
      if (!tasks.has(key) && sentences.some(line=>pattern.test(line))) tasks.set(key,{text,url:candidate.url,source:'Official page · line '+(index+1)});
    }
  }
  // Keep the actor and submission instructions at the end. When a more
  // specific check exists for a parser hint, do not repeat the generic hint.
  const existing=candidate.guide?.steps ?? [];
  const additional=existing.filter(s=>!(tasks.has('group') && /^Choose a research group/.test(s.text)) &&
    ![...tasks.values()].some(h=>h.source===s.source || h.text===s.text));
  const first=['guidance','group','groupRules','nomination','degree','referee','timing'];
  const checks=(keys:string[])=>keys.flatMap(k=>tasks.get(k)??[]);
  const closing=additional.filter(s=>/^(?:Confirm submission|Use the organiser|Email your application)/.test(s.text));
  const last=[...checks(['handoff','portal']),...closing];
  const preparation=[...checks(first),...additional.filter(s=>!closing.includes(s)),...checks(['cv','delivery','dates'])];
  return [...preparation.slice(0,Math.max(0,5-last.length)),...last].slice(0,5);
}
