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
function button(action:string, label:string, id:string, key:string) {
  const encoded = Buffer.from(id.replaceAll('-',''),'hex').toString('base64url');
  return { text: label, callback_data: [action,encoded,key].join('.') };
}
function unpack(data: unknown) {
  if (typeof data !== 'string') return null;
  const m = /^([arndio])\.([\w-]{22})\.([\w-]{32})$/.exec(data);
  if (!m) return null;
  const id = Buffer.from(m[2],'base64url');
  if (id.toString('base64url') !== m[2]) return null;
  return { action:m[1], id:id.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/,'$1-$2-$3-$4-$5'), key:m[3] };
}
export type Card = {id:string; status:string; candidate:Record<string,unknown>};
export function card(row:Card, key:string, cfg:Settings) {
  const c = row.candidate;
  const ready = row.status === 'pending';
  const flags = Array.isArray(c.flags) ? c.flags.map(f => short(f,60)).slice(0,5) : [];
  const source = new URL(String(c.url));
  if (source.protocol !== 'https:' || source.username || source.password) throw Error('Invalid source');
  const guide = c.guide as {route?:string;steps?:{text?:string}[]} | undefined;
  const profile = c.profile as {deadlineWAT?:string} | undefined;
  const cutoff = profile?.deadlineWAT || (c.deadline_at ? short(c.deadline_at,48)
    : c.deadline_on ? short(c.deadline_on,20)+' (time not stated)' : 'Unconfirmed');
  const steps = Array.isArray(guide?.steps)
    ? guide.steps.slice(0,8).map((step,index)=>(index+1)+'. '+short(step?.text,230)) : [];
  const text = [
    ready ? 'GrantBase · Ready for approval' : 'GrantBase · Check evidence',
    short(c.title,140), short(c.organiser,100),
    'Eligibility · ' + short(c.eligibility), 'Funding · ' + short(c.funding),
    'Deadline · ' + short(cutoff,64),
    'Fee · ' + (c.fee_required === false ? 'Free to apply' : c.fee_required === true ? 'Required' : 'Unknown'),
    ...(steps.length ? ['Route · '+short(guide?.route,120),...steps] : []),
    ready ? 'High confidence · Check the source before approving.' : 'Manual review · ' + (flags.join(', ') || 'Missing or uncertain facts'),
  ].join('\n');
  const actions = ready ? [button('a','Approve',row.id,key)] : [];
  actions.push(button('r','Reject',row.id,key));
  return {chat_id:cfg.admin,text,link_preview_options:{is_disabled:true},reply_markup:{inline_keyboard:[
    [{text:'Official source',url:source.href},{text:'Open editor',url:cfg.origin + '/admin'}], actions,
  ]}};
}

export function telegramClient(token: string, fetcher:typeof fetch):Telegram {
  return async (method, body) => {
    const res = await fetcher('https://api.telegram.org/bot'+token+'/'+method,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    });
    if (!res.ok) throw Error('Telegram unavailable');
    const data = await res.json();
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
  receive?:(message:OwnerMessage)=>Promise<Response>): Promise<Response> {
  const forbidden = () => new Response('Forbidden',{status:403});
  if (req.method !== 'POST') return new Response('POST required',{status:405});
  if (!validSettings(cfg)) return new Response('Unavailable',{status:503});
  const actual = req.headers.get('x-telegram-bot-api-secret-token') || '';
  if (!timingSafeEqual(Buffer.from(sha(actual)),Buffer.from(sha(cfg.secret)))) return forbidden();
  const update = await boundedJson(req).catch(()=>null);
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
    try {return await receive({updateId:update.update_id,sentAt:m.date,text:m.text});}
    catch {return new Response('Retry later',{status:503});}
  }
  const q = update?.callback_query, msg = q?.message;
  if (!q || typeof q.id !== 'string' || !q.id || q.id.length>160 || !Number.isSafeInteger(msg?.message_id)
    || !Number.isSafeInteger(q.from?.id) || !Number.isSafeInteger(msg.chat?.id)
    || msg.chat.type !== 'private' || msg.chat.id !== q.from.id || String(q.from.id)!==cfg.admin || q.from.is_bot !== false
    || msg.from?.is_bot !== true || String(msg.from.id)!==cfg.token.split(':')[0]) return forbidden();
  const choice = unpack(q.data);
  if (!choice) return new Response('Invalid callback',{status:400});
  const {action,id,key} = choice;
  const edit = (buttons:unknown[][]) => send('editMessageReplyMarkup',{
    chat_id:cfg.admin,message_id:msg.message_id,reply_markup:{inline_keyboard:buttons},
  });
  const ack = (text:string) => send('answerCallbackQuery',{callback_query_id:q.id,text});
  try {
    if (action === 'r') {
      await edit([[button('n','Ineligible',id,key),button('d','Duplicate',id,key)],
        [button('i','Incorrect details',id,key), button('o','Other',id,key)]]);
      await ack('Choose a reason to reject.').catch(()=>{});
    } else {
      const result = await rpc('decide_scholarship',{
        p_id:id,p_nonce_hash:sha(key),p_chat_hash:sha(cfg.admin),
        p_action:action === 'a'?'approve':'reject',
        p_reason:action === 'a'?null:reasons[action as keyof typeof reasons],
      }) as {status:string};
      const labels:Record<string,string> = {published:'Approved. Release verification queued.',rejected:'Rejected and recorded.',
        stale:'Expired. Review the latest evidence.',review:'Manual review required.',already_decided:'Already processed.',
        denied:'No change. This button is invalid or expired.'};
      if (!Object.hasOwn(labels,result.status)) throw Error('Unconfirmed decision');
      // A committed decision must not be retried because a Telegram acknowledgement expired.
      await Promise.allSettled([ack(labels[result.status]),...(result.status==='denied'||result.status==='review'?[]:[edit([])])]);
    }
    return new Response('OK');
  } catch { return new Response('Retry later',{status:503}); }
}
