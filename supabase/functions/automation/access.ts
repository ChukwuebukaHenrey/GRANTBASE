import { isIPv4 } from 'node:net';
import { request } from 'node:https';
import { Buffer } from 'node:buffer';
import { htmlParts, official, readSource, restrictedPortal, SourceFormatError } from './extract.ts';
import { sha } from './telegram.ts';
import { InspectionError } from './verified.ts';

// Remove marketing tags only. A functional query must never turn into a different listing.
export function withoutTags(raw:string) {
  if(!raw.includes('?') || raw.includes('#') || !URL.canParse(raw)) return raw;
  const keys=[...new URL(raw).searchParams.keys()];
  return keys.length && keys.every(k=>/^utm_(source|medium|campaign|term|content|id)$/i.test(k))?raw.split('?')[0]:raw;
}

export function publicLink(input:string) {
  if (input.length>1000 || !/^https:\/\/[a-z0-9.-]+(?:\/[A-Za-z0-9_.~-]+)*\/?$/.test(input) ||
      /\/\.{1,2}(?:\/|$)/.test(input) || !URL.canParse(input)) return false;
  const u=new URL(input);
  // Publishers often put the entire headline in a slug. Permit bounded
  // lowercase word sequences, while refusing long opaque identifiers.
  for (const part of u.pathname.split('/')) {
    if (/^(?:access[-_]?token|session|password|reset[-_]?password|secret|private|oauth|magic[-_]?link)$/i.test(part)) return false;
    if (part.length>=48 && (part.length>180 || !/^[a-z]{2,20}(?:-(?:[a-z]{1,20}|[0-9]{1,6})){3,30}$/.test(part))) return false;
  }
  if (/(?:^|\.)(?:campusfrance\.org|worldphoto\.org|localhost|local|intranet|corp|invalid|example|home|test|internal|arpa|onion|lan)$/.test(u.hostname) ||
      /(?:^|\.)xn--/.test(u.hostname) || !u.pathname.slice(1)) return false;
  return official(input,{id:'',organisation:'',url:input,domain:u.hostname})===input;
}

function routable(ip:string) {
  if (!isIPv4(ip)) return false;
  const [a,b,c]=ip.split('.').map(Number);
  return !(a===0 || a===10 || a===127 || a>=224 || a===100 && b>=64 && b<=127 ||
    a===169 && b===254 || a===172 && b>=16 && b<=31 ||
    a===192 && (b===168 || b===0 || b===88 && c===99) ||
    a===198 && (b===18 || b===19 || b===51 && c===100) || a===203 && b===0 && c===113);
}

// Only a public DNS name goes to the resolver. Pin the numeric destination while
// retaining the original TLS identity. Do not follow redirects or forward cookies.
export async function pinnedAddress(host:string,resolve:typeof fetch) {
  const r=await resolve('https://cloudflare-dns.com/dns-query?type=A&name='+encodeURIComponent(host),{
    headers:{accept:'application/dns-json'},redirect:'error',credentials:'omit',signal:AbortSignal.timeout(3500)});
  if (!r.ok) throw new InspectionError('Cannot confirm a public address.',true);
  const data=await r.json() as {Status:number; Answer?:{type:number;data:string}[]};
  const addresses=data.Answer?.filter(a=>a.type===1).map(a=>a.data);
  if(data.Status!==0 || !addresses?.length || !addresses.every(routable))
    throw new InspectionError('No verified public IPv4 address for this host.');
  return addresses[0];
}

export const publicRead:typeof fetch=async input=>{
  const raw=typeof input==='string'?input:input instanceof URL?input.href:input.url;
  if (!publicLink(raw) || restrictedPortal(raw)) throw new InspectionError('Only safe public HTTPS pages can be checked.');
  const url=new URL(raw);
  const address=await pinnedAddress(url.hostname,fetch);
  return new Promise<Response>((resolve,reject)=>{
    const req=request({hostname:address,port:443,servername:url.hostname,method:'GET',path:url.pathname,
      rejectUnauthorized:true,agent:false,signal:AbortSignal.timeout(6000),
      headers:{Host:url.hostname,Accept:'text/plain,text/html,application/xhtml+xml','Accept-Encoding':'identity',
        'User-Agent':'GrantBaseScholarships/1.0 (+https://grantbase-staging.pages.dev/about/verification)'}},res=>{
      if (res.statusCode!==200 || res.headers['content-encoding'] && res.headers['content-encoding']!=='identity') {
        res.destroy();
        resolve(new Response(null,{status:res.statusCode && res.statusCode>=300?res.statusCode:415}));
        return;
      }
      let bytes=0;
      const chunks:Buffer[]=[];
      res.on('error',reject);
      res.on('data',(chunk:Buffer)=>{
        bytes+=chunk.length;
        if (bytes>262144) {res.destroy(new SourceFormatError('Source exceeds byte limit'));return;}
        chunks.push(chunk);
      });
      res.on('end',()=>resolve(new Response(new Uint8Array(Buffer.concat(chunks)),{
        headers:{'Content-Type':res.headers['content-type']??'','X-Robots-Tag':String(res.headers['x-robots-tag']??'')}})));
    });
    req.on('error',reject);
    req.end();
  });
};

export function policyUrl(target:string,terms:string) {
  if (!publicLink(target)||restrictedPortal(target)||!publicLink(terms)||target===terms) return false;
  const u=new URL(terms);
  return u.host===new URL(target).host && /\/(?:terms(?:-of-(?:use|service)|-(?:and-)?conditions)?|legal(?:-notice)?|copyright|licen[cs]e|open-data|imprint|usage-policy|robots-policy)(?:\.html?)?\/?$/i.test(u.pathname);
}

function checkRobots(text:string,paths:string[]) {
  let group=false,seenRule=false,seenAgent=false;
  for (const raw of text.split(/\r?\n/)) {
    const line=raw.split('#')[0].trim();
    if (!line) continue;
    const rule=/^([\w-]+)\s*:\s*(.*)$/.exec(line);
    if(!rule) throw new InspectionError('Unclear publisher crawling rules.');
    const [,name,value]=rule;
    if(name.toLowerCase()==='user-agent') {
      if (seenRule) group=false;
      seenAgent=true;seenRule=false;
      group ||= value==='*' || 'grantbasescholarships'.startsWith(value.toLowerCase());
    } else {
      seenRule=true;
      if(!group) continue;
      if(name.toLowerCase()==='crawl-delay' && Number(value)>0)
        throw new InspectionError('Publisher requires a different request interval.');
      if(name.toLowerCase()!=='disallow' || !value) continue;
      // Apply the stricter rule even where an Allow exception also exists.
      const prefix=value.split('*')[0].replace(/\$$/,'');
      if(value.includes('%')||paths.some(p=>p.startsWith(prefix)))
        throw new InspectionError('The publisher blocks automated access to this path.');
    }
  }
  if(!seenAgent) throw new InspectionError('Could not establish the publisher’s crawling rules.');
}

export function checkTerms(text:string,agreement?:string) {
  const t=text.toLowerCase().replace(/\s+/g,' ').trim();
  if (!t || /\b(?:no|not|never|without|cannot|can['’]t|mustn['’]t|unauthori[sz]ed|disallow\w*|ban(?:ned|s)?|prohibit\w*|forbid\w*|except\w*|restrict\w*|unless|only|prior|consent|permission required|all rights reserved|non[- ]?commercial|share[- ]?alike|no derivatives)\b|\bby-(?:nc|nd|sa)\b/.test(t))
    throw new InspectionError('The terms contain restrictions or exceptions. Check the publisher’s permission manually.');
  // Positive grants for both collecting facts and publishing original summaries.
  // A crawler preference or an open licence alone is insufficient.
  const read=/\b(?:automated (?:access|collection|reading)|web (?:crawling|scraping)|crawling|scraping)(?: of (?:public )?(?:pages|listings|notices))? (?:is (?:permitted|allowed)|may be used)(?=[.!](?:\s|$)|$)/;
  const reuse=/\b(?:commercial (?:use|reuse|re-use)(?: of (?:facts|data|summaries|listings))? is (?:allowed|permitted)|(?:cc by|creative commons attribution) 4\.0|open government licence v?3\.0)(?=[.!](?:\s|$)|$)/;
  const written=agreement && /^[A-Z0-9-]{4,32}$/.test(agreement) && /\b(?:terms|licen[cs]\w*|copyright|reuse|permission|conditions)\b/.test(t);
  if(!written && (!read.test(t)||!reuse.test(t))) throw new InspectionError('Need explicit automated access and commercial reuse rights. No listing content was read.');
}

// HTTP refusals, redirects and unsupported media need a different source.
// Only transient transport failures should spend the scheduler's retries.
function publisherRead(read:typeof fetch,robots?:string):typeof fetch {
  return async (url,init)=>{
    const response=await read(url,init);
    if(response.status===404 && url===robots) {
      await response.body?.cancel();
      return new Response('User-agent: *\nDisallow:',{headers:{'content-type':'text/plain'}});
    }
    if(response.status!==200) {
      await response.body?.cancel();
      const retry=response.status===408 || response.status===429 || response.status>=500;
      throw new InspectionError(retry?'The publisher is temporarily unavailable.':
        'The publisher returned HTTP '+response.status+'. Check redirects, permissions or the notice URL.',retry);
    }
    return response;
  };
}

export async function checkPolicy(target:string,terms:string,read:typeof fetch,agreement?:string) {
  if(!policyUrl(target,terms)) throw new InspectionError('Use a public terms or copyright page on the same host.');
  const site=new URL(target);
  const source={domain:site.hostname,id:'',organisation:'GrantBase policy review'};
  const robots=site.origin+'/robots.txt';
  try {
    const rules=await readSource({...source,url:robots},publisherRead(read,robots));
    if(rules.type!=='text/plain') throw new InspectionError('Unclear robots.txt response.');
    checkRobots(rules.body,[site.pathname,new URL(terms).pathname]);
    const policy=await readSource({...source,url:terms},publisherRead(read));
    if(!['text/html','application/xhtml+xml','text/plain'].includes(policy.type)) throw new InspectionError('Check the publisher’s public policy page.');
    const body=policy.type==='text/plain'?policy.body:htmlParts(policy.body,'policy').body;
    checkTerms(body,agreement);
    return sha(terms+'\n'+rules.body+'\n'+body);
  } catch(e) {
    if (e instanceof InspectionError) throw e;
    if(e instanceof SourceFormatError)
      throw new InspectionError('The policy must be public text or HTML.');
    throw new InspectionError('Unable to confirm robots.txt and terms. Check the policy URL.',true);
  }
}

export async function checkedPage(target:string,read:typeof fetch) {
  if(!publicLink(target) || restrictedPortal(target)) throw new InspectionError('The destination is not a safe public URL.');
  const source={url:target,domain:new URL(target).hostname,id:'',organisation:'GrantBase review'};
  try {
    const page=await readSource(source,async (input,init)=>{
      const response=await publisherRead(read)(input,init);
      if(/\b(?:noindex|nosnippet|none|noarchive)\b/i.test(response.headers.get('X-Robots-Tag')??'')) {
        await response.body?.cancel();
        throw new InspectionError('The publisher restricts indexing or archiving.');
      }
      return response;
    });
    if(!['text/html','application/xhtml+xml'].includes(page.type) || /<base\b|<meta\b[^>]*\b(?:noindex|noarchive|nosnippet|none)\b/i.test(page.body))
      throw new InspectionError('A public HTML notice without indexing restrictions is needed.');
    // Copyright exceptions can appear in the notice footer even when the site
    // policy is permissive. Keep that footer out of the listing evidence.
    const visible=htmlParts(page.body,'policy').body.replace(/\s+/g,' ');
    if (/\ball rights reserved\b|\b(?:no|prohibited|forbidden|forbid|disallow)\s+(?:automated (?:access|collection)|scraping|commercial reuse|reproduction|deep linking)\b|\b(?:automated (?:access|collection)|scraping|commercial reuse|reproduction|deep linking)\s+is\s+(?:prohibited|forbidden|not (?:allowed|permitted))\b/i.test(visible))
      throw new InspectionError('The notice contains a publisher restriction. Check its copyright terms.');
    return page.body;
  } catch(e) {
    if(e instanceof InspectionError) throw e;
    if(e instanceof SourceFormatError)
      throw new InspectionError('A public HTML notice is required. Check redirects, size and media type.');
    throw new InspectionError('The approved page could not be read. Check redirects, size and access.',true);
  }
}
