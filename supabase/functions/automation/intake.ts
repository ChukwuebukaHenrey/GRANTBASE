import {styled} from './format.ts';
import { card, nonce, sha, type Card, type OwnerMessage, type Rpc, type Settings, type Telegram } from './telegram.ts';
import { InspectionError, inspectLink } from './verified.ts';
import {permissionCommand} from './permissions.ts';
import {alternativeCommand,type Lookup} from './alternatives.ts';
import {inspectOwner,reviewMessage,sourceCommand} from './owner.ts';
import {publicLink,withoutTags} from './access.ts';
import type { Source } from './extract.ts';

type Origin={position:number;discovery?:'research'|'feed'};
const label=(s:Origin)=>s.discovery ? (s.discovery==='feed'?'Feed':'Research') : 'Link '+s.position;
type Summary=Origin & {ref:string;title?:string;state:string;reason?:string;path?:string;seconds?:number;review?:Parameters<typeof reviewMessage>[2]};
type Job={id:string;lease:string} & (
  {kind:'inspect';payload:Origin & {url:string;review?:Parameters<typeof inspectOwner>[1]}} | {kind:'card';payload:Card & Origin} | {kind:'notice';payload:Summary}
);
const clean=(s:string)=>s.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,' ').trim().slice(0,200);
const hint='Paste up to five public HTTPS links, separated by spaces or new lines. Use /status for the last five checks, /pipeline for discovery, /permissions for sources, /reviews for publishing and /feedback for corrections.';
const privateText=(send:Telegram,cfg:Settings,text:string)=>send('sendMessage',{
  chat_id:cfg.admin,...styled(text),link_preview_options:{is_disabled:true},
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
  const prefix=label(s)+' · '+(s.title ? clean(s.title)+' · ' : '')+s.ref+'\n';
  if (s.state==='live' && /^\/p\/[a-z0-9-]+\/[0-9a-f-]{36}$/.test(s.path??'')) {
    const timing=Number.isFinite(s.seconds) && s.seconds!>=0 ? ' · '+s.seconds+' seconds from paste' : '';
    return prefix+'Verified live'+timing+'\n'+origin+s.path;
  }
  return prefix+(Object.hasOwn(description,s.state) ? description[s.state] : 'Check the publication status in the editor.');
}

export async function receiveMessage(message:OwnerMessage,cfg:Settings,rpc:Rpc,send:Telegram,env?:(name:string)=>string) {
  const p_chat_hash=sha(cfg.admin), input=message.text.trim(), links=input.split(/\s+/).map(withoutTags);
  const ok=()=>new Response('OK');
  if (await permissionCommand(message,cfg,rpc,send,env) || await alternativeCommand(message,cfg,rpc,send) || await sourceCommand(message,cfg,rpc,send)) return ok();
  if (input==='/status' || !input || links.length>5 || !links.every(publicLink)) {
    const recent=await rpc('telegram_intake_status',{p_chat_hash}) as Summary[] | null;
    if (!Array.isArray(recent)) return ok();
    await privateText(send,cfg,input!=='/status' ? hint :
      recent.length ? recent.map(s=>summary(s,cfg.origin)).join('\n\n') : 'No recent links. '+hint);
    return ok();
  }
  const receipt=await rpc('queue_owner_links',{p_chat_hash,p_update_id:message.updateId,
    p_sent_at:message.sentAt,p_links:links}) as {status:string;queued:number}|null;
  if (!receipt || receipt.status==='replay') return ok();
  const responses:Record<string,string>={
    accepted:'Received '+links.length+' · '+receipt.queued+' queued for source checks. I’ll report each result. Use /status to check progress.',
    retry_ack:'I received your links earlier. Use /status to check their progress.',
    limit:'Intake is paused at the storage or daily limit. Check the admin console before retrying.',
    invalid:'This link is restricted, invalid or too old. '+hint,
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
  lookup?:Lookup) {
  const p_chat_hash=sha(cfg.admin);
  async function inspectExact(url:string,origin:Origin) {
    const sources=await rpc('telegram_intake_sources',{}) as Source[];
    if(!Array.isArray(sources)) throw Error('Source registry unavailable');
    if(!sources.some(s=>s.url===url))
      throw new InspectionError('Permission to read this exact page is missing or has changed.');
    await privateText(send,cfg,label(origin)+' · Reading the permitted source.');
    const result=await inspectLink(url,sources,fetcher,Date.now(),{draft:!!origin.discovery});
    if(origin.discovery && result.candidate.confidence!=='high')
      throw new InspectionError('Official notice is incomplete. '+result.candidate.flags.slice(0,2).join(' '));
    if(!sources.some(s=>!s.lead && s.id===result.source.id && s.url===result.candidate.url && s.url===result.source.url))
      throw new InspectionError('The organiser page is not approved for evidence collection.');
    return result;
  }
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
        const {url,review}=job.payload;
        const result=review ? await inspectOwner(args,review,url,rpc,fetcher,
          text=>privateText(send,cfg,text),lookup) : await inspectExact(url,job.payload);
        if (!result) break;
        const {source:official,candidate}=result;
        if (!official.revision) throw new InspectionError('The organiser page needs permission.');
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
        const verdict=job.payload.status==='pending' ? 'Checks passed' : 'Checks failed · review needed';
        await send('sendMessage',card(job.payload,key,cfg,label(job.payload)+' · Drafted · '+verdict+'\n'));
      } else if (job.kind==='notice') {
        if (job.payload.review) {
          await send('sendMessage',{chat_id:cfg.admin,...reviewMessage(job.id,key,job.payload.review,!!job.payload.discovery,!!lookup)});
        } else await privateText(send,cfg,summary(job.payload,cfg.origin));
      } else throw Error('Unknown intake task');
    } catch {await finish(false);throw Error('Delivery unavailable');}
    await finish(true);
    break;
  }
  return Response.json({processed:1});
}
