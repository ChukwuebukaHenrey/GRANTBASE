import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { parse, type Node } from 'ultrahtml';

export interface Source { id: string; url: string; organisation: string; domain: string; lead?: boolean; revision?: string }
export type Correction = { field: string; line: number; value: string };
export interface Candidate {
  parser?: 'prose-v1'; fingerprint?: string;
  suggestions?: Correction[]; corrections?: Correction[];
  guide?: { route: string; summary: string; watchOut: string; steps: { text:string; url:string; source:string }[] };
  lines?: Record<string,number>; kind?: string; original_url?: string; apply_url?: string; deadline_at?: string;
  profile?: Record<string,string | null>;
  url: string; title: string; organiser: string; eligibility: string | null; funding: string | null;
  deadline_on: string | null; fee_required: boolean | null;
  quotes: Record<'eligibility' | 'funding' | 'deadline' | 'fee', string | null> & Record<string, string | null>;
  flags: string[]; confidence: 'high' | 'review';
}
type Options = { fetcher: typeof fetch; ai?: (text: string) => Promise<string | null> };
type Raw = Record<string, unknown>;
type Item = { url: string; title: string; body: string; organiser?: string; structured?: boolean; date?: string; flags?: string[] };
const list = (v: unknown): unknown[] => v == null ? [] : Array.isArray(v) ? v : [v];
const obj = (v: unknown): Raw => v && typeof v === 'object' && !Array.isArray(v) ? v as Raw : {};
const text = (v: unknown): string => typeof v === 'string' ? v.trim() : '';
const clean = (s: string) => s.replace(/\s+/g,' ').trim();
const MAX_BYTES = 256 * 1024, MAX_ITEMS = 8;

// The owner and SQL must already have approved the exact URL. No entry URL,
// embedded link, redirect, or text returned by the model is ever fetched.
const denied = new Set(('devpost.com github.io github.com gitlab.io vercel.app pages.dev workers.dev netlify.app web.app ' +
  'wordpress.com blogspot.com medium.com substack.com notion.site notion.so google.com forms.gle microsoft.com ' +
  'amazonaws.com onrender.com wixsite.com weebly.com webflow.io carrd.co typeform.com jotform.com forms.office.com ' +
  'forms.app docs.google.com drive.google.com bit.ly tinyurl.com t.co t.me x.com facebook.com instagram.com ' +
  'twitter.com linkedin.com youtube.com linktr.ee herokuapp.com glitch.me firebaseapp.com nip.io sslip.io localtest.me').split(' '));

export function official(input: string, source: Source, base?: string): string | null {
  if (!input || input.length > 2000 || /[\s\\\u0000-\u001f\u007f]/.test(input) || input.startsWith('//')) return null;
  try {
    const u = new URL(input, base), host = u.hostname;
    const authority = /^https:\/\/([^/?#]*)/i.exec(input)?.[1];
    if ((!base || /^[a-z][a-z0-9+.-]*:/i.test(input)) && authority?.toLowerCase() !== host) return null;
    if (u.protocol !== 'https:' || u.username || u.password || u.port || host.length > 253 ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(host) ||
        /(?:^|\.)(?:local|internal|localhost|invalid|home|test|lan|onion|arpa|example)$/.test(host) ||
        host.replace(/^www\./,'') !== source.domain.toLowerCase().replace(/^www\./,'') ||
        host.split('.').some((_, i, a) => denied.has(a.slice(i).join('.'))) ||
        [...u.searchParams.keys()].some(k => /token|password|secret|signature|api.?key|session|authorization|email/i.test(k))) return null;
    u.hash = '';
    return u.href.length <= 2000 ? u.href : null;
  } catch { return null; }
}

// A portal URL may identify a programme without granting permission to read it.
export function restrictedPortal(url:string) {
  return URL.canParse(url) && /(?:^|\.)(?:smapply\.(?:io|ca)|surveymonkey\.(?:com|ca))$/.test(new URL(url).hostname);
}

export class SourceFormatError extends Error {}

export async function readSource(source: Source, fetcher: typeof fetch) {
  if (restrictedPortal(source.url)) throw Error('Application portal is for manual use only');
  const url = official(source.url, source);
  if (!url || (url !== source.url && url !== source.url + '/') || !source.organisation.trim()) throw new Error('Source URL or organiser is not approved');
  const response = await fetcher(url, { redirect:'error', credentials:'omit', signal:AbortSignal.timeout(8000),
    headers:{ Accept:'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html, application/ld+json, application/json',
      'User-Agent':'GrantBaseScholarships/1.0 (+https://grantbase-staging.pages.dev/about/verification)' } });
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() ?? '';
  if (response.status !== 200 || response.redirected || response.url && response.url !== url || !response.body ||
      Number(response.headers.get('Content-Length')) > MAX_BYTES ||
      !/^(?:application\/(?:rss\+xml|atom\+xml|xml|ld\+json|json|xhtml\+xml)|text\/(?:html|plain|xml))$/.test(type)) {
    await response.body?.cancel();
    throw new SourceFormatError('Source response refused (' + response.status + ')');
  }
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', {fatal:true});
  let body = '', size = 0;
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw new SourceFormatError('Source exceeds byte limit');
      body += decoder.decode(value,{stream:true});
    }
  } finally { await reader.cancel(); }
  body = (body + decoder.decode()).trim();
  if (!body) throw new SourceFormatError('Empty scholarship source');
  return {body,type};
}

const entities: Record<string,string> = { amp:'&', quot:'"', apos:"'", nbsp:' ', rsquo:'’', ndash:'–', mdash:'—', pound:'£', euro:'€' };
function decode(s: string) {
  return s.replace(/&([a-z]+|#(?:x[0-9a-f]+|[0-9]+));/gi, (raw, name:string) => {
    if (!name.startsWith('#')) return Object.hasOwn(entities,name) ? entities[name] : raw;
    const code = Number(name.replace(/^#x/i,'0x').replace(/^#/,''));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '�';
  });
}
export function htmlParts(html: string, mode:'notice'|'policy'='notice') {
  const headings: string[] = [], scripts: string[] = [], anchors: {href:string;label:string}[] = [];
  let title = '';
  function visit(node: Node, depth = 0): string {
    if (depth > 48) throw new Error('Source nesting limit exceeded');
    if (node.type === 2) return decode(node.value).replace(/\s+/g,' ');
    if (node.type !== 0 && node.type !== 1) return '';
    const attrs = Object.fromEntries(Object.entries(node.attributes ?? {}).map(([k,v])=>[k.toLowerCase(),v]));
    const name = node.type === 1 ? node.name.toLowerCase() : '';
    if (name === 'script' && attrs.type?.toLowerCase() === 'application/ld+json') {
      if (scripts.length < 12) scripts.push(node.children.map((c: Node) => c.type === 2 ? c.value : '').join(''));
      return '';
    }
    if (/^(script|style|template|noscript|svg|form|iframe)$/.test(name) ||
      (mode==='notice' && (name==='nav' || name==='footer')) ||
      'hidden' in attrs || attrs['aria-hidden']?.toLowerCase() === 'true' ||
      /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attrs.style ?? '')) return '';
    const s = node.children.map((n: Node) => visit(n, depth+1)).join('');
    if (name === 'title') { title = clean(s); return ''; }
    if (name === 'a' && attrs.href && clean(s)) anchors.push({href:decode(attrs.href),label:clean(s)});
    if (name === 'h1') headings.push(clean(s));
    if (name === 'td' || name === 'th') return ' '+s+' ';
    return /^(p|li|div|article|section|footer|nav|h[1-6]|tr|br|dt|dd)$/.test(name) ? '\n' + s + '\n' : s;
  }
  const body = visit(parse(html));
  return {title:headings[0] || title, body, scripts, anchors, links:anchors.map(a=>a.href), multiple:headings.length > 1};
}

function feedItems(body: string, source: Source): Item[] {
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(body) || XMLValidator.validate(body) !== true) throw new Error('Invalid scholarship feed');
  const doc = new XMLParser({parseTagValue:false, ignoreAttributes:false, maxNestedTags:24,
    transformTagName: name => name.slice(name.indexOf(':') + 1)}).parse(body);
  const feed = doc.rss?.channel ?? doc.feed;
  if (!feed) throw new Error('Unsupported scholarship feed');
  const items: Item[] = [];
  for (const entry of list(feed.item ?? feed.entry).slice(0,48).map(obj)) {
    if (items.length >= MAX_ITEMS) break;
    const link = list(entry.link).map(obj).find(l => !l['@_rel'] || l['@_rel']==='alternate');
    const raw = text(entry.link) || text(link?.['@_href']);
    if (!raw.startsWith('https://') && (entry['@_xml:base'] || feed['@_xml:base'] || link?.['@_xml:base'])) continue;
    const url = official(raw, source, source.url);
    const title = clean(text(entry.title) || text(obj(entry.title)['#text']));
    if (!url || !/\bscholarships?\b/i.test(title)) continue;
    const content = entry.encoded ?? entry.content ?? entry.description ?? entry.summary;
    items.push({url,title,body:htmlParts(text(content) || text(obj(content)['#text'])).body, structured:true});
  }
  return items;
}

function jsonItems(raw: string, source: Source): Item[] {
  const doc = JSON.parse(raw), items: Item[] = [];
  for (const item of list(doc?.['@graph'] ?? doc).slice(0,48).map(obj)) {
    if (items.length >= MAX_ITEMS) break;
    const title = clean(text(item.name ?? item.headline));
    const url = item.url == null ? source.url : official(text(item.url), source, source.url);
    if (!url || !title || !/\bscholarships?\b/i.test(title + ' ' + text(item['@type']))) continue;
    const org = item.provider ?? item.organizer ?? item.funder ?? item.sponsor;
    const date = text(item.applicationDeadline ?? item.applicationCloseDate);
    const body = [item.description,item.eligibility,item.eligibilityRequirements,item.funding,item.benefits,item.applicationFee]
      .map(text).filter(Boolean).map(v => htmlParts(v).body).join('\n');
    const organiser = text(obj(org).name) || text(org);
    const flags = [];
    if (org != null && !organiser) flags.push('confirm organiser');
    if (item.applicationFee != null && !text(item.applicationFee)) flags.push('confirm fee structure');
    if (date && !dateOnly(date)) flags.push('confirm deadline');
    items.push({url,title,body,date,organiser,structured:true,flags});
  }
  return items;
}

const dateToken = /\b(?:\d{4}-\d\d-\d\d|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})\b/g;
function dateOnly(raw: string): string | null {
  let iso = raw;
  if (!/^\d{4}-\d\d-\d\d$/.test(raw)) {
    const parts = raw.toLowerCase().replace(',','').split(/\s+/);
    const month = 'january february march april may june july august september october november december'
      .split(' ').findIndex(m => parts.includes(m) || parts.includes(m.slice(0,3)));
    if (month === -1) return null;
    const day = parts.find(x => /^\d{1,2}$/.test(x));
    if (!day) return null;
    iso = parts[2] + '-' + String(month+1).padStart(2,'0') + '-' + day.padStart(2,'0');
  }
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === iso ? iso : null;
}

const personal = /@|https?:\/\/|(?:\d[\s()+-]*){9,}|\b(?:password|token|secret|contact|phone|e-?mail|address|login|passport)\b/i;
const qualifying = /\b(?:nigerians?|nigeria|all (?:nationalities|countries)|worldwide)\b/i;
const restricted = /\b(?:except|excluding|excluded|excludes?|ineligible|not|restricted|only|must|cannot|unable|residents? of|permanent residence|gpa|age limit|undergraduates?|postgraduates?|masters?|doctoral|phd|women|men|citizenship|resident in|citizens of|citizen of|exclusively|exemption|non[- ]nigerian|notwithstanding)\b/i;
const funded = /tuition|stipend|funding|funded|award of|support of|₦|\b(?:USD|NGN)\b|bursary|grant of/i;
const free = /\b(?:no (?:application )?fees?|free to apply|applications? (?:is |are )?free)\b/i;
const cost = /\b(?:payment|(?:application|registration|processing|administrative|verification) fees?|deposit|payable|pay|charged|(?:fees?|costs?) (?:of|is|required|apply|payable))\b/i;
const hasCost = (s: string) => cost.test(s.replace(/\bno (?:application )?fees?\b/ig,' '));
const closes = /\b(?:deadlines?|applications? clos(?:e|es|ing)|closing date|apply by)\b/i;

async function candidate(item: Item, source: Source, ai?: Options['ai']): Promise<Candidate> {
  const flags = new Set<string>(item.flags);
  const full = clean(item.body);
  if (item.date && (personal.test(item.date) || item.date.length > 400)) { item.date = ''; flags.add('confirm deadline'); }
  const lines = item.body.split(/\n|(?<=[.!?])\s+/).map(clean).filter(s => s.length >= 3 && s.length <= 400 && !personal.test(s));
  const pick = (re: RegExp) => lines.find(s => re.test(s)) ?? null;
  const deadlines = lines.filter(s => closes.test(s) && s.match(dateToken));
  const quotes: Candidate['quotes'] = {
    eligibility:pick(qualifying), funding:pick(funded), deadline:deadlines[0] ?? (item.date || null), fee:pick(free) ?? lines.find(hasCost) ?? null
  };
  if (item.organiser && item.organiser.toLowerCase() !== source.organisation.toLowerCase()) flags.add('organiser mismatch');
  if (restricted.test(item.title + ' ' + full)) flags.add('check restrictions');
  if (hasCost(full)) flags.add('check costs');
  if (/\b(?:closed|expired|cancelled|withdrawn|postponed)\b/i.test(full)) flags.add('check status');
  if (item.body.length > 24000) flags.add('long document');
  if (!item.structured && ai && Object.values(quotes).some(q => !q)) {
    const excerpt = lines.filter(s => !/\b(?:author|written by|prepared by|submitted by|signed by|applicant name|linkedin|whatsapp)\b/i.test(s) && /^[\p{L}\p{N}\s.,£$₦€:;()'’-]+$/u.test(s)).join('\n').slice(0,2200);
    if (excerpt) {
      flags.add('verify suggested quotes');
      try {
        const raw = await ai(excerpt);
        const hints = raw && raw.length <= 3000 ? obj(JSON.parse(raw)) : {};
        for (const key of Object.keys(quotes) as (keyof Candidate['quotes'])[]) {
          const hint = text(hints[key]);
          if (!quotes[key] && hint.length >= 3 && hint.length <= 400 && excerpt.includes(hint)) quotes[key] = hint;
        }
      } catch { flags.add('model unavailable'); }
    }
  }
  if (!quotes.eligibility || !qualifying.test(quotes.eligibility) ||
    !/\b(?:open to|eligible|may apply|can apply|accepts?|welcome)\b/i.test(quotes.eligibility) ||
    !/\b(?:all fields|all disciplines|any field|any discipline)\b/i.test(quotes.eligibility)) flags.add('confirm Nigerian eligibility and fields');
  if (!quotes.funding || !funded.test(quotes.funding) || /\b(?:no|not|none|without|unfunded)\b/i.test(quotes.funding)) flags.add('confirm funding');
  const fee_required = hasCost(full) ? (pick(free) ? null : true) : pick(free) ? false : null;
  if (fee_required !== false) flags.add('confirm fee');
  const dates = [...deadlines, item.date || '', quotes.deadline ?? ''].flatMap(s => s.match(dateToken) ?? []);
  const unique = [...new Set(dates.map(dateOnly))];
  const deadline_on = unique.length === 1 ? unique[0] : null;
  const remaining = Date.parse(deadline_on ?? '') - Date.now();
  if (!deadline_on || remaining <= 0 || remaining > 366 * 86400000 || deadlines.some(s => /\d:\d\d|\b(?:am|pm|noon|midnight)\b/i.test(s)))
    flags.add('confirm deadline');
  if (item.title.length > 160 || item.title.length < 3) flags.add('check title');
  return {url:item.url, title:item.title.slice(0,160), organiser:source.organisation,
    eligibility:quotes.eligibility, funding:quotes.funding, deadline_on, fee_required, quotes,
    flags:[...flags], confidence:flags.size ? 'review' : 'high'};
}

export async function discover(source: Source, {fetcher,ai}: Options): Promise<Candidate[]> {
  const {body,type} = await readSource(source, fetcher);
  let items: Item[];
  if (/^(?:application\/(?:rss\+xml|atom\+xml|xml)|text\/xml)$/.test(type) || /^(?:<\?xml|<rss\b|<feed\b)/i.test(body))
    items = feedItems(body,source);
  else if (type.endsWith('json')) items = jsonItems(body,source);
  else {
    const page = htmlParts(body);
    items = [];
    for (const script of page.scripts) {
      try { items.push(...jsonItems(script,source)); } catch { /* still check visible text */ }
    }
    if (items.length) {
      if (items.length === 1) {
        const item = items[0];
        if (page.multiple || (page.title && clean(page.title).toLowerCase() !== item.title.toLowerCase()))
          item.flags = [...(item.flags ?? []), 'confirm scholarship title'];
        item.body += '\n' + page.body;
      }
      else for (const i of items) i.flags = [...(i.flags ?? []), 'multiple scholarships on page'];
    } else if (page.title && /\bscholarships?\b/i.test(page.title)) {
      items.push({url:source.url, title:page.title, body:page.body, flags:page.multiple ? ['multiple headings'] : []});
    }
  }
  const seen = new Set<string>(), results: Candidate[] = [];
  for (const item of items) {
    if (seen.has(item.url) || personal.test(item.title)) continue;
    if (items.some(other => other.url === item.url && (other.title !== item.title || other.body !== item.body)))
      item.flags = [...(item.flags ?? []), 'conflicting entries for this URL'];
    seen.add(item.url);
    results.push(await candidate(item,source,ai));
    if (results.length === MAX_ITEMS) break;
  }
  return results;
}
