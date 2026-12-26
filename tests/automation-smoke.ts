// Run the actual Edge entry point offline. Deno is deliberately denied network access.
import assert from 'node:assert/strict';
import { nonce,sha } from '../supabase/functions/automation/telegram.ts';
const base='https://fixture.supabase.co';
const admin='123456';
const secret=nonce();
const bot='12345:'+nonce();
for (const [k,v] of Object.entries({SUPABASE_URL:base,SUPABASE_SERVICE_ROLE_KEY:nonce(),SCHOLARSHIP_AUTOMATION_ENABLED:'true',
  TELEGRAM_WEBHOOK_SECRET:secret,TELEGRAM_BOT_TOKEN:bot,TELEGRAM_ADMIN_CHAT_ID:admin,SITE_ORIGIN:'https://site.example.org',
  AI_EXTRACTION_ENABLED:'false'})) Deno.env.set(k,v);
let handler!:(r:Request)=>Promise<Response>;
Object.defineProperty(Deno,'serve',{value:(fn:typeof handler)=>{handler=fn;}});
const seen:string[]=[];
let ticket=true;
globalThis.fetch=async(url,init)=>{
  const req=new Request(url,init);
  const args=await req.json();
  const path=new URL(req.url).pathname;
  seen.push(path);
  if(req.url===base+'/rest/v1/rpc/consume_dispatch_ticket') {
    assert.equal(args.p_digest,'scholarship:'+sha('d'.repeat(64)));
    const ok=ticket;ticket=false;return Response.json(ok);
  }
  if(req.url===base+'/rest/v1/rpc/take_scholarship_job') {
    assert.equal(args.p_chat_hash,sha(admin));
    return Response.json({kind:'alert',id:9,lease:'job',payload:'Release overdue'});
  }
  if(req.url==='https://api.telegram.org/bot'+bot+'/sendMessage') {
    assert.equal(args.chat_id,admin);assert.match(args.text,/Release overdue/);
    return Response.json({ok:true,result:{message_id:9}});
  }
  if(req.url===base+'/rest/v1/rpc/finish_scholarship_job') {
    assert.deepEqual(args,{p_id:9,p_lease:'job',p_ok:true});return Response.json(true);
  }
  throw Error('Unexpected request');
};
await import('../supabase/functions/automation/index.ts');
const tick=()=>handler(new Request(base+'/functions/v1/automation/tick',{method:'POST',headers:{Authorization:'Bearer '+'d'.repeat(64)}}));
assert.equal((await handler(new Request(base+'/automation/telegram',{method:'POST'}))).status,403);
assert.equal(seen.length,0);
assert.equal((await tick()).status,200);
assert.equal((await tick()).status,403);
assert.equal(seen.length,5);
console.log('PASS: offline Edge tick, scoped ticket, Telegram alert, completion receipt and replay protection');
