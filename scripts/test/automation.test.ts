import { test } from 'node:test';
import assert from 'node:assert/strict';
import { automation, database, hints } from '../../supabase/functions/automation/handler.ts';
import { card, callback, nonce, sha, validSettings, type Rpc, type Telegram } from '../../supabase/functions/automation/telegram.ts';

const admin=45678,bot=12345;
const cfg={enabled:true,origin:'https://grantbase.example.org',admin:String(admin),token:bot+':'+nonce(),secret:nonce()};
const row={id:'55555555-1111-4411-8000-555555555555',status:'pending',candidate:{
  title:'Example Scholarship',url:'https://fund.org.ng/scholarship',organiser:'Study Fund',fee_required:false,
  eligibility:'Open to Nigerians.',funding:'Full tuition',deadline_on:'2029-01-01'}};
const key=nonce();
const buttons=card(row,key,cfg).reply_markup.inline_keyboard[1];
const press=(data:string)=>({callback_query:{id:'cb1',from:{id:admin,is_bot:false},data,
  message:{message_id:91,chat:{id:admin,type:'private'},from:{id:bot,is_bot:true}}}});
const path='https://test.invalid/automation/';
const update=(body:unknown,secret=cfg.secret)=>new Request(path+'telegram',{method:'POST',headers:{
  'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':secret},body:JSON.stringify(body)});
const tick=()=>new Request(path+'tick',{method:'POST',headers:{Authorization:'Bearer '+'a'.repeat(64)}});
const data=(index:number)=>(buttons[index] as {callback_data:string}).callback_data;
const muted:Telegram=async()=>true;

test('only a private callback from the one configured administrator and bot can reach the database',async()=>{
  const calls:string[]=[];
  const rpc:Rpc=async name=>{calls.push(name);return {status:'published'};};
  const u=()=>press(data(0));
  const results=[update(u(),''),update(u(),nonce())];
  for(const change of [(q:ReturnType<typeof u>['callback_query'])=>{q.from.id++;},q=>{q.message.chat.id++;},
    q=>{q.message.chat.type='group';},q=>{q.message.from.id++;},q=>{q.from.is_bot=true;}] as ((q:ReturnType<typeof u>['callback_query'])=>void)[]){
    const item=u();change(item.callback_query);results.push(update(item));
  }
  for(const req of results) assert.equal((await callback(req,cfg,rpc,muted)).status,403);
  assert.equal((await callback(update(press('approve:any')),cfg,rpc,muted)).status,400);
  assert.equal((await callback(update({long:'s'.repeat(32769)}),cfg,rpc,muted)).status,403);
  assert.equal((await callback(update(u()),{...cfg,admin:'-100'},rpc,muted)).status,503);
  assert.equal((await callback(new Request(path+'telegram'),cfg,rpc,muted)).status,405);
  assert.deepEqual(calls,[]);
  assert.equal(validSettings({...cfg,secret:'too-short'}),false);
});

test('approval uses compact one-use capability and tolerates expired Telegram acknowledgements',async()=>{
  assert.ok(Buffer.byteLength(data(0))<=64);
  const writes:unknown[]=[];
  const req=update(press(data(0)));
  const res=await callback(req,cfg,async (name,args)=>{writes.push([name,args]);return {status:'published'};},
    async()=>{throw Error('old message');});
  assert.equal(res.status,200);
  assert.deepEqual(writes,[['decide_scholarship',{p_chat_hash:sha(cfg.admin),p_nonce_hash:sha(key),p_id:row.id,
    p_action:'approve',p_reason:null}]]);
  assert.equal((await callback(update(press(data(0))),cfg,async()=>{throw Error('DB offline');},muted)).status,503);
});

test('manual cards do not offer approval and rejection requires an explicit reason',async()=>{
  const manual=card({...row,status:'review'},key,cfg);
  assert.doesNotMatch(JSON.stringify(manual),/"Approve"/);
  const writes:unknown[]=[];let reason='';
  const rpc:Rpc=async(_name,args)=>{writes.push(args);return {status:'rejected'};};
  const choose:Telegram=async(method,args)=>{
    if(method==='editMessageReplyMarkup') reason=(args.reply_markup as {inline_keyboard:{callback_data:string}[][]}).inline_keyboard[0][1].callback_data;
    return true;
  };
  assert.equal((await callback(update(press(data(1))),cfg,rpc,choose)).status,200);
  assert.deepEqual(writes,[]);assert.ok(reason.startsWith('d.'));
  assert.equal((await callback(update(press(reason)),cfg,rpc,muted)).status,200);
  assert.deepEqual(writes,[{p_id:row.id,p_chat_hash:sha(cfg.admin),p_nonce_hash:sha(key),p_action:'reject',p_reason:'duplicate'}]);
});

test('scoped scheduler ticket cannot be reused and a refused Telegram send gets a negative receipt',async()=>{
  const attempts:unknown[]=[];let valid=true;let sends=0;
  const rpc:Rpc=async(name,args)=>{
    if(name==='consume_dispatch_ticket'){assert.equal(args.p_digest,'scholarship:'+sha('a'.repeat(64)));const ok=valid;valid=false;return ok;}
    if(name==='take_scholarship_job')return {id:3,kind:'card',payload:row,lease:'lease'};
    if(name==='finish_scholarship_job'){attempts.push(args);return true;}
    throw Error('Unexpected RPC');
  };
  const busy:typeof fetch=async()=>{sends++;return Response.json({ok:false},{status:429});};
  assert.equal((await automation(tick(),cfg,rpc,busy)).status,503);
  assert.equal((await automation(tick(),cfg,rpc,busy)).status,403);
  assert.deepEqual(attempts,[{p_id:3,p_lease:'lease',p_ok:false}]);assert.equal(sends,1);
  assert.equal((await automation(tick(),{...cfg,enabled:false},rpc,busy)).status,503);
});

test('alert has no provider or database details and a missing completion receipt fails the tick',async()=>{
  const bodies:string[]=[];
  const rpc:Rpc=async(name)=>name==='consume_dispatch_ticket'?true:name==='take_scholarship_job'?
    {id:5,lease:'l',kind:'alert',payload:'Release failed'}:false;
  const res=await automation(tick(),cfg,rpc,async(_url,options)=>{
    bodies.push(String(options?.body));return Response.json({ok:true,result:{}});
  });
  assert.equal(res.status,503);assert.equal(bodies.length,1);
  assert.match(bodies[0],/Release failed/);assert.ok(!bodies[0].includes(cfg.secret));
  assert.ok(!bodies[0].includes(cfg.token));
});

test('model is optional, metered before fetch and fails to manual review on a rate limit',async()=>{
  const ai={account:'1'.repeat(32),token:nonce()};let calls=0;
  const fetcher:typeof fetch=async()=>{calls++;return new Response(null,{status:429});};
  assert.equal(await hints(undefined,async()=>true,fetcher)('example'),null);
  assert.equal(await hints(ai,async()=>false,fetcher)('example'),null);
  assert.equal(calls,0);
  assert.equal(await hints(ai,async()=>true,fetcher)('example'),null);
  assert.equal(calls,1);
  const suggestion=await hints(ai,async()=>true,async()=>Response.json({success:true,result:{response:'{"fee":null}'}}))('example');
  assert.equal(suggestion,'{"fee":null}');
});

test('service credentials only go to the configured Supabase REST endpoint and never follow redirects',async()=>{
  const seen:unknown[]=[];
  const stub:typeof fetch=async(url,init)=>{seen.push([url,init?.redirect]);return Response.json(true);};
  const key=nonce();
  await assert.rejects(database('https://example.org',key,stub)('test',{}));
  assert.equal(await database('https://testproject.supabase.co',key,stub)('ok',{}),true);
  assert.deepEqual(seen,[['https://testproject.supabase.co/rest/v1/rpc/ok','error']]);
});
