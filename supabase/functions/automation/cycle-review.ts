import {feedbackButton} from './feedback.ts';
import {button, styled} from './format.ts';
import type {Rpc, Settings, Telegram} from './telegram.ts';

export type LiveNotice = {title:string; official_url:string; slug:string; cycle_id:string};
type GuideItem = {text:string;source:string;url:string};
export type ReviewCard = LiveNotice & {
  id:string; organisation:string; org_domain:string; verify_org:boolean;
  prompt:string|null; summary:string; deadline:string; held:boolean; feedback_open?:boolean; unsafe_evidence?:boolean;
  open_when_checked:boolean; proof:string|null; proof_url:string|null;
  apply_url:string|null; guide_url?:string|null; extra_url?:string|null;
  fee_required:boolean|null; fee_note:string|null;
  guide_sources?:Record<string,string>;
  application_guide?:{summary:string;route:string;watchOut:string;steps:GuideItem[];preparation?:GuideItem[];documents?:GuideItem[];beforeFunding?:GuideItem[]}|null;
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
  const citations:{type:'text_link';offset:number;length:number;url:string}[]=[];
  function instruction(prefix:string,item:GuideItem) {
    const label=line(item.source);
    lines.push(prefix+line(item.text)+' · '+label);
    const destination=label.startsWith('Reference #')?c.guide_sources?.[label]:c.official_url;
    if (!destination) throw Error('Missing guide source');
    citations.push({type:'text_link',offset:lines.join('\n').length-label.length,length:label.length,
      url:link(label,destination).url});
  }
  const needsProof=c.open_when_checked || / WAT/.test(c.deadline);
  const prepared=!c.held && !c.unsafe_evidence && (!needsProof || !!(c.proof?.trim() && c.proof_url));
  const guide=prepared && c.application_guide;
  if (guide) {
    if (!Array.isArray(guide.steps) || guide.steps.length<2 || guide.steps.length>8 ||
      ![guide.summary,guide.route,guide.watchOut].every(s=>s?.trim()) ||
      !guide.steps.every(s=>s.url===c.official_url && s.text?.trim() && s.source?.trim()))
      throw Error('Incomplete application guide');
    const groups = [
      ['Preparation', guide.preparation], ['Documents', guide.documents],
      ['Before funding', guide.beforeFunding],
    ] as const;
    for (const [, items] of groups) {
      if (items !== undefined && (!Array.isArray(items) || items.length < 1 || items.length > 4 ||
        !items.every(item => item && item.url === c.official_url && typeof item.text === 'string' && item.text.trim() &&
          typeof item.source === 'string' && item.source.trim()) ||
        new Set(items.map(item => item.text.trim().toLowerCase())).size !== items.length)) throw Error('Incomplete application guide');
    }
    lines.push('How to apply',line(guide.summary),'Route · '+line(guide.route));
    guide.steps.forEach((step,i)=>instruction((i+1)+'. ',step));
    lines.push('Conditions · '+line(guide.watchOut),'');
    for (const [label, items] of groups) if (items) {
      lines.push(label);
      for (const item of items) instruction('• ',item);
      lines.push('');
    }
    lines.push('Compare each step with the official page. Use Give feedback if anything is wrong.','');
    lines.push('Before publishing');
    if (c.proof) lines.push('Confirm this wording is still on the '+(c.proof_url===c.official_url?'official':'evidence')+' page.', '“'+line(c.proof)+'”','');
    if (c.verify_org) lines.push('This also verifies '+line(c.org_domain)+' for '+line(c.organisation)+'.');
    if (c.extra_url) lines.push('Confirm the additional source is genuine and may be linked.');
    lines.push('Confirm that applications are open to Nigerians, the details match and we may link to the source.');
    lines.push(approved?'Verified publishes to staging.':'Publish now confirms this review and publishes to staging in one tap.');
    if (c.feedback_open) lines.push('Paused for feedback. Resolve the note under Open feedback, then return to publish.');
  } else if (!prepared) {
    lines.push('Held · Check the official evidence and resolve any safety hold before publishing.');
  } else if (approved) {
    lines.push('Waiting for application instructions. This listing stays hidden.',
      'Tap Give feedback to flag missing details. Tap Refresh preview to check for the steps.');
  } else {
    lines.push('1. Open the official page. Check that Nigerians can apply now and we may link to it.',
      '2. Approve for a final check or Reject to keep it hidden. This card expires in 7 days.');
  }
  const text=lines.join('\n');
  if (text.length>4096) throw Error('Review card exceeds Telegram limit');
  const actions=[button('R','Reject',c.id,key)];
  if (prepared) actions.unshift(guide
    ? approved ? button('G','Verified · Publish',c.id,key) : button('P','Publish now',c.id,key)
    : button('A',approved?'Refresh preview':'Approve',c.id,key));
  const formatted=styled(text,[title,'Preparation','Documents','Before funding','Before publishing']);
  formatted.entities.push(...citations);
  formatted.entities.sort((a,b)=>a.offset-b.offset);
  return {chat_id:cfg.admin,...formatted,link_preview_options:{is_disabled:true},
    reply_markup:{inline_keyboard:[links.slice(0,2),...(links.length>2?[links.slice(2)]:[]),actions,[feedbackButton(c.cycle_id)],
      ...(c.feedback_open?[[{text:'Open feedback',callback_data:'fb.notes.0'}]]:[])]}};
}

type Decision = {
  status:'approved'|'rejected'|'published'|'stale'|'blocked'|'forbidden';
  card?:ReviewCard; reason?:string;
} & Partial<LiveNotice>;

export async function cycleDecision(action:'A'|'V'|'G'|'P'|'R',args:{p_id:string;p_nonce_hash:string;p_chat_hash:string},
  key:string,cfg:Settings,rpc:Rpc,send:Telegram,messageId:number,callbackId:string) {
  const ack=(text:string,alert=false)=>send('answerCallbackQuery',{callback_query_id:callbackId,text,show_alert:alert});
  const edit=(body:Record<string,unknown>)=>send('editMessageText',{chat_id:cfg.admin,message_id:messageId,...body});
  // A card already in the chat may predate the guide. Show it first and
  // reserve publication for the new button on that exact review.
  if (action==='V') {
    const card=await rpc('review_application_steps',args) as ReviewCard|null;
    if (card!==null) {
      if (card.id!==args.p_id || !card.application_guide) throw Error('Mismatched guide preview');
      await edit(reviewMessage(card,key,cfg,true));
      await Promise.allSettled([ack('Check the new application steps before publishing.')]);
      return;
    }
  }
  const result=await rpc('decide_cycle_review',{...args,
    p_action:({A:'approve',V:'verify',G:'verify_steps',P:'publish_now',R:'reject'})[action]}) as Decision;
  if (result.status==='blocked' || result.status==='forbidden' || result.status==='stale') {
    const reason=result.status==='forbidden'?'This review is unavailable. Send /reviews to open the latest card.':
      result.reason || 'Expired or changed. Request a fresh card.';
    await ack(line(reason).replace(/^GB[0-9]{3} /,'').slice(0,190),true);
    return;
  }
  let message:string;
  if (result.status==='approved' && action==='A' && result.card?.id===args.p_id) {
    await edit(reviewMessage(result.card,key,cfg,true));
    message=result.card.application_guide?'Review saved. Check the details before publishing.':
      'Still hidden. Waiting for application instructions.';
  } else if ((result.status==='published' && (action==='V' || action==='G' || action==='P')) || (result.status==='rejected' && action==='R')) {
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

type ReviewEntry = Pick<ReviewCard,'id'|'title'|'held'> & {
  status:'pending'|'approved'; feedback:boolean; prepared:boolean;
};

export async function reviewMenu(rpc:Rpc,chatHash:string,offset:number) {
  const page=await rpc('telegram_review_list',{p_chat_hash:chatHash,p_offset:offset}) as
    {status:'ok';total:number;items:ReviewEntry[]}|{status:'forbidden'};
  if (page.status==='forbidden') return null;
  if (page.status!=='ok' || !Array.isArray(page.items) || page.items.length>8 || !Number.isSafeInteger(page.total))
    throw Error('Invalid review list');
  const lines=['GrantBase · Reviews','',page.items.length
    ? 'Open a listing to see its latest card. This replaces its previous buttons. Nothing publishes until you choose Publish now.'
    : offset?'No more reviews on this page.':'No current reviews.'];
  const rows=page.items.map((entry,i)=>{
    const title=line(entry.title);
    const status=entry.held?'On hold':entry.feedback?'Open feedback':!entry.prepared?'Steps missing':
      entry.status==='approved'?'Approved · awaiting publication':'Review';
    const number=offset+i+1;
    lines.push('',number+'. '+title.slice(0,200),status);
    return [{text:'Open '+number+' · '+Array.from(title).slice(0,35).join(''),callback_data:'reviews.open.'+entry.id}];
  });
  const nav=[];
  if (offset>0) nav.push({text:'‹ Back',callback_data:'reviews.page.'+Math.max(0,offset-8)});
  if (offset+8<page.total) nav.push({text:'Next ›',callback_data:'reviews.page.'+(offset+8)});
  if (nav.length) rows.push(nav);
  rows.push([{text:'Open feedback',callback_data:'fb.notes.0'}]);
  return {...styled(lines.join('\n')),link_preview_options:{is_disabled:true},reply_markup:{inline_keyboard:rows}};
}
