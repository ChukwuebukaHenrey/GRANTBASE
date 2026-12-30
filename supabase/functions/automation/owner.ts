import {alternativeMessage,holdAlternatives,type AlternativeOffer,type Lookup,type Search} from './alternatives.ts';
import {reviewTasks} from './review-tasks.ts';
import {checkedPage,checkPolicy,policyUrl,publicLink} from './access.ts';
import {htmlParts,restrictedPortal,type Candidate,type Correction,type Source} from './extract.ts';
import {InspectionError,inspectLink,leadTarget} from './verified.ts';
import {button,sha,type OwnerMessage,type Rpc,type Settings,type Telegram} from './telegram.ts';

type Permission = {name:string;terms:string;lead:boolean;agreement?:string};
type Context = {
  target:string; scope?:Permission & {id:string;hash:string}; request?:Permission|{search:Search}; alternative?:boolean;
  corrections:Correction[]; fingerprint?:string;
};
type Offer = {target:string} & (
  AlternativeOffer | {kind:'prompt';official:boolean;permission_queue?:boolean} | ({kind:'rights'} & Permission) |
  {kind:'partial';text:string;suggestions:Correction[]}
);
type Lease = {p_id:string;p_chat_hash:string;p_lease:string};
const textOnly={link_preview_options:{is_disabled:true}};

export async function sourceCommand(message:OwnerMessage,cfg:Settings,rpc:Rpc,send:Telegram) {
  const input=message.text.trim();
  if(!/^\/(?:source|revoke)\b/.test(input)) return false;
  const args={p_chat_hash:sha(cfg.admin)};
  const revoke=/^\/revoke ([a-f0-9-]{36})$/.exec(input);
  const source=/^\/source ([a-f0-9]{8}) (official|lead) (\S+) ([\p{L}\p{N}][\p{L}\p{N} &’'(),.-]{2,119})(?: \| ([A-Z0-9-]{4,32}))?$/u.exec(input);
  let text='Use the reference, role, same-site policy URL and publisher name shown on your source card.';
  if(revoke && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(revoke[1])) {
    const ok=await rpc('revoke_owner_scope',{...args,p_id:revoke[1]});
    text=ok===true?'Source approval revoked. Pending listings can no longer be approved under this permission.':'No active grant found.';
  } else if(source && publicLink(source[3]) && !restrictedPortal(source[3])) {
    const ok=await rpc('request_intake_terms',{...args,p_ref:source[1],p_role:source[2],p_terms:source[3],
      p_name:source[4].trim(),p_update:message.updateId,p_agreement:source[5]??null});
    text=ok===true?'Checking the publisher’s robots.txt and reuse terms. Listing access still needs your approval.':
      'No matching held link. Check the reference and policy host, or paste the link again.';
  }
  await send('sendMessage',{chat_id:cfg.admin,text,...textOnly});
  return true;
}

export function reviewMessage(id:string,key:string,offer:Offer,discovery=false) {
  const {target}=offer;
  const ref=id.slice(0,8);
  const host=new URL(target).origin;
  if(offer.kind==='alternatives') return alternativeMessage(id,key,offer);
  if(offer.kind==='prompt') {
    const text=[(discovery?'Discovered · ':'')+'Review source · '+ref, target,
      discovery && offer.permission_queue?'If rights are unclear, use /draft '+ref+' for a permission request or /declined '+ref+' to stop discovery for this host.':'','No listing read yet. Verify who controls this site and check the publisher’s terms.',
      'If policy checks are permitted, send this with the actual policy URL and organisation name:',
      '/source '+ref+' official '+host+'/terms Publisher name',
      'Only with written permission, append a non-private agreement reference, e.g. | GRANT-42. Never send the agreement or personal data.',
      !offer.official?'For a directory, replace official with lead. Its text will never supply facts.':'This must be the official organiser.',
      'If you have a better official notice, send /notice '+ref+' URL. To look one up, send /find '+ref+' publisher.org public programme name.'];
    return {text:text.filter(Boolean).join('\n'),...textOnly};
  }
  const cancel=[button('x','Decline',id,key)];
  if(offer.kind==='rights') {
    const folder=target.replace(/[^/]+\/?$/,'');
    const canExtend=folder!==host+'/' && target.startsWith(folder);
    const text=['Source approval · '+ref,offer.name+' · '+(offer.lead?'directory links only':'official organiser'),
      target, 'Policy · '+offer.terms,offer.agreement?'Policy checked. Confirm written permission '+offer.agreement+' covers automated access and commercial use.':'Robots check passed. Terms indicate automated access and commercial reuse.',
      'Confirm the publisher, rights to retain private evidence and link to the official page. No copied public prose.',
      discovery?'Valid 30 days for scheduled discovery and your requests. Confirm repeated checks are permitted. Listing approval stays separate.':
        'Valid 30 days, owner requests only. Approving a source never publishes a listing.',
      canExtend?'Folder covers '+folder+' and its subpaths. Confirm the terms apply throughout.':''];
    return {text:text.filter(Boolean).join('\n'),...textOnly,reply_markup:{inline_keyboard:[
      [button('s','Allow this page',id,key),...(canExtend?[button('f','Allow this folder',id,key)]:[])],cancel]}};
  }
  // A long set of disciplines cannot fit on a button. Keep each full option
  // and its line together in the message, in callback index order.
  const choices=offer.suggestions.map((c,i)=>(i+1)+'. '+c.field+' · '+c.value+' · L'+c.line);
  const suffix=choices.length?'\n\nProposed corrections\n'+choices.join('\n'):'';
  const text=offer.text.length+suffix.length<=4096 ? offer.text+suffix :
    offer.text.slice(0,4095-suffix.length)+'…'+suffix;
  const buttons=offer.suggestions.map((c,i)=>{
    const label='Confirm '+c.field+' · '+c.value;
    return [button(String(i),label.length<=32?label:'Confirm '+(i+1)+' · '+c.field,id,key)];
  });
  return {...textOnly,text,reply_markup:{inline_keyboard:[...buttons,cancel]}};
}

function partial(c:Candidate,html:string) {
  const value=(s:unknown)=>typeof s==='string' && s ? s.slice(0,190):'Unconfirmed';
  const suggestions=c.suggestions?.slice(0,4)??[];
  const cited=(keys:string[],v:unknown)=>{
    const lines=[...new Set(keys.map(k=>c.lines?.[k]).filter(Boolean))];
    return value(v)+(lines.length?' · L'+lines.join(', L'):'');
  };
  const funding=c.funding?.startsWith('Check ')?'Unconfirmed. Check amount, coverage and conditions':c.funding;
  const eligibility=c.profile?.nationality?c.eligibility:'Unconfirmed. Check nationality and residence';
  const header=['Partial draft · publication paused',value(c.title),c.url,
    'Organiser · '+cited(['organiser'],c.lines?.organiser ? c.organiser:null),
    'Eligibility · '+cited(['eligibility','fields'],eligibility),'Funding · '+cited(['funding'],funding),
    'Cost · '+cited(['fee'],c.fee_required===null?'Unknown':c.profile?.applicationCost),
    'Deadline · '+cited(['deadline'],c.profile?.deadlineWAT),'Route · '+cited(['route'],c.guide?.route)];
  const conditions=['level','age','degree','year','visa','relocation','institutionDeadline'];
  if (conditions.some(k=>c.lines?.[k]) && c.guide?.watchOut) {
    header.push('Conditions · '+c.guide.watchOut.slice(0,500)+' · L'+
      [...new Set(conditions.map(k=>c.lines?.[k]).filter(Boolean))].join(', L'));
  }
  const footer=['Check · '+c.flags.slice(0,5).map(f=>f.slice(0,110)).join(' '),
    suggestions.length?'Choose a supported correction. I’ll check the original lines again.':'Send a clearer official notice with the missing facts.'];
  const available=3900-suggestions.reduce((n,c)=>n+c.value.length+34,0);
  for(const [i,s] of reviewTasks(html,c).entries()) {
    const task=(i+1)+'. '+value(s.text)+' · '+s.source;
    if([...header,task,...footer].join('\n').length+4>available) break;
    header.push(task);
  }
  return {kind:'partial',text:[...header,...footer].join('\n'),fingerprint:c.fingerprint,suggestions};
}

export async function inspectOwner(args:Lease,ctx:Context,url:string,rpc:Rpc,read:typeof fetch,
  report:(text:string)=>Promise<unknown>,lookup?:Lookup) {
  async function hold(p_offer:object,p_reason:string) {
    if(await rpc('hold_owner_link',{...args,p_offer,p_reason})!==true) throw Error('Missing review receipt');
    return null;
  }
  const {target,request,scope}=ctx;
  if(!publicLink(target))throw new InspectionError('Invalid or private destination.');
  const alternative=(reason:string,search?:Search)=>holdAlternatives(args,target,url,rpc,lookup,reason,search);
  if(request && 'search' in request) return alternative('Checked for a separate organiser notice.',request.search);
  if(restrictedPortal(target))
    return alternative('SurveyMonkey hosts the application form. Automated reading is restricted. I did not open it.');
  if(ctx.alternative && (request?.lead || scope?.lead))
    throw new InspectionError('Choose an official publisher for the replacement notice.');
  const permission=request??scope;
  if(!permission) return hold({kind:'prompt',official:ctx.alternative || target!==url},'No permission yet. Check the source instructions in chat.');
  if(!policyUrl(target,permission.terms)) throw new InspectionError('Use a same-site terms, copyright or licence URL.');
  let hash:string;
  try {hash=await checkPolicy(target,permission.terms,read,permission.agreement);}
  catch(error) {
    if(error instanceof InspectionError && !error.retryable) return alternative(error.message);
    throw error;
  }
  if(request) return hold({kind:'rights',hash},'Review scope and confirm publisher rights in chat.');
  if(!scope || hash!==scope.hash)throw new InspectionError('Publisher terms or robots.txt changed. Review this source again.');
  const source=await rpc('bind_owner_page',{...args,p_scope:scope.id,p_hash:hash}) as Source|null;
  if(!source?.revision || source.url!==target || source.lead!==scope.lead)
    throw new InspectionError('Permission expired or the organiser or source conflicts with the registry. No listing was read.');
  await report('Reading '+target+'\nTo stop future reads under this grant, send\n/revoke '+scope.id);
  let html:string;
  try {html=await checkedPage(target,read);}
  catch(error) {
    if(error instanceof InspectionError && !error.retryable) return alternative(error.message);
    throw error;
  }
  if(source.lead) {
    let dest:string;
    try {dest=leadTarget(html,target);}
    catch(error) {
      if(error instanceof InspectionError) return alternative(error.message);
      throw error;
    }
    if(!publicLink(dest) || await rpc('follow_owner_lead',{...args,p_target:dest})!==true)
      throw new InspectionError('The lead did not identify a safe official destination.');
    await report('Found an organiser link. I’ll check its permission separately.\n'+dest);
    return null;
  }
  const {candidate}=await inspectLink(target,[source],async()=>new Response(html,{headers:{'content-type':'text/html'}}),
    Date.now(),{draft:true,portalLead:ctx.alternative && restrictedPortal(url)?url:undefined,corrections:ctx.corrections,fingerprint:ctx.fingerprint});
  candidate.original_url=url;
  if(candidate.flags.some(flag=>flag.includes('deadline has passed')) ||
    (candidate.deadline_at && Date.parse(candidate.deadline_at)<=Date.now()) ||
    (candidate.deadline_on && !candidate.deadline_at && candidate.deadline_on<new Date(Date.now()+3600000).toISOString().slice(0,10)))
    throw new InspectionError('The student deadline has passed. Please send the current cycle.');
  if(candidate.confidence!=='high' && /\b(?:applications? (?:are |have |is )?(?:now )?(?:closed|suspended|cancelled|withdrawn)|no longer accepting applications|(?:this |the )(?:call|competition|opportunity|round) (?:has |is )?(?:expired|closed|withdrawn))\b/i.test(htmlParts(html).body))
    throw new InspectionError('The notice reports a closed or withdrawn call. Please send the current cycle.');
  if(candidate.confidence!=='high') return hold(partial(candidate,html),'Unconfirmed facts. See your partial draft for the next step.');
  if(candidate.apply_url && (!publicLink(candidate.apply_url) || restrictedPortal(candidate.apply_url)))
    throw new InspectionError('The application page needs a safe, public link.');
  if(!candidate.fingerprint || await rpc('verify_owner_draft',{...args,p_page_hash:candidate.fingerprint})!==true)
    throw new InspectionError('The source permission changed. Please check it again.');
  return {source,candidate};
}

export async function currentProof(args:{p_id:string;p_nonce_hash:string;p_chat_hash:string},rpc:Rpc,read:typeof fetch) {
  const proof=await rpc('owner_publication_proof',args) as {
    target:string;hash:string;legacy?:boolean;sources:{url:string;terms:string;hash:string;agreement?:string}[]
  }|{stale:true}|null;
  if(!proof) return 'inactive';
  if('stale' in proof) return 'stale';
  if(!proof.legacy && !proof.sources.some(s=>s.url===proof.target)) return 'inactive';
  try {
    for(const s of proof.sources) if(await checkPolicy(s.url,s.terms,read,s.agreement)!==s.hash) return 'stale';
    const body=await checkedPage(proof.target,read);
    return sha(proof.target+'\n'+body)===proof.hash?'current':'stale';
  } catch(e) {
    if(e instanceof InspectionError) return e.retryable?'retry':'stale';
    throw e;
  }
}
