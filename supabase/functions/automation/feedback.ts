import type {OwnerMessage,Rpc,Telegram} from './telegram.ts';
import {styled} from './format.ts';
import {feedbackTopic} from './feedback-topic.ts';

type Item={cycle_id:string;title:string;official_url:string;open_count:number;current_type?:string;cycle_status?:string};
type Issue=Item & {id:string;note:string;topic:ReturnType<typeof feedbackTopic>['topic'];suggested_type:string|null};
type Page<T>={status:'ok';items:T[];total:number}|{status:'forbidden'};
type Reply={
  text?:string;
  entities?:{type:string;url?:string}[];
  reply_markup?:{inline_keyboard?:{text:string;url?:string;callback_data?:string}[][]};
};
type Target={p_cycle_id:string}|{p_review_id:string;p_nonce_hash:string}|{p_title:string;p_official_url?:string};
type Context={admin:string;origin:string;chatHash:string;rpc:Rpc;send:Telegram};

const plain=(value:string)=>value.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim();
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const button=(text:string,callback_data:string)=>({text,callback_data});
const notes=()=>button('Open feedback','fb.notes.0');
const picker=()=>button('Choose listing','fb.list.0');
const options={link_preview_options:{is_disabled:true}};
const clip=(s:string,n:number)=>Array.from(s).length>n?Array.from(s).slice(0,n-1).join('')+'…':s;
export function feedbackButton(id:string) {
  if (!uuid.test(id)) throw Error('Invalid feedback target');
  return button('Give feedback','fb.add.'+id);
}
function editorUrl(origin:string,item:Item) {
  const q=item.cycle_status;
  return origin+'/admin?cycle='+item.cycle_id+
    (q==='draft'||q==='quarantined'||q==='in_review'?'&queue='+q:'');
}
function nextStep(topic:Issue['topic'],suggested:string|null) {
  switch (topic) {
    case 'broken': return 'Broken link · Check the form and find the official application route.';
    case 'closed': return 'Possibly closed · Check the current intake and deadline.';
    case 'placement': return 'Category · Check '+(suggested?'the proposed move to '+suggested.replaceAll('_',' '):'where this belongs')+' against the official page.';
    case 'details': return 'Listing details · Recheck the disputed facts on the official page.';
    case 'other': return 'Manual review · Check the note against the official page.';
  }
}
function payload(text:string,rows:(ReturnType<typeof button>|{text:string;url:string})[][]) {
  return {...styled(text),...options,reply_markup:{inline_keyboard:rows}};
}
function pages(kind:'list'|'notes',offset:number,size:number,total:number) {
  const row=[];
  if (offset>0) row.push(button('‹ Back','fb.'+kind+'.'+Math.max(0,offset-size)));
  if (offset+size<total) row.push(button('Next ›','fb.'+kind+'.'+(offset+size)));
  return row.length?[row]:[];
}
async function loadTargets(rpc:Rpc,chatHash:string,offset:number,id?:string) {
  const r=await rpc('listing_feedback_targets',{p_chat_hash:chatHash,p_offset:offset,p_cycle_id:id??null}) as Page<Item>;
  if (r.status==='forbidden') return null;
  if (r.status!=='ok' || !Array.isArray(r.items)) throw Error('No listing response');
  return r;
}
export async function feedbackMenu(rpc:Rpc,chatHash:string,offset=0) {
  const page=await loadTargets(rpc,chatHash,offset);
  if (!page) return null;
  const text=['GrantBase · Listing feedback','',
    'Reply to an existing card or pick a listing below. Tell me what needs fixing, even if you already verified it.',
    'Your note stays private. It won’t change a live listing.',
    '',page.items.length?'Listings '+(offset+1)+'–'+(offset+page.items.length)+' of '+page.total:'No listings on this page.'].join('\n');
  const list=page.items.map(item=>[{...feedbackButton(item.cycle_id),
    text:clip(plain(item.title),55)+(item.open_count?' · '+item.open_count+' open':'')}]);
  return payload(text,[...list,...pages('list',offset,10,page.total),[notes()]]);
}
async function inbox(ctx:Context,offset:number) {
  const r=await ctx.rpc('listing_feedback_queue',{p_chat_hash:ctx.chatHash,p_offset:offset,p_cycle_id:null}) as Page<Issue>;
  if (r.status==='forbidden') return null;
  if (r.status!=='ok'||!Array.isArray(r.items)) throw Error('No feedback response');
  const lines=['GrantBase · Open feedback',r.total?'Mark a note resolved only after checking the issue. This never publishes a listing.':'No open feedback.'];
  const rows=[];
  for (const [i,item] of r.items.entries()) {
    const number=String(offset+i+1);
    lines.push('',number+'. '+plain(item.title),nextStep(item.topic,item.suggested_type),clip(plain(item.note),800));
    rows.push([{text:'Edit '+number,url:editorUrl(ctx.origin,item)},
      {...feedbackButton(item.cycle_id),text:'Add note '+number},button('Resolve '+number,'fb.done.'+item.id)]);
  }
  return payload(lines.join('\n'),[...rows,...pages('notes',offset,3,r.total),[picker(),button('Review listings','reviews.page.0')]]);
}
async function prompt(ctx:Context,id:string) {
  const result=await loadTargets(ctx.rpc,ctx.chatHash,0,id);
  const item=result?.items[0];
  if (!item || item.cycle_id!==id) return false;
  const title=plain(item.title);
  const text=['GrantBase · Feedback',title,
    ...(item.current_type?['Category · '+item.current_type.replaceAll('_',' ')]:[]),'Open editor','',
    'What should change? Where does this belong, or what happened when you opened the link?',
    '', '“Move this to internships.”','“The form says applications closed.”','',
    'Reply with up to 800 characters. Leave out personal details and passwords.'].join('\n');
  await ctx.send('sendMessage',{chat_id:ctx.admin,...options,...styled(text,[],undefined,{label:title,url:item.official_url},
    {label:'Open editor',url:editorUrl(ctx.origin,item)}),
    reply_markup:{force_reply:true,input_field_placeholder:'Tell me what needs fixing…'}});
  return true;
}
export async function feedbackAction(ctx:Context,data:string,callbackId:string,messageId:number) {
  const ack=(text:string)=>ctx.send('answerCallbackQuery',{callback_query_id:callbackId,text});
  const act=/^fb\.(add|done)\.([a-f0-9-]{36})$/.exec(data);
  const nav=/^fb\.(list|notes)\.(0|[1-9]\d{0,4})$/.exec(data);
  let message='This feedback request is unavailable.';
  if (act && uuid.test(act[2])) {
    if (act[1]==='add') {
      if (await prompt(ctx,act[2])) message='Reply to the feedback prompt.';
    } else {
      const result=await ctx.rpc('resolve_listing_feedback',{p_chat_hash:ctx.chatHash,p_id:act[2]}) as {status:string};
      if (result.status==='resolved') {
        const page=await inbox(ctx,0);
        if (page) await ctx.send('editMessageText',{message_id:messageId,chat_id:ctx.admin,...page});
        message='Resolved. No publication changes.';
      }
    }
  } else if (nav) {
    const page=nav[1]==='list'?await feedbackMenu(ctx.rpc,ctx.chatHash,Number(nav[2])):await inbox(ctx,Number(nav[2]));
    if (page) {
      await ctx.send('editMessageText',{chat_id:ctx.admin,message_id:messageId,...page});
      message='';
    }
  } else return new Response('Invalid callback',{status:400});
  // A late spinner acknowledgement must not repeat a successful prompt or decision.
  await Promise.allSettled([ack(message)]);
  return new Response('OK');
}

// Telegram can omit inline keyboards in reply snapshots. Only a unique match
// against an actual card for this owner can use the old title fallback.
function identify(reply:Reply,origin:string,review:(raw:unknown)=>Target|null):Target|null {
  if (typeof reply.text!=='string') return null;
  const [first,second,third]=reply.text.split('\n');
  const card=['GrantBase · Review','GrantBase · Final check','GrantBase · Already approved','GrantBase · Feedback'].includes(first);
  const receipt=second==='' && (third==='Published to staging. Site rebuild queued.' || third==='Rejected. This listing stays hidden.');
  if (!card && !receipt) return null;
  const title=card?second:first;
  if (!title?.trim()) return null;
  if (first==='GrantBase · Feedback' && Array.isArray(reply.entities)) {
    const prefix=origin+'/admin?cycle=';
    const editor=reply.entities.find(e=>e.type==='text_link' && e.url?.startsWith(prefix));
    if (editor?.url) {
      const ref=/^([a-f0-9-]{36})(?:&queue=(?:draft|quarantined|in_review))?$/.exec(editor.url.slice(prefix.length));
      return ref && uuid.test(ref[1])?{p_cycle_id:ref[1]}:null;
    }
  }
  const rows=reply.reply_markup?.inline_keyboard;
  const buttons=Array.isArray(rows)?rows.flat():[];
  const reviewButton=buttons.find(b=>b?.text==='Publish now'||b?.text==='Approve'||b?.text==='Refresh preview'||b?.text==='Verified · Publish');
  if (reviewButton) return review(reviewButton.callback_data);
  const feedback=buttons.find(b=>b?.text==='Give feedback')?.callback_data;
  if (feedback) return feedback.startsWith('fb.add.')&&uuid.test(feedback.slice(7))?{p_cycle_id:feedback.slice(7)}:null;
  const url=buttons.find(b=>b?.text==='Official page')?.url ||
    (Array.isArray(reply.entities)?reply.entities.find(e=>e.type==='text_link')?.url:undefined);
  return {p_title:title.trim(),...(url?{p_official_url:url}:{})};
}
export async function feedbackInput(ctx:Context,msg:OwnerMessage,reply:Reply|undefined,review:(raw:unknown)=>Target|null,ordinary:()=>Promise<Response>) {
  const say=(body:Record<string,unknown>)=>ctx.send('sendMessage',{chat_id:ctx.admin,...body});
  const note=msg.text.trim();
  if (note==='/feedback') {
    const menu=await feedbackMenu(ctx.rpc,ctx.chatHash);
    if (menu) await say(menu);
    return;
  }
  const target=reply && identify(reply,ctx.origin,review);
  if (!target) {
    if (reply && /^\/[a-z]+(?:\s|$)/.test(note) && !reply.text?.startsWith('GrantBase · Feedback')) return ordinary();
    await say(payload('I couldn’t identify that listing. Choose it below and send your note again.',[[picker()]]));
    return;
  }
  if (note==='/cancel') {
    await say(payload('Feedback cancelled. Nothing was saved.',[[picker()]]));
    return;
  }
  const {topic,suggestedType}=feedbackTopic(note);
  const result=await ctx.rpc('save_listing_feedback',{p_chat_hash:ctx.chatHash,p_update_id:msg.updateId,
    p_sent_at:msg.sentAt,p_note:note,p_topic:topic,p_suggested_type:suggestedType,...target}) as {status:string;title?:string;cycle_id?:string;topic?:Issue['topic'];suggested_type?:string|null;cycle_status?:string};
  switch(result.status) {
    case 'forbidden': return;
    case 'saved':
    case 'replay': {
      if (!result.title || !result.cycle_id) throw Error('Incomplete note receipt');
      const text=[result.status==='saved'?'Feedback saved':'Feedback already saved',plain(result.title),'',
        nextStep(result.topic??topic,result.topic?result.suggested_type??null:suggestedType),
        '',result.cycle_status==='published'?'The current listing stays published. Review the note under Open feedback.':
          'No listing changed. Resolve open feedback before publishing.'].join('\n');
      await say(payload(text,[[notes(),feedbackButton(result.cycle_id)]]));
      return;
    }
    case 'limit': await say(payload('Feedback limit reached. Review your open notes and try later.',[[notes()]]));return;
    case 'invalid': await say(payload('Send a fresh note of 1–800 characters without personal details or secrets.',[[picker()]]));return;
    case 'unavailable': await say(payload('I couldn’t match one listing. Choose it below and try again.',[[picker()]]));return;
    default: throw Error('Missing feedback receipt');
  }
}
