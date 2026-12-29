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
function publisher(target:string) {
  const u=new URL(target);
  if(u.hostname!=='nlngscholarships.smapply.io') return;
  const query=/^\/prog\/ugss\/?$/i.test(u.pathname)
    ? 'Nigeria LNG Undergraduate Scholarship Scheme UGSS applications deadline'
    : 'Nigeria LNG scholarship applications eligibility deadline';
  return {query,hosts:['www.nigerialng.com','nigerialng.com']};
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

export function alternativeMessage(id:string,key:string,offer:AlternativeOffer) {
  const ref=id.slice(0,8);
  const choices=offer.urls.slice(0,3);
  const text=['Alternative source · '+ref, new URL(offer.target).hostname,offer.reason,
    choices.length?'Possible notices only. Check the publisher, programme and cycle. Choosing one starts a separate rights check.':
      'No matching notice available. Web search may be off or out of free credits. The listing stays on hold.',
    ...choices.map((url,index)=>(index+1)+'. '+url),
    'Send an official notice with /notice '+ref+' URL',
    'Or search by public name and domain only. These may go to a search provider.',findFormat(ref),
    'For a private preview, write short public facts in your own words. Use ? for unknowns. No personal data.',
    notesFormat(ref)].join('\n');
  const buttons=choices.map((_,i)=>[button('uvw'[i],'Review notice '+(i+1),id,key)]);
  return {text,...quiet,...(buttons.length?{reply_markup:{inline_keyboard:buttons}}:{})};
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
  return ['Unverified notes · '+ref,...facts.map((v,i)=>fields[i]+' · '+v),...issues,
    'Preview only. GrantBase will use evidence from the organiser’s notice for an approval card.',
    '/notice '+ref+' URL'].join('\n');
}

export async function alternativeCommand(message:OwnerMessage,cfg:Settings,rpc:Rpc,send:Telegram) {
  const text=message.text.trim();
  if(!/^\/(?:notice|facts|find)\b/.test(text)) return false;
  const match=/^\/(notice|find|facts) ([a-f0-9]{8}) (.+)$/u.exec(text);
  const [,command,ref,body]=match??[];
  const args={p_chat_hash:sha(cfg.admin),p_ref:ref};
  const inactive='Check the reference and use a current held request. Paste the original link again if it expired.';
  let reply='Use the eight-character reference and format on your source card.';
  if(command==='notice') {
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
  await send('sendMessage',{chat_id:cfg.admin,text:reply,...quiet});
  return true;
}
