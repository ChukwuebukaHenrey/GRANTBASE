import { card, nonce, sha, type Card, type OwnerMessage, type Rpc, type Settings, type Telegram } from './telegram.ts';
import { InspectionError, inspectLink } from './verified.ts';
import type { Source } from './extract.ts';

type Summary={position:number;ref:string;title?:string;state:string;reason?:string;path?:string;seconds?:number};
type Job={id:string;lease:string} & (
  {kind:'inspect';payload:{url:string;position:number}} | {kind:'card';payload:Card & {position:number}} | {kind:'notice';payload:Summary}
);
const clean=(s:string)=>s.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,' ').trim().slice(0,200);
const hint='Paste up to five public HTTPS links, separated by spaces or new lines. Use /status for the last five checks.';
const privateText=(send:Telegram,cfg:Settings,text:string)=>send('sendMessage',{
  chat_id:cfg.admin,text,link_preview_options:{is_disabled:true},
});

function summary(s:Summary,origin:string) {
  const description:Record<string,string>={
    queued:'Checking the permitted source.',
    pending:'Check the evidence and tap Approve or Reject on the card.',
    review:'Manual review needed. Check the editor at '+origin+'/admin',
    duplicate:'Already submitted or listed. No new publication.',
    rejected:'Rejected. No publication.',
    stale:'This review expired or its source changed. Check the source again.',
    held:s.reason ? 'Checks failed. '+clean(s.reason) : 'Held for manual review.',
    unavailable:'Withdrawn, blocked or superseded. Check the editor.',
    building:'Approved. Waiting for the public page to match.',
    mismatch:'The public page differs from the approved version. Verification will retry.',
    delayed:'Still waiting for a verified page after three minutes. Verification will continue.',
  };
  const prefix='Link '+s.position+' · '+(s.title ? clean(s.title)+' · ' : '')+s.ref+'\n';
  if (s.state==='live' && /^\/p\/[a-z0-9-]+\/[0-9a-f-]{36}$/.test(s.path??'')) {
    const timing=Number.isFinite(s.seconds) && s.seconds!>=0 ? ' · '+s.seconds+' seconds from paste' : '';
    return prefix+'Verified live'+timing+'\n'+origin+s.path;
  }
  return prefix+(Object.hasOwn(description,s.state) ? description[s.state] : 'Check the publication status in the editor.');
}

// Only visible plain links count. Never resolve hidden text_link entities,
// arbitrary message text, or a scheme other than HTTPS.
function pastedLink(raw:string) {
  if (raw.length>2000 || /[#\\\p{Cc}]/u.test(raw)) return false;
  try {
    const u=new URL(raw);
    return u.protocol==='https:' && !u.username && !u.password && !u.port &&
      raw.startsWith('https://'+u.hostname) && (u.href===raw || u.href===raw+'/') &&
      /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(u.hostname) &&
      !/(^|\.)(local|internal|localhost|invalid|home|test|lan|onion|arpa|example)$/.test(u.hostname) &&
      ![...u.searchParams.keys()].some(key=>/token|password|secret|signature|api.?key|session|authorization|email/i.test(key));
  } catch {return false;}
}

export async function receiveMessage(message:OwnerMessage,cfg:Settings,rpc:Rpc,send:Telegram) {
  const p_chat_hash=sha(cfg.admin), input=message.text.trim(), links=input.split(/\s+/);
  const ok=()=>new Response('OK');
  if (input==='/status' || !input || links.length>5 || !links.every(pastedLink)) {
    const recent=await rpc('telegram_intake_status',{p_chat_hash}) as Summary[] | null;
    if (!Array.isArray(recent)) return ok();
    await privateText(send,cfg,input!=='/status' ? hint :
      recent.length ? recent.map(s=>summary(s,cfg.origin)).join('\n\n') : 'No recent links. '+hint);
    return ok();
  }
  const receipt=await rpc('queue_telegram_intake',{p_chat_hash,p_update_id:message.updateId,
    p_sent_at:message.sentAt,p_links:links}) as {status:string;queued:number}|null;
  if (!receipt || receipt.status==='replay') return ok();
  const responses:Record<string,string>={
    accepted:'Received '+links.length+' · '+receipt.queued+' queued for source checks. I’ll report each result. Use /status to check progress.',
    retry_ack:'I received your links earlier. Use /status to check their progress.',
    limit:'Intake is paused at the storage or daily limit. Check the admin console before retrying.',
    invalid:'This message is too old or invalid. '+hint,
  };
  if (!Object.hasOwn(responses,receipt.status)) throw Error('Invalid intake receipt');
  // Telegram retries failed delivery. The original work is already durable.
  await privateText(send,cfg,responses[receipt.status]);
  if (receipt.status==='accepted' || receipt.status==='retry_ack') {
    if (await rpc('acknowledge_telegram_intake',{p_chat_hash,p_update_id:message.updateId})!==true)
      throw Error('Missing acknowledgement receipt');
  }
  return ok();
}

// A dedicated, scoped scheduler tick claims a single link and, when possible,
// delivers its resulting card or hold immediately. There is no model fallback.
export async function intakeTick(cfg:Settings,rpc:Rpc,send:Telegram,fetcher:typeof fetch,
  inspect:typeof inspectLink=inspectLink) {
  const p_chat_hash=sha(cfg.admin);
  let id:string|null=null;
  for (let pass=0;pass<2;pass++) {
    const key=nonce();
    const job=await rpc('take_telegram_intake',{p_chat_hash,p_nonce_hash:sha(key),p_id:id}) as Job|null;
    if (!job) return Response.json({processed:pass});
    const args={p_chat_hash,p_id:job.id,p_lease:job.lease};
    const finish=async (p_ok:boolean,p_reason:string|null=null)=>{
      if (await rpc('finish_telegram_intake',{...args,p_ok,p_reason})!==true) throw Error('Missing receipt');
    };
    if (job.kind==='inspect') {
      if (pass!==0) throw Error('Unexpected task');
      id=job.id;
      try {
        const sources=await rpc('telegram_intake_sources',{}) as Source[];
        if (!Array.isArray(sources)) throw Error('Source registry unavailable');
        if (!sources.some(s=>s.url===job.payload.url)) {
          await finish(true,'Permission to read this exact page is missing or has changed.');
          continue;
        }
        await privateText(send,cfg,'Link '+job.payload.position+' · Reading the permitted source.');
        const {source,candidate}=await inspect(job.payload.url,sources,fetcher);
        const official=sources.find(s=>!s.lead && s.id===source.id && s.url===candidate.url && s.url===source.url);
        if (!official?.revision) {
          await finish(true,'The organiser page is not approved for evidence collection.');
          continue;
        }
        const state=await rpc('stage_telegram_intake',{...args,p_source:official.id,p_revision:official.revision,
          p_candidate:candidate});
        if (!['pending','review','duplicate','permission','guide','denied'].includes(String(state)))
          throw Error('Missing review receipt');
      } catch(error) {
        if (error instanceof InspectionError && !error.retryable) await finish(true,clean(error.message));
        else {await finish(false); throw Error('Intake unavailable');}
      }
      continue;
    }
    try {
      if (job.kind==='card') {
        const message=card(job.payload,key,cfg);
        const verdict=job.payload.status==='pending' ? 'Checks passed' : 'Checks failed · review needed';
        await send('sendMessage',{...message,text:'Link '+job.payload.position+' · Drafted · '+verdict+'\n'+message.text});
      } else if (job.kind==='notice') {
        await privateText(send,cfg,summary(job.payload,cfg.origin));
      } else throw Error('Unknown intake task');
    } catch {await finish(false);throw Error('Delivery unavailable');}
    await finish(true);
    break;
  }
  return Response.json({processed:1});
}
