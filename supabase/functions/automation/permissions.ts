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
const usage='Use /permissions, then /draft, /requested, /declined or /refresh followed by the eight-character reference. Declining suppresses future discovery for that host. Nothing is sent to publishers.';
const missing='Source unavailable or already handled. Check /permissions.';
function draft(p:Permission) {
  return [
    p.state==='requested'?'Follow-up draft · not sent':'Permission draft · not sent',
    'Subject · Permission to list opportunities from '+p.host,
    p.state==='requested'?'Hello, I’m following up on my request for GrantBase.':'Hello, I’m contacting you on behalf of GrantBase. We help Nigerian students find verified opportunities.',
    'May we automatically check the following public page for up to 30 days, keep short excerpts privately to verify facts, and publish original summaries with credit and a link to your notice, including on a commercial site?',
    p.url,
    'Please confirm the permitted paths, frequency, attribution, retention limits and expiry in writing. We won’t reproduce your images or articles. Thank you.',
    '',
    'For you · '+(p.state==='requested'?'Already marked requested.':'After sending it yourself, use /requested '+p.ref)+
      ' A reply still needs a source review. Use /declined '+p.ref+' if refused.',
  ].join('\n');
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
    '/permissions for source reviews · /status for listing decisions',
  ].join('\n');
}

// Called only from the authenticated, private owner-message handler.
export async function permissionCommand(message:OwnerMessage,cfg:Settings,rpc:Rpc,send:Telegram,env?:(name:string)=>string) {
  const input=message.text.trim();
  if(!/^\/(?:pipeline|permissions|draft|requested|declined|refresh)\b/.test(input)) return false;
  const p_chat_hash=sha(cfg.admin);
  async function reply() {
    if(input==='/pipeline') return status(rpc,p_chat_hash,cfg.origin,env);
    const command=/^\/(draft|requested|declined|refresh) ([0-9a-f]{8})$/.exec(input);
    if(!command && input!=='/permissions') return usage;
    const queue=await rpc('research_permission_queue',{p_chat_hash,p_ref:command?.[2]??null}) as Permission[]|null;
    if(!Array.isArray(queue) || queue.length>5 || !queue.every(validPermission)) return 'Source queue unavailable.';
    if(!command) return queue.length ? ['Source reviews',...queue.map(p=>
      p.ref+' · '+p.host+' · '+(p.follow_up?'follow-up due':p.state)+(p.expired?' · expired':'')+
      '\n/'+(p.expired?'refresh':'draft')+' '+p.ref),usage].join('\n\n') : 'No pending source reviews.';
    const [,action,p_ref]=command;
    const matches=queue.filter(p=>p.ref===p_ref);
    if(matches.length!==1) return missing;
    const p=matches[0];
    if(action==='refresh') {
      if(!p.expired) return 'This review is still active.';
      return await rpc('refresh_research_permission',{p_chat_hash,p_ref,p_update:message.updateId})===true
        ? 'New review queued. This grants no permission.' : 'Unable to renew. Check /pipeline for daily limits.';
    }
    if(action==='draft' && p.state==='requested') return draft(p);
    if(await rpc('track_research_permission',{p_chat_hash,p_ref,p_state:action})!==true) return missing;
    if(action==='draft') return draft(p);
    return action==='declined'?'Declined. Future discovery for this host is suppressed.':
      'Marked as sent by you. Check /permissions in seven days for follow-up. No access granted.';
  }
  await send('sendMessage',{chat_id:cfg.admin,text:await reply(),link_preview_options:{is_disabled:true}});
  return true;
}
