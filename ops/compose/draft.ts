import {nlngEnquiry,permissionEmail} from '../../supabase/functions/automation/contacts.ts';

export function draftFromHash(hash:string) {
  if(hash==='#nlng') return nlngEnquiry();
  const parts=/^#(permission|follow-up)=([^&]+)$/.exec(hash);
  if(!parts || hash.length>1100) return;
  let target:string;
  try {target=decodeURIComponent(parts[2]);} catch {return;}
  if(!URL.canParse(target)) return;
  const contact=permissionEmail(target,parts[1]==='follow-up').contact;
  if(contact && new URL(contact.buttons[0][0].url).hash===hash) return contact;
}

export function mailto(draft:Pick<ReturnType<typeof nlngEnquiry>,'to'|'subject'|'body'>) {
  const body=encodeURIComponent(draft.body.replace(/\r?\n/g,'\r\n'));
  return 'mailto:'+draft.to+'?subject='+encodeURIComponent(draft.subject)+'&body='+body;
}
