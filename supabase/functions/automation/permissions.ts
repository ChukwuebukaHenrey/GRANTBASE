import {permissionEmail} from './contacts.ts';
import {styled} from './format.ts';
import {searchConfiguration} from './providers.ts';
import {publicLink} from './access.ts';
import {restrictedPortal} from './extract.ts';
import {sha, type OwnerMessage, type Rpc, type Settings, type Telegram} from './telegram.ts';

type Permission = {ref:string;url:string;host:string;state:'pending'|'draft'|'requested';follow_up:boolean;expired:boolean};
function validPermission(p:Permission) {
  return p && typeof p.ref==='string' && /^[a-f0-9]{8}$/.test(p.ref) &&
    typeof p.url==='string' && publicLink(p.url) && !restrictedPortal(p.url) &&
    new URL(p.url).hostname===p.host && ['pending','draft','requested'].includes(p.state) &&
    typeof p.follow_up==='boolean' && typeof p.expired==='boolean';
}
const usage='Choose a source\n\nSend /permissions, then copy the command below the site you want to review.';
const missing='This request is no longer available.\n\nSend /permissions to see current requests.';
const quiet={link_preview_options:{is_disabled:true}};
function draft(p:Permission) {
  const sent=p.state==='requested';
  const {subject,body,contact}=permissionEmail(p.url,sent);
  const text=[
    sent?'Follow-up draft · not sent':'Permission draft · not sent',
    ...(contact?[contact.line]:[]),
    contact?.buttons.length?'1. Tap Email in Gmail to open this draft.':'1. Copy this into an email to the publisher.',
    'Subject · '+subject,
    body,
    sent?'2. Review and send it yourself. The original request is already marked as sent.':
      '2. Review and send it yourself. Then tell me you sent it with\n/requested '+p.ref,
    p.expired?'3. This review expired. Request a new one with\n/refresh '+p.ref:
      '3. If they agree, check the terms with\n/policy '+p.ref,
    'If they refuse, stop discovery for this whole site with\n/declined '+p.ref,
  ].join('\n\n');
  return {...styled(text,[],body,...(contact?[contact.link]:[])),
    ...(contact?.buttons.length?{reply_markup:{inline_keyboard:contact.buttons}}:{})};
}

export function policyGuide(ref:string,target:string,official:boolean) {
  const host=new URL(target).hostname;
  const label='View page on '+host;
  const {contact}=permissionEmail(target);
  const text=[
    'Check the publisher’s terms',label,
    ...(contact?[contact.line]:[]),
    '1. Find the terms or copyright page on '+host+'. Only continue if you’re allowed to check it.',
    '2. Copy the command below. Replace POLICY_URL with the full https link and NAME with the publisher’s name.',
    '/source '+ref+' official POLICY_URL NAME',
    ...(!official?['For a directory, replace “official” with “lead”. Only the organiser’s page can supply facts.']:[]),
    '3. If you have written permission, add its reference at the end, e.g. | GRANT-42. Keep the agreement and personal details private.',
    'Send the completed command. I’ll check the terms before asking for access. Publishing is a separate decision.',
    'Wrong page? Send this command followed by a space and the official announcement link.\n/notice '+ref,
  ].join('\n\n');
  return {...styled(text,[],undefined,{label,url:target},...(contact?[contact.link]:[])),
    ...(contact?.buttons.length?{reply_markup:{inline_keyboard:contact.buttons}}:{})};
}

export function permissionPrompt(ref:string,target:string) {
  const host=new URL(target).hostname;
  const label='Open the page on '+host;
  const {contact}=permissionEmail(target);
  const text=[
    'Permission needed',label,
    ...(contact?[contact.line]:[]),
    contact?.buttons.length?
      '1. Tap Email in Gmail to request automatic checks of this page.\n2. Review and send the email yourself.':
      '1. Tap Draft request to ask about automatic checks.\n2. Review and send the email yourself.',
    'Already have permission? Tap Check terms.',
    contact?.buttons.length?'After sending, tell me with\n/requested '+ref:'Reference · '+ref,
  ].join('\n\n');
  const suffix='.'+ref+'.'+sha(target).slice(0,16);
  return {...styled(text,[],undefined,{label,url:target},...(contact?[contact.link]:[])),...quiet,
    reply_markup:{inline_keyboard:[
      ...(contact?.buttons??[]),
      [{text:'Draft request',callback_data:'help.draft'+suffix},
       {text:'Check terms',callback_data:'help.policy'+suffix}],
    ]}};
}

function permissionSteps(p:Permission) {
  return p.expired ? styled('This review expired.\n\nTo request a new review, send\n/refresh '+p.ref) :
    policyGuide(p.ref,p.url,false);
}

async function queue(rpc:Rpc,p_chat_hash:string,p_ref:string|null) {
  const rows=await rpc('research_permission_queue',{p_chat_hash,p_ref}) as Permission[]|null;
  return Array.isArray(rows) && rows.length<=5 && rows.every(validPermission)?rows:null;
}

// These buttons only display instructions. Resolve the current URL from the
// owner's queue again so a stale button can never preview a replacement page.
export async function permissionPreview(action:string,ref:string,tag:string,cfg:Settings,rpc:Rpc,send:Telegram) {
  const rows=await queue(rpc,sha(cfg.admin),ref);
  const p=rows?.length===1?rows[0]:null;
  const response=!p || p.ref!==ref || sha(p.url).slice(0,16)!==tag ? styled(missing) :
    action==='draft' ? draft(p) : permissionSteps(p);
  await send('sendMessage',{chat_id:cfg.admin,...response,...quiet});
}

function reviewList(rows:Permission[]) {
  if(!rows.length) return 'No pending source reviews.';
  const items=rows.map((p,i)=>{
    const state=(p.follow_up?'follow-up due':p.state==='requested'?'awaiting reply':'needs permission')+
      (p.expired?' · expired':'');
    return (i+1)+'. '+p.host+' · '+state+'\n/'+(p.expired && p.state!=='requested'?'refresh':'draft')+' '+p.ref;
  });
  return ['Source reviews','Copy a command below and send it here. Nothing goes to a publisher.',...items,
    'Draft prepares an email. Refresh requests a new review.'].join('\n\n');
}

async function status(rpc:Rpc,p_chat_hash:string,origin:string,env?:(name:string)=>string) {
  const s=await rpc('research_intake_status',{p_chat_hash}) as Record<string,unknown>|null;
  const counts=['queued_today','prompts_today','blocked','waiting','held','failed','requested','follow_up'];
  if(!s || typeof s.enabled!=='boolean' || typeof s.healthy!=='boolean' ||
    counts.some(k=>typeof s[k]!=='number' || !Number.isSafeInteger(s[k]) || s[k]<0) ||
    !(s.last_run===null || (typeof s.last_run==='string' && Number.isFinite(Date.parse(s.last_run)))))
    return 'Discovery status unavailable. Check the staging scheduler.';
  const search=searchConfiguration(env);
  const time=s.last_run ? new Date(s.last_run).toLocaleString('en-GB',{timeZone:'Africa/Lagos'})+' WAT' : 'No run yet';
  return [
    'Discovery intake · '+(!s.enabled?'paused':s.healthy?'running':'needs attention'),
    'Last check · '+time,
    'Today · '+s.queued_today+'/10 queued, including '+s.prompts_today+'/2 source prompts',
    'Waiting · '+s.waiting+' with rights, '+s.blocked+' without rights',
    'Held · '+s.held+' · Failed deliveries · '+s.failed,
    'Permission requests · '+s.requested+' outstanding, '+s.follow_up+' due for follow-up',
    'Backup search configured · '+search.scheduled+' · /find '+(search.lookup?'on':'off'),
    ...(typeof s.hackathons==='number' && Number.isSafeInteger(s.hackathons) && s.hackathons>=0 ?
      ['Hack Club Hackathons · '+s.hackathons+' for staff review · https://hackathons.hackclub.com/',origin+'/admin?queue=hackathons'] : []),
    '', 'Source reviews', '/permissions', 'Listing decisions', '/status',
  ].join('\n');
}

// Called only from the authenticated, private owner-message handler.
export async function permissionCommand(message:OwnerMessage,cfg:Settings,rpc:Rpc,send:Telegram,env?:(name:string)=>string) {
  const input=message.text.trim();
  if(!/^\/(?:pipeline|permissions|policy|draft|requested|declined|refresh)\b/.test(input)) return false;
  const p_chat_hash=sha(cfg.admin);
  async function reply() {
    if(input==='/pipeline') return status(rpc,p_chat_hash,cfg.origin,env);
    const command=/^\/(policy|draft|requested|declined|refresh) ([0-9a-f]{8})$/.exec(input);
    if(!command && input!=='/permissions') return usage;
    const rows=await queue(rpc,p_chat_hash,command?.[2]??null);
    if(!rows) return 'Source queue unavailable.';
    if(!command) return reviewList(rows);
    const [,action,p_ref]=command;
    const matches=rows.filter(p=>p.ref===p_ref);
    if(matches.length!==1) return missing;
    const p=matches[0];
    if(action==='policy') return permissionSteps(p);
    if(action==='refresh') {
      if(!p.expired) return 'This review is still active.';
      return await rpc('refresh_research_permission',{p_chat_hash,p_ref,p_update:message.updateId})===true
        ? 'New review queued. This grants no permission.' : 'Unable to renew. Check /pipeline for daily limits.';
    }
    if(action==='draft' && p.state==='requested') return draft(p);
    if(await rpc('track_research_permission',{p_chat_hash,p_ref,p_state:action})!==true) return missing;
    if(action==='draft') return draft(p);
    return action==='declined'?'Declined. Future discovery for this host is suppressed.':
      'Request recorded · No access granted.\n\nIf the publisher agrees, check the terms with\n/'+(p.expired?'refresh':'policy')+' '+p.ref+'\n\nI’ll remind you after seven days if it’s still pending.';
  }
  const result=await reply();
  await send('sendMessage',{chat_id:cfg.admin,...(typeof result==='string'?styled(result):result),...quiet});
  return true;
}
