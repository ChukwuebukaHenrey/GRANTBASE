import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { alertEmail } from './lib/alert-email.mjs';
import { STAGING_ORIGIN } from './staging.ts';

// Only a short-lived signed watchdog payload can trigger this relay. Never accept
// recipient, links, HTML or arbitrary text from a request.
export async function stagingAlert(req: Request, db: SupabaseClient, reserveDirect: () => Promise<boolean>, sender?: string, key?: string) {
  const reject = (status=403) => Response.json({ok:false},{status});
  const ok = () => Response.json({ok:true});
  const timestamp = req.headers.get('X-Watchdog-Timestamp') ?? '';
  const signature = req.headers.get('X-Watchdog-Signature') ?? '';
  if (!/^\d{10}$/.test(timestamp) || !/^[a-f0-9]{64}$/.test(signature) ||
      Math.abs(Date.now()/1000-Number(timestamp))>300 || !req.body) return reject();
  if (!sender || !key) return reject(503);
  try {
    const reader=req.body.getReader();
    const bytes=new Uint8Array(4096);
    let n=0;
    while (true) {
      const {value,done}=await reader.read();
      if (done) break;
      if (value.length+n>bytes.length) { await reader.cancel(); return reject(413); }
      bytes.set(value,n);
      n+=value.length;
    }
    const body=new TextDecoder().decode(bytes.subarray(0,n));
    const {data,error}=await db.rpc('reserve_staging_alert',{
      p_timestamp:Number(timestamp),p_signature:signature,p_body:body,p_sender:sender
    });
    if (error || data==='busy') return reject(503);
    if (data==='accepted') return ok();
    if (data!=='send') return reject();
    const event=JSON.parse(body);
    if (event.source!=='grantbase-staging-watchdog' || !['degraded','recovered','test'].includes(event.event) ||
        new Date(event.checkedAt).toISOString()!==event.checkedAt ||
        !event.checks || Object.keys(event.checks).some(x=>!['discover','catalogue','dispatcher'].includes(x))) return reject();
    // Derive the provider key from the authenticated event ID, never an unsigned header.
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(event.id)));
    const hex = Array.from(hash.subarray(0,16), x=>x.toString(16).padStart(2,'0')).join('');
    const variant=((hash[8]&0x3f)|0x80).toString(16);
    const delivery = [hex.slice(0,8),hex.slice(8,12),'4'+hex.slice(13,16),variant+hex.slice(18,20),hex.slice(20)].join('-');
    const message=alertEmail(event.event,event,STAGING_ORIGIN+'/email/grantbase.png',event.incident);
    if (!await reserveDirect()) return reject(503);
    const result=await fetch('https://api.brevo.com/v3/smtp/email',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(4500),
      headers:{'api-key':key,'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({sender:{name:'GrantBase Watchdog',email:sender},to:[{email:sender}],...message,
        headers:{idempotencyKey:delivery},tags:['grantbase-staging-watchdog']})
    });
    if (!result.ok && !(result.status===400 && (await result.json()).code==='duplicate_parameter')) return reject(502);
    await db.rpc('complete_staging_alert',{p_id:event.id});
    return ok();
  } catch { return reject(503); }
}
