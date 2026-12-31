import assert from 'node:assert/strict';
import {test} from 'node:test';
import {automation} from '../../supabase/functions/automation/handler.ts';
import {nonce,sha,type Rpc} from '../../supabase/functions/automation/telegram.ts';

const admin=45678,bot=12345;
const cfg={enabled:true,origin:'https://grantbase.example.org',admin:String(admin),token:bot+':'+nonce(),secret:nonce()};
const endpoint='https://test.invalid/automation/';
const record={
  id:'55555555-1111-4411-8000-555555555555',slug:'test-course',title:'Design for learners',
  cycle_id:'66666666-1111-4411-8000-555555555555',verify_org:false,org_domain:'learn.example.org',
  organisation:'Study Fund',official_url:'https://learn.example.org/course/intro',
  proof_url:'https://learn.example.org/course/intro#enrol',apply_url:'https://learn.example.org/register',
  proof:'Applications open',summary:'Training for Nigerian students.',deadline:'Closing date not listed',
  open_when_checked:true,held:false,fee_note:null,fee_required:null,prompt:'Confirm the certificate charge.',
};
type Button={text:string;url?:string;callback_data?:string};
type Message={text:string;chat_id:string;message_id?:number;reply_markup?:{inline_keyboard:Button[][]};
  disable_notification?:boolean;link_preview_options?:{is_disabled:boolean}};
const buttons=(m:Message)=>m.reply_markup?.inline_keyboard.flat()??[];
function choose(m:Message,label:string) {
  const data=buttons(m).find(b=>b.text===label)?.callback_data;
  assert.ok(data && Buffer.byteLength(data)<=64,'Missing or invalid Telegram button '+label);
  return data;
}
function press(data:string) {
  return {callback_query:{id:'cb',data,from:{id:admin,is_bot:false},
    message:{message_id:13,chat:{id:admin,type:'private'},from:{id:bot,is_bot:true}}}};
}
function harness(payload:typeof record=record,kind:'review'|'live_notice'='review') {
  const calls:{method:string;body:Message}[]=[],receipts:unknown[]=[],decisions:unknown[]=[];
  let binding:unknown;
  const options={reply:{} as unknown,refuse:false,messageId:13,editError:'',expiredAck:false};
  const rpc:Rpc=async(name,args)=>{
    if(name==='consume_dispatch_ticket') return true;
    if(name==='take_scholarship_job') {
      binding=args;
      return {id:17,lease:'lease',kind,payload};
    }
    if(name==='finish_scholarship_job') {receipts.push(args);return true;}
    if(name==='decide_cycle_review') {decisions.push(args);return options.reply;}
    throw Error('Unexpected RPC '+name);
  };
  const telegram:typeof fetch=async(url,init)=>{
    const method=String(url).split('/').at(-1)!;
    assert.equal(url,'https://api.telegram.org/bot'+cfg.token+'/'+method);
    calls.push({method,body:JSON.parse(String(init?.body))});
    if(method==='editMessageText' && options.editError)
      return Response.json({ok:false,error_code:400,description:options.editError},{status:400});
    if(method==='answerCallbackQuery' && options.expiredAck) return Response.json({ok:false,error_code:400,
      description:'Bad Request: query is too old and response timeout expired or query ID is invalid'},{status:400});
    return options.refuse?Response.json({ok:false},{status:429}):Response.json({ok:true,result:{message_id:options.messageId}});
  };
  const dispatch=()=>automation(new Request(endpoint+'tick',{method:'POST',
    headers:{Authorization:'Bearer '+'a'.repeat(64)}}),cfg,rpc,telegram);
  const trigger=(body:ReturnType<typeof press>,secret=cfg.secret)=>automation(new Request(endpoint+'telegram',{
    method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':secret},
    body:JSON.stringify(body)}),cfg,rpc,telegram);
  async function initial() {
    assert.equal((await dispatch()).status,200);
    assert.deepEqual(calls.map(c=>c.method),['sendMessage']);
    return calls[0].body;
  }
  return {decisions,receipts,calls,options,initial,dispatch,trigger,binding:()=>binding};
}

test('each private review opens its own official page and requires a second explicit publication decision',async()=>{
  const h=harness(),m=await h.initial();
  assert.equal(m.chat_id,cfg.admin);
  assert.equal(m.disable_notification,true);
  assert.equal(m.link_preview_options?.is_disabled,true);
  assert.ok(m.text.includes(record.prompt) && m.text.includes(record.title));
  assert.match(m.text,/unknown|not stated|unconfirmed/i);
  assert.doesNotMatch(m.text,/free to apply/i);
  assert.equal(buttons(m).find(b=>b.text==='Official page')?.url,record.official_url);
  assert.ok(!buttons(m).some(b=>b.text.includes('Publish')));
  assert.deepEqual(h.receipts,[{p_id:17,p_lease:'lease',p_ok:true}]);
  const approve=choose(m,'Approve'),reject=choose(m,'Reject');
  const [action,id,key]=approve.split('.');
  assert.equal(action,'A');
  assert.equal(reject,'R.'+id+'.'+key);
  const binding={p_chat_hash:sha(cfg.admin),p_nonce_hash:sha(key)};
  assert.deepEqual(h.binding(),binding);
  h.options.reply={status:'approved',card:record};
  assert.equal((await h.trigger(press(approve))).status,200);
  const approved=h.calls.find(c=>c.method==='editMessageText')?.body;
  assert.ok(approved);
  assert.equal(approved.message_id,13);
  const verify=choose(approved,'Verified · Publish');
  assert.equal(verify,'V.'+id+'.'+key);
  assert.deepEqual(h.decisions,[{...binding,p_id:record.id,p_action:'approve'}]);
  h.options.reply={status:'published',slug:record.slug,cycle_id:record.cycle_id};
  assert.equal((await h.trigger(press(verify))).status,200);
  assert.deepEqual(h.decisions,[{...binding,p_id:record.id,p_action:'approve'},
    {...binding,p_id:record.id,p_action:'verify'}]);
  assert.equal(h.calls.filter(c=>c.method==='answerCallbackQuery').length,2);
  const done=h.calls.filter(c=>c.method==='editMessageText').at(-1)!.body;
  assert.match(done.text,/publish|release|build/i);
  assert.deepEqual(buttons(done).filter(b=>b.callback_data),[{text:'Give feedback',callback_data:'fb.add.'+record.cycle_id}]);
  assert.ok(buttons(done).some(b=>b.url===cfg.origin+'/p/'+record.slug+'/'+record.cycle_id));
});

test('rejection is bound to the second listing, and stale and forbidden presses cannot report a publication',async()=>{
  const second={...record,id:'00000000-1111-4111-8000-000000000001',official_url:'https://learn.example.org/course/art'};
  const h=harness(second),m=await h.initial();
  assert.equal(buttons(m).find(b=>b.text==='Official page')?.url,second.official_url);
  const reject=choose(m,'Reject');
  h.options.reply={status:'rejected',cycle_id:record.cycle_id};
  assert.equal((await h.trigger(press(reject))).status,200);
  assert.deepEqual(h.decisions,[{p_action:'reject',p_id:second.id,p_chat_hash:sha(cfg.admin),p_nonce_hash:sha(reject.split('.')[2])}]);
  const rejected=h.calls.find(c=>c.method==='editMessageText')?.body;
  assert.ok(rejected && /reject/i.test(rejected.text));
  assert.deepEqual(buttons(rejected).filter(b=>b.callback_data),[{text:'Give feedback',callback_data:'fb.add.'+record.cycle_id}]);
  for (const status of ['stale','blocked','forbidden']) {
    const before=h.calls.length;
    h.options.reply={status,reason:'Check the cutoff'};
    assert.equal((await h.trigger(press(choose(m,'Approve')))).status,200);
    const changed=h.calls.slice(before);
    assert.ok(changed.some(c=>c.method==='answerCallbackQuery'));
    for(const c of changed) {
      assert.doesNotMatch(c.body.text??'',/published|live on staging/i);
      assert.ok(!buttons(c.body).some(b=>b.text.includes('Publish')));
    }
  }
});

test('verification is restricted to the paired private owner, webhook and originating bot',async()=>{
  const h=harness(),m=await h.initial();
  const action=choose(m,'Approve');
  const owner=press(action),other=press(action),group=press(action),wrongBot=press(action);
  other.callback_query.from.id++;
  other.callback_query.message.chat.id++;
  group.callback_query.message.chat.type='group';
  wrongBot.callback_query.message.from.id++;
  for (const bad of [other,group,wrongBot]) assert.equal((await h.trigger(bad)).status,403);
  assert.equal((await h.trigger(owner,nonce())).status,403);
  assert.equal((await h.trigger(press(action.slice(0,-1)))).status,400);
  assert.deepEqual(h.decisions,[]);
  assert.equal(h.calls.length,1);
  h.options.reply={status:'unrecognised'};
  assert.equal((await h.trigger(owner)).status,503);
});

test('refused sends and invalid official links produce a retryable failure receipt',async()=>{
  for (const url of [record.official_url,'http://learn.example.org/course','https://not-official@learn.example.org/']) {
    const h=harness({...record,official_url:url});
    h.options.refuse=url===record.official_url;
    assert.equal((await h.dispatch()).status,503);
    assert.deepEqual(h.receipts,[{p_id:17,p_lease:'lease',p_ok:false}]);
    assert.equal(h.calls.length,h.options.refuse?1:0);
  }
});

test('already published notices offer the two direct links and never a second set of decisions',async()=>{
  const h=harness(record,'live_notice'),notice=await h.initial();
  assert.equal(notice.disable_notification,true);
  assert.ok(notice.text.includes(record.title));
  assert.deepEqual(buttons(notice).filter(b=>b.url).map(b=>b.url),[record.official_url,cfg.origin+'/p/'+record.slug+'/'+record.cycle_id]);
  assert.deepEqual(buttons(notice).filter(b=>b.callback_data),[{text:'Give feedback',callback_data:'fb.add.'+record.cycle_id}]);
  assert.deepEqual(h.decisions,[]);
});

test('Telegram acceptance needs a real message ID, and replay treats only unchanged edits as successful',async()=>{
  for(const kind of ['review','live_notice'] as const) {
    const h=harness(record,kind);
    h.options.messageId=0;
    assert.equal((await h.dispatch()).status,503);
    assert.deepEqual(h.receipts,[{p_id:17,p_lease:'lease',p_ok:false}]);
  }
  const h=harness(),m=await h.initial();
  const tap=press(choose(m,'Approve'));
  h.options.reply={status:'approved',card:record};
  h.options.expiredAck=true;
  h.options.editError='Bad Request: message is not modified';
  assert.equal((await h.trigger(tap)).status,200);
  h.options.editError='Bad Request: message to edit not found';
  assert.equal((await h.trigger(tap)).status,503);
});

test('an expired Telegram spinner cannot cause endless retries of a refused decision',async()=>{
  const h=harness(),tap=press(choose(await h.initial(),'Approve'));
  h.options.expiredAck=true;
  for (const status of ['stale','forbidden','blocked']) {
    h.options.reply={status};
    assert.equal((await h.trigger(tap)).status,200);
  }
  assert.deepEqual(h.calls.slice(1).map(c=>c.method),Array(3).fill('answerCallbackQuery'));
});
