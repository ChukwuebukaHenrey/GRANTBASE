import {nlngEnquiry} from './contacts.ts';
import {styled} from './format.ts';
import {withoutTags} from './access.ts';
import {noticeLink} from './discovery.ts';
import {restrictedPortal,type Source} from './extract.ts';
import {button,sha,type OwnerMessage,type Rpc,type Settings,type Telegram} from './telegram.ts';
import {InspectionError,studentDeadline} from './verified.ts';

type Lease = {p_id:string;p_chat_hash:string;p_lease:string};
export type Lookup = (query:string,hosts:string[],lease:Lease)=>Promise<string[]>;
export type Search = {host:string;query:string};
export type AlternativeOffer = {kind:'alternatives';target:string;urls:string[];reason:string};
const quiet={link_preview_options:{is_disabled:true}};
const fields=['Title','Eligibility','Funding','Fee','Deadline','How to apply'];
const notesFormat=(ref:string)=>'/facts '+ref+' '+fields.join(' | ');
const findFormat=(ref:string)=>'/find '+ref+' publisher.org public programme name';

function validTopic({host,query}:Search) {
  return /^[a-z0-9.-]{4,120}$/.test(host) && noticeLink('https://'+host+'/notices') &&
    /^[a-zA-Z][a-zA-Z0-9 -]{3,89}$/.test(query) && !/\d{5}|[a-zA-Z0-9]{26}|(?:token|password|secret|bearer|api[- ]?key)/i.test(query);
}

// Only a reviewed programme mapping or an explicit /find may generate an
// external search. An arbitrary application URL is never a search query.
function undergraduate(url:URL) {
  return url.hostname==='nlngscholarships.smapply.io' && /^\/prog\/ugss\/?$/i.test(url.pathname);
}

function publisher(target:string) {
  const u=new URL(target);
  if(u.hostname!=='nlngscholarships.smapply.io') return;
  const query=undergraduate(u)
    ? 'Nigeria LNG Undergraduate Scholarship Scheme UGSS applications deadline'
    : 'Nigeria LNG scholarship applications eligibility deadline';
  return {query,hosts:['www.nlng.com','nlng.com']};
}

export async function holdAlternatives(lease:Lease,target:string,original:string,rpc:Rpc,
  lookup:Lookup|undefined,reason:string,search?:Search) {
  if(search && !validTopic(search)) throw new InspectionError('Use a public programme name and the organiser’s domain.');
  const plan=search ? {query:search.query,hosts:[search.host]} : publisher(target);
  const sources=await rpc('telegram_intake_sources',{}) as Source[];
  if(!Array.isArray(sources)) throw Error('Cannot check source registry');
  // Unknown tenants can match their publisher locally. Never infer an
  // official host from the tenant name, or send that name to a search API.
  const tenant=restrictedPortal(target) ? new URL(target).hostname.split('.')[0].replace(/scholarships?$/,'') : '';
  const usable=(url:string)=>url!==target && url!==original && noticeLink(url,plan?.hosts);
  const terms=plan?.query.toLowerCase().split(/[^a-z0-9]+/).filter(word=>word.length>=4)??[];
  const matches=sources.filter(s=>{
    if(s.lead || !usable(s.url)) return false;
    if(plan) {
      const slug=new URL(s.url).pathname.toLowerCase().split(/[^a-z0-9]+/);
      return terms.some(term=>slug.includes(term));
    }
    return tenant.length>=4 && tenant!=='smapply' && tenant!=='surveymonkey' &&
      s.organisation.toLowerCase().replace(/[^a-z0-9]/g,'')===tenant;
  }).map(s=>s.url);
  const found=plan && lookup ? await lookup(plan.query,plan.hosts,lease) : [];
  const choices=new Set([...found.filter(usable),...matches]);
  const held=await rpc('hold_owner_alternatives',{...lease,p_urls:[...choices].slice(0,3),p_reason:reason.slice(0,200)});
  if(held!==true) throw Error('Missing alternative notice receipt');
  return null;
}

export function alternativeMessage(id:string,key:string,offer:AlternativeOffer,searchEnabled=false) {
  const ref=id.slice(0,8);
  const choices=offer.urls.slice(0,3);
  const url=new URL(offer.target);
  const nlng=undergraduate(url);
  const contact=nlng?nlngEnquiry():undefined;
  const title=nlng?'NLNG undergraduate scholarship':'Official announcement needed';
  const reason=restrictedPortal(offer.target)?
    'SurveyMonkey hosts the application form. I can’t use the form to verify this opportunity.':offer.reason;
  const next=choices.length?
    '1. Check the organiser, programme and year.\n2. Tap the matching notice below to check permissions.':
    (nlng?'1. Tap Open email draft, then Open email app to ask for the current announcement.':'1. Find the current announcement on the organiser’s website.')+
    '\n2. Copy the command below. Add a space and the announcement link, then send it here.';
  const text=[title,reason,...(contact?[contact.line]:[]),next,
    ...choices.map((link,index)=>(index+1)+'. '+link),
    ...(choices.length?['If none match, add the official link after this command.']:[]),
    '/notice '+ref,
    ...(!choices.length && searchEnabled?['Optional search · Send a public domain and topic only. A search provider receives them.',findFormat(ref)]:[]),
    nlng?'If this request expires, paste the official link on its own.':'This stays on hold until I can check the official page.',
  ].join('\n\n');
  const buttons=[...choices.map((_,i)=>[button('uvw'[i],'Review notice '+(i+1),id,key)]),...(contact?.buttons??[])];
  return {...styled(text,[],undefined,...(contact?[contact.link]:[])),...quiet,...(buttons.length?{reply_markup:{inline_keyboard:buttons}}:{})};
}

function notes(ref:string,values:string[]) {
  const facts=values.map(v=>/^(?:\?|unknown|n\/a|not stated)$/i.test(v)?'Unconfirmed':v);
  const issues:string[]=[];
  if(facts[4]!=='Unconfirmed') {
    try {facts[4]=studentDeadline(facts[4],Date.now()).wat;}
    catch(error) {
      if(!(error instanceof InspectionError)) throw error;
      issues.push(error.message);
    }
  }
  if(!/Nigeria|worldwide|all nationalities/i.test(facts[1])) issues.push('Check Nigerian eligibility.');
  if(facts.includes('Unconfirmed')) issues.push('Confirm the missing details with the organiser.');
  return ['Unverified notes · '+ref,'',...facts.map((v,i)=>fields[i]+' · '+v),...issues,
    '', 'These are private notes. To verify them, add the official announcement link after this command and send it here.',
    '/notice '+ref].join('\n');
}

export async function alternativeCommand(message:OwnerMessage,cfg:Settings,rpc:Rpc,send:Telegram) {
  const text=message.text.trim();
  if(!/^\/(?:notice|facts|find)\b/.test(text)) return false;
  const match=/^\/(notice|find|facts) ([a-f0-9]{8}) (.+)$/u.exec(text);
  const [,command,ref,body]=match??[];
  const args={p_chat_hash:sha(cfg.admin),p_ref:ref};
  const inactive='Check the reference and use a current held request. Paste the original link again if it expired.';
  let reply='Missing details\n\nCopy the full command from the message, add a space and the requested details, then send it again.';
  const incomplete=/^\/(notice|find|facts) ([a-f0-9]{8})$/.exec(text);
  if(incomplete) {
    const [,verb,ticket]=incomplete;
    reply=verb==='notice'?'Add the link\n\nPaste this command, a space and the organiser’s announcement URL in one message.\n/notice '+ticket+
      '\n\nNo official link yet? To preview private notes without publishing, send\n/facts '+ticket :
      verb==='facts'?'Private notes only\n\nReplace each field below. Use ? for unknowns. Leave out personal details.\n'+notesFormat(ticket):
      'Find an announcement\n\nReplace the example domain and topic with public details only.\n'+findFormat(ticket);
  } else if(command==='notice') {
    const url=withoutTags(body);
    reply=!noticeLink(url)?'Send the organiser’s public HTTPS notice. Application portals, documents and private links cannot be read.':
      await rpc('request_owner_notice',{...args,p_update:message.updateId,p_url:url})===true
        ? 'Notice attached. I’ll check the source separately before reading it.' : inactive;
  } else if(command==='find') {
    const [host,...words]=body.split(' '),query=words.join(' ').trim();
    reply=!validTopic({host,query})?'Use only a public domain and programme name. '+findFormat(ref):
      await rpc('request_owner_search',{...args,p_update:message.updateId,p_host:host,p_query:query})===true
        ? 'I’ll check for an organiser notice. A search result alone cannot verify a listing.' : inactive;
  } else if(command==='facts') {
    const values=body.split('|').map(v=>v.trim());
    if(values.length!==fields.length || values.some(v=>!v || v.length>240 ||
        /[\p{Cc}\p{Cf}@<>]|\d{9}|(?:https?:|www\.|password|api[-_ ]?key|bearer |token=)/iu.test(v))) {
      reply='Use six short public facts only. Leave out links, contact details and private information. Use ? for unknowns.\n'+notesFormat(ref);
    } else reply=await rpc('owner_notes_available',args)===true ? notes(ref,values) : inactive;
  }
  await send('sendMessage',{chat_id:cfg.admin,...styled(reply),...quiet});
  return true;
}
