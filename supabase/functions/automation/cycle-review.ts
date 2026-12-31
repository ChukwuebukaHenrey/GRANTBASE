import {feedbackButton} from './feedback.ts';
import {button, styled} from './format.ts';
import type {Rpc, Settings, Telegram} from './telegram.ts';

export type LiveNotice = {title:string; official_url:string; slug:string; cycle_id:string};
export type ReviewCard = LiveNotice & {
  id:string; organisation:string; org_domain:string; verify_org:boolean;
  prompt:string|null; summary:string; deadline:string; held:boolean;
  open_when_checked:boolean; proof:string|null; proof_url:string|null;
  apply_url:string|null; guide_url?:string|null; extra_url?:string|null;
  fee_required:boolean|null; fee_note:string|null;
};
const line=(s:string)=>s.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim();

// These links are for a human. Never fetch, resolve redirects or enable previews.
function link(text:string,raw:string) {
  const u=new URL(raw);
  if (!/^https:\/\/[a-z0-9.-]+(?:[/?#]|$)/i.test(raw) || /[\s\\]/.test(raw) ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) ||
      /\.(?:internal|localhost|local|onion|invalid|test|home|lan|arpa)$/i.test(u.hostname) ||
      [...u.searchParams.keys()].some(k=>/token|password|secret|session|signature|email|api.?key/i.test(k)))
    throw Error('Invalid review link');
  return {text,url:raw};
}
function listingUrl(cfg:Settings,slug:string,id:string) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || !/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid listing');
  return cfg.origin+'/p/'+slug+'/'+id;
}
export function liveNotice(c:LiveNotice,cfg:Settings) {
  const title=line(c.title);
  return {chat_id:cfg.admin, ...styled(['GrantBase · Already approved',title,'',
    'Already approved in the staging database. The page may still be rebuilding. No second approval is needed.'].join('\n'),[title]),
    link_preview_options:{is_disabled:true},reply_markup:{inline_keyboard:[[
      link('Official page',c.official_url),link('View listing',listingUrl(cfg,c.slug,c.cycle_id))],[feedbackButton(c.cycle_id)]]}};
}

export function reviewMessage(c:ReviewCard,key:string,cfg:Settings,approved=false) {
  if (approved && (c.held || (c.open_when_checked && (!c.proof?.trim() || !c.proof_url))))
    throw Error('Unverified review');
  const title=line(c.title), official=link('Official page',c.official_url);
  const links=[official];
  for (const [label,url] of [['Course guide',c.guide_url],['Evidence page',c.proof_url],
    ['Additional source',c.extra_url],['Application page',c.apply_url]] as const)
    if (url && !links.some(l=>l.url===url)) links.push(link(label,url));

  const lines=[approved?'GrantBase · Final check':'GrantBase · Review',title,
    line(c.organisation)+' · '+new URL(official.url).hostname,'',line(c.summary),'',
    'Deadline · '+line(c.deadline),
    'Fee · '+(c.fee_note?.trim()?line(c.fee_note):c.fee_required?'Required, amount unconfirmed':'Unknown'),
    'Check · '+line(c.prompt || 'Confirm eligibility, costs, dates and how to apply.'),''];
  if (approved) {
    lines.push('Before publishing');
    if (c.proof) lines.push('Confirm this wording is still on the '+(c.proof_url===c.official_url?'official':'evidence')+' page.', '“'+line(c.proof)+'”','');
    if (c.verify_org) lines.push('This also verifies '+line(c.org_domain)+' for '+line(c.organisation)+'.');
    if (c.extra_url) lines.push('Confirm the additional source is genuine and may be linked.');
    lines.push('Tap Verified only if applications are open to Nigerians, the details match and we may use the facts and link to the source.',
      'Verified publishes to staging. Confirm within 24 hours or leave it pending if unsure.');
  } else if (c.held) {
    lines.push('Held · Approval cannot lift this hold. Resolve the disputed details in the editor first.');
  } else {
    lines.push('1. Open the official page. Check that Nigerians can apply now and we may link to it.',
      '2. Approve for a final check or Reject to keep it hidden. This card expires in 7 days.');
  }
  const text=lines.join('\n');
  if (text.length>4096) throw Error('Review card exceeds Telegram limit');
  const actions=[approved?button('V','Verified · Publish',c.id,key):button('A','Approve',c.id,key),
    button('R','Reject',c.id,key)];
  return {chat_id:cfg.admin,...styled(text,[title,'Before publishing']),link_preview_options:{is_disabled:true},
    reply_markup:{inline_keyboard:[links.slice(0,2),...(links.length>2?[links.slice(2)]:[]),actions,[feedbackButton(c.cycle_id)]]}};
}

type Decision = {
  status:'approved'|'rejected'|'published'|'stale'|'blocked'|'forbidden';
  card?:ReviewCard; reason?:string;
} & Partial<LiveNotice>;

export async function cycleDecision(action:'A'|'V'|'R',args:{p_id:string;p_nonce_hash:string;p_chat_hash:string},
  key:string,cfg:Settings,rpc:Rpc,send:Telegram,messageId:number,callbackId:string) {
  const result=await rpc('decide_cycle_review',{...args,p_action:({A:'approve',V:'verify',R:'reject'})[action]}) as Decision;
  const ack=(text:string,alert=false)=>send('answerCallbackQuery',{callback_query_id:callbackId,text,show_alert:alert});
  const edit=(body:Record<string,unknown>)=>send('editMessageText',{chat_id:cfg.admin,message_id:messageId,...body});
  if (result.status==='blocked' || result.status==='forbidden' || result.status==='stale') {
    const reason=result.status==='forbidden'?'This review is unavailable.':
      result.reason || 'Expired or changed. Request a fresh card.';
    await ack(line(reason).replace(/^GB[0-9]{3} /,'').slice(0,190),true);
    return;
  }
  let message:string;
  if (result.status==='approved' && action==='A' && result.card?.id===args.p_id) {
    await edit(reviewMessage(result.card,key,cfg,true));
    message='Review saved. Check the details before publishing.';
  } else if ((result.status==='published' && action==='V') || (result.status==='rejected' && action==='R')) {
    const published=result.status==='published';
    message=published?'Published to staging. Site rebuild queued.':'Rejected. This listing stays hidden.';
    const links=[];
    if (result.official_url) links.push(link('Official page',result.official_url));
    if (published && result.slug && result.cycle_id)
      links.push(link('Listing after rebuild',listingUrl(cfg,result.slug,result.cycle_id)));
    await edit({...styled(line(result.title || 'GrantBase')+'\n\n'+message),link_preview_options:{is_disabled:true},
      reply_markup:{inline_keyboard:[...(links.length?[links]:[]),...(result.cycle_id?[[feedbackButton(result.cycle_id)]]:[])]}});
  } else throw Error('Unconfirmed review decision');
  // Telegram expires callback IDs. The edited message is the durable receipt.
  await Promise.allSettled([ack(message)]);
}
