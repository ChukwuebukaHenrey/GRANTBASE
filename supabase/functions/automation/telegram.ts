import {button,styled} from './format.ts';
import {feedbackAction,feedbackInput} from './feedback.ts';
import {cycleDecision,reviewMenu,reviewMessage,type ReviewCard} from './cycle-review.ts';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';

export type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
export type Telegram = (method: string, payload: Record<string,unknown>) => Promise<unknown>;
export type Settings = { token: string; admin: string; secret: string; origin: string };
export const sha = (v: string) => createHash('sha256').update(v).digest('hex');
export const nonce = () => randomBytes(24).toString('base64url');
const short = (value: unknown, size = 180) => typeof value === 'string' && value.trim()
  ? value.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,size) : 'Unconfirmed';
const reasons = { n:'not_eligible', d:'duplicate', i:'incorrect', o:'other' } as const;
export function validSettings(c: Settings) {
  return /^[1-9]\d{4,15}:[\w-]{20,100}$/.test(c.token) && /^[1-9]\d{0,15}$/.test(c.admin)
    && Number.isSafeInteger(Number(c.admin)) && /^[\w-]{32,256}$/.test(c.secret)
    && /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(c.origin);
}
export {button};
function unpack(data: unknown) {
  if (typeof data !== 'string') return null;
  const m = /^([ARVGPparndiosfxuvw0-4])\.([\w-]{22})\.([\w-]{32})$/.exec(data);
  if (!m) return null;
  const id = Buffer.from(m[2],'base64url');
  if (id.toString('base64url') !== m[2]) return null;
  return { action:m[1], id:id.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/,'$1-$2-$3-$4-$5'), key:m[3] };
}
export type Card = {id:string; status:string; candidate:Record<string,unknown>};
export function card(row:Card, key:string, cfg:Settings, prefix='') {
  const c = row.candidate;
  const ready = row.status === 'pending';
  const flags = Array.isArray(c.flags) ? c.flags.map(f => short(f,60)).slice(0,5) : [];
  const source = new URL(String(c.url));
  if (source.protocol !== 'https:' || source.username || source.password) throw Error('Invalid source');
  const guide = c.guide as {route?:string;summary?:string;watchOut?:string;steps?:{text?:string;source?:string}[]} | undefined;
  const profile = c.profile as {deadlineWAT?:string;applicationCost?:string} | undefined;
  const cutoff = profile?.deadlineWAT || (c.deadline_at ? short(c.deadline_at,48)
    : c.deadline_on ? short(c.deadline_on,20)+' (time not stated)' : 'Unconfirmed');
  const refs=c.lines as Record<string,number>|undefined;
  function citation(...keys:string[]) {
    const numbers=[...new Set(keys.map(k=>refs?.[k]).filter(n=>n!==undefined && Number.isInteger(n) && n>0 && n<=999999))];
    return numbers.length?' · L'+numbers.join(', L'):'';
  }
  const heading = ready ? 'GrantBase · Ready for approval' : 'GrantBase · Check evidence';
  const title = short(c.title,160)+citation('title');
  const header = [
    heading,
    title,
    short(c.organiser,120)+citation('organiser'),
    ...(c.kind?['Category · '+short(c.kind,32)]:[]),
    '',
    ...(typeof c.original_url==='string' && c.original_url!==c.url && URL.canParse(c.original_url)
      ? ['Original lead · '+(c.original_url.length<=200 ? c.original_url : new URL(c.original_url).hostname)+' · Check that this is the same programme and cycle.'] : []),
    // Older guided rows stored private evidence directly in the fact fields.
    ...(guide?.summary && !c.parser ? [short(guide.summary,500)+citation('eligibility','funding')] : [
      'Eligibility · '+short(c.eligibility,240)+citation('eligibility','fields'),
      'Funding · '+short(c.funding,240)+citation('funding'),
    ]),
    'Deadline · '+short(cutoff,64)+citation('deadline'),
    'Fee · '+(c.fee_required === false ? 'Free to apply' : c.fee_required === true ? 'Required · '+short(profile?.applicationCost,60) : 'Unknown · check with the organiser')+citation('fee'),
  ];
  if(guide?.watchOut) header.push('Conditions · '+short(guide.watchOut,500)+
    citation('level','age','degree','year','visa','relocation','institutionDeadline'));
  const steps=Array.isArray(guide?.steps)?guide.steps.slice(0,8):[];
  const applicationHeading = 'How to apply';
  if(steps.length) header.push('',applicationHeading,'Route · '+short(guide?.route,120)+citation('route'));
  const footer = ['',...(ready ? [
    'High confidence · Check the source before approving.',
    'Approve · Queue the listing for publication checks.',
  ] : [
    'Manual review · '+(flags.join(', ') || 'Missing or uncertain facts'),
    'Open editor · Check the flagged details.',
  ]),'Reject · Choose a reason.'];
  // Keep space for origin labels and each step's number, citation and newline.
  const limit=4096-Math.max(prefix.length,36);
  const budget=Math.floor((limit-[...header,...footer].join('\n').length)/Math.max(steps.length,1))-20;
  const actionsText=steps.map((step,index)=>{
    const line=/^Official page · line ([1-9]\d{0,5})$/.exec(step?.source??'')?.[1];
    const action=short(step?.text,400);
    return (index+1)+'. '+(action.length>budget?action.slice(0,budget-1)+'…':action)+(line?' · L'+line:'');
  });
  // Drop unpaired surrogates left by truncation, keeping complete emoji intact.
  const cleanSurrogates=(text:string)=>text.replace(/[\uD800-\uDFFF]/gu,'');
  const text=cleanSurrogates(prefix+[...header,...actionsText,...footer].join('\n'));
  const headings=[heading,cleanSurrogates(title),applicationHeading];
  if(prefix) headings.push(cleanSurrogates(prefix.trimEnd()));
  const actions = ready ? [button(c.parser==='prose-v1'?'p':'a','Approve',row.id,key)] : [];
  actions.push(button('r','Reject',row.id,key));
  return {chat_id:cfg.admin,...styled(text,headings),link_preview_options:{is_disabled:true},reply_markup:{inline_keyboard:[
    [{text:'Official source',url:source.href},{text:'Open editor',url:cfg.origin + '/admin'}], actions,
  ]}};
}

export function telegramClient(token: string, fetcher:typeof fetch):Telegram {
  return async (method, body) => {
    const res = await fetcher('https://api.telegram.org/bot'+token+'/'+method,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    });
    const data = await res.json();
    // A webhook retry may edit a message whose previous response was lost.
    if (method==='editMessageText' && res.status===400 && data?.error_code===400
      && /^Bad Request: message is not modified\b/.test(data.description)) return true;
    if (method==='answerCallbackQuery' && res.status===400 && data?.error_code===400
      && /^Bad Request: query is too old and response timeout expired or query ID is invalid$/.test(data.description)) return false;
    if (!res.ok) throw Error('Telegram unavailable');
    if (data?.ok !== true) throw Error('Telegram rejected the request');
    return data.result;
  };
}

async function boundedJson(req:Request) {
  if (!req.body || !/^application\/json(?:;|$)/i.test(req.headers.get('content-type') || '')) return null;
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, body = '';
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 32768) { await reader.cancel();return null; }
    body += decoder.decode(value,{stream:true});
  }
  return JSON.parse(body+decoder.decode());
}

export type OwnerMessage = {updateId:number;sentAt:number;text:string};
export async function callback(req: Request, cfg: Settings, rpc: Rpc, send: Telegram,
  receive?:(message:OwnerMessage)=>Promise<Response>,
  verify?:(args:{p_id:string;p_nonce_hash:string;p_chat_hash:string})=>Promise<'current'|'inactive'|'retry'|'stale'>,
  preview?:(action:string,ref:string,tag:string)=>Promise<void>): Promise<Response> {
  const forbidden = () => new Response('Forbidden',{status:403});
  if (req.method !== 'POST') return new Response('POST required',{status:405});
  if (!validSettings(cfg)) return new Response('Unavailable',{status:503});
  const actual = req.headers.get('x-telegram-bot-api-secret-token') || '';
  if (!timingSafeEqual(Buffer.from(sha(actual)),Buffer.from(sha(cfg.secret)))) return forbidden();
  const update = await boundedJson(req).catch(()=>null);
  const feedback={admin:cfg.admin,origin:cfg.origin,chatHash:sha(cfg.admin),rpc,send};
  if (receive && update?.message) {
    const m=update.message;
    if (update.callback_query || update.edited_message || update.channel_post || m.edit_date ||
        m.via_bot || m.forward_origin || m.sender_chat || m.from?.is_bot!==false ||
        !Number.isSafeInteger(m.from.id) || m.chat?.type!=='private' || m.chat.id!==m.from.id ||
        String(m.from.id)!==cfg.admin || !Number.isSafeInteger(m.message_id) || m.message_id<=0 ||
        !Number.isSafeInteger(update.update_id) || update.update_id<0 || !Number.isSafeInteger(m.date) ||
        typeof m.text!=='string' || m.text.length>4096) {
      // Acknowledge irrelevant updates so Telegram cannot block subsequent owner updates with retries.
      return new Response('Ignored');
    }
    const owner={updateId:update.update_id,sentAt:m.date,text:m.text};
    try {
      if (m.text.trim()==='/reviews') {
        const menu=await reviewMenu(rpc,feedback.chatHash,0);
        if (menu) await send('sendMessage',{chat_id:cfg.admin,...menu});
        return new Response('OK');
      }
      const reply=m.reply_to_message;
      if (reply || m.text.trim()==='/feedback') {
        if (reply && (reply.from?.is_bot!==true || String(reply.from.id)!==cfg.token.split(':')[0] ||
            reply.chat?.type!=='private' || reply.chat.id!==m.chat.id || reply.forward_origin || reply.via_bot ||
            !Number.isSafeInteger(reply.message_id) || reply.message_id<=0)) return new Response('Ignored');
        const response=await feedbackInput(feedback,owner,reply,raw=>{
          const press=unpack(raw);
          return press && /^[AVRGP]$/.test(press.action)?{p_review_id:press.id,p_nonce_hash:sha(press.key)}:null;
        },()=>receive(owner));
        return response??new Response('OK');
      }
      return await receive(owner);
    }
    catch {return new Response('Retry later',{status:503});}
  }
  const q = update?.callback_query, msg = q?.message;
  if (!q || typeof q.id !== 'string' || !q.id || q.id.length>160 || !Number.isSafeInteger(msg?.message_id)
    || !Number.isSafeInteger(q.from?.id) || !Number.isSafeInteger(msg.chat?.id)
    || msg.chat.type !== 'private' || msg.chat.id !== q.from.id || String(q.from.id)!==cfg.admin || q.from.is_bot !== false
    || msg.from?.is_bot !== true || String(msg.from.id)!==cfg.token.split(':')[0]) return forbidden();
  const ack = (text:string) => send('answerCallbackQuery',{callback_query_id:q.id,text});
  const help=typeof q.data==='string' && /^help\.(draft|policy)\.([a-f0-9]{8})\.([a-f0-9]{16})$/.exec(q.data);
  if(help && preview) {
    try {await preview(help[1],help[2],help[3]);}
    catch {return new Response('Retry later',{status:503});}
    // Failure to dismiss the spinner must not duplicate an already delivered draft.
    await Promise.allSettled([ack('')]);
    return new Response('OK');
  }
  if (typeof q.data==='string' && q.data.startsWith('fb.')) {
    try {return await feedbackAction(feedback,q.data,q.id,msg.message_id);}
    catch {return new Response('Retry later',{status:503});}
  }
  if (typeof q.data==='string' && q.data.startsWith('reviews.')) {
    const page=/^reviews\.page\.(0|[1-9]\d{0,4})$/.exec(q.data);
    const open=/^reviews\.open\.([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.exec(q.data);
    if (!page && !open) return new Response('Invalid callback',{status:400});
    let notice='This review is unavailable. Send /reviews to refresh.';
    try {
      if (page) {
        const menu=await reviewMenu(rpc,feedback.chatHash,Number(page[1]));
        if (menu) {
          await send('editMessageText',{chat_id:cfg.admin,message_id:msg.message_id,...menu});
          notice='';
        }
      } else if (open) {
        const key=nonce();
        const refresh=(digest:string|null)=>rpc('refresh_telegram_review',{
          p_chat_hash:feedback.chatHash,p_id:open[1],p_nonce_hash:digest,
        }) as Promise<ReviewCard|null>;
        const card=await refresh(null);
        if (card) {
          if (card.id!==open[1]) throw Error('Mismatched review');
          const receipt=await send('sendMessage',reviewMessage(card,key,cfg)) as {message_id?:number};
          if (!Number.isSafeInteger(receipt?.message_id) || Number(receipt.message_id)<=0)
            throw Error('No Telegram review receipt');
          if ((await refresh(sha(key)))?.id===card.id) notice='Use the newest card for this listing.';
        }
      }
    } catch {return new Response('Retry later',{status:503});}
    await Promise.allSettled([ack(notice)]);
    return new Response('OK');
  }
  const choice = unpack(q.data);
  if (!choice) return new Response('Invalid callback',{status:400});
  const {action,id,key} = choice;
  const edit = (buttons:unknown[][]) => send('editMessageReplyMarkup',{
    chat_id:cfg.admin,message_id:msg.message_id,reply_markup:{inline_keyboard:buttons},
  });
  try {
    const args={p_id:id,p_nonce_hash:sha(key),p_chat_hash:sha(cfg.admin)};
    if (action==='A' || action==='R' || action==='V' || action==='G' || action==='P') {
      await cycleDecision(action,args,key,cfg,rpc,send,msg.message_id,q.id);
    } else if (/^[sfxuvw0-4]$/.test(action)) {
      const outcome=await rpc('decide_owner_link',{...args,p_action:action});
      if (!['queued','denied','declined'].includes(String(outcome))) throw Error('Missing decision');
      await Promise.allSettled([ack(outcome==='queued'?'Saved. Rechecking the source.':outcome==='declined'?'Declined.':'Expired or already processed.'),
        ...(outcome==='denied'?[]:[edit([])])]);
    } else if (action === 'r') {
      await edit([[button('n','Ineligible',id,key),button('d','Duplicate',id,key)],
        [button('i','Incorrect details',id,key), button('o','Other',id,key)]]);
      await ack('Choose a reason to reject.').catch(()=>{});
    } else {
      const proof=action==='p' ? await verify?.(args)??'inactive' : null;
      if(proof==='inactive' || proof==='retry') {
        const text=proof==='retry'?'Could not reach the publisher. Please tap Approve again later.':'No change. This card is expired or already processed.';
        await Promise.allSettled([ack(text),...(proof==='retry'?[send('sendMessage',{chat_id:cfg.admin,text})]:[])]);
        return new Response('OK');
      }
      const approve=action==='a'||action==='p';
      const result = await rpc('decide_scholarship',{
        ...args,p_action:proof==='stale'?'stale':proof==='current'?'approve_checked':approve?'approve':'reject',
        p_reason:approve?null:reasons[action as keyof typeof reasons],
      }) as {status:string};
      const labels:Record<string,string> = {published:'Approved. Release verification queued.',rejected:'Rejected and recorded.',
        stale:'The source, evidence or deadline changed. Check it and paste a current link again.',review:'Manual review required.',already_decided:'Already processed.',
        denied:'No change. This button is invalid or expired.'};
      if (!Object.hasOwn(labels,result.status)) throw Error('Unconfirmed decision');
      // A committed decision must not be retried because a Telegram acknowledgement expired.
      await Promise.allSettled([ack(labels[result.status]),...(result.status==='denied'||result.status==='review'?[]:[edit([])])]);
    }
    return new Response('OK');
  } catch { return new Response('Retry later',{status:503}); }
}
