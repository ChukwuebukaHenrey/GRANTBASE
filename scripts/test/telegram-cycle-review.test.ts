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
  const previews:unknown[]=[],refreshes:Record<string,unknown>[]=[];
  const options={preview:null as unknown,reply:{} as unknown,refuse:false,messageId:13,editError:'',expiredAck:false};
  const rpc:Rpc=async(name,args)=>{
    if(name==='consume_dispatch_ticket') return true;
    if(name==='take_scholarship_job') {
      binding=args;
      return {id:17,lease:'lease',kind,payload};
    }
    if(name==='finish_scholarship_job') {receipts.push(args);return true;}
    if(name==='refresh_telegram_review') {refreshes.push(args);return options.preview;}
    if(name==='telegram_review_list') {
      assert.equal(args.p_chat_hash,sha(cfg.admin));
      return {status:'ok',total:17,items:[{id:record.id,title:record.title,status:'approved',prepared:true}]};
    }
    if(name==='review_application_steps') {previews.push(args);return options.preview;}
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
  return {decisions,previews,refreshes,receipts,calls,options,initial,dispatch,trigger,binding:()=>binding};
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
  assert.match(approved.text,/waiting for application instructions/i);
  assert.doesNotMatch(approved.text,/Tap Verified/);
  assert.ok(!buttons(approved).some(b=>b.text.includes('Publish')));
  assert.equal(choose(approved,'Give feedback'),'fb.add.'+record.cycle_id);
  assert.equal(choose(approved,'Reject'),reject);
  const refresh=choose(approved,'Refresh preview');
  assert.equal(refresh,approve);
  assert.deepEqual(h.decisions,[{...binding,p_id:record.id,p_action:'approve'}]);
  h.options.reply={status:'approved',card:{...record,application_guide:stepsGuide}};
  assert.equal((await h.trigger(press(refresh))).status,200);
  const reviewed=h.calls.filter(c=>c.method==='editMessageText').at(-1)!.body;
  const verify=choose(reviewed,'Verified · Publish');
  assert.equal(verify,'G.'+id+'.'+key);
  h.options.reply={status:'published',slug:record.slug,cycle_id:record.cycle_id};
  assert.equal((await h.trigger(press(verify))).status,200);
  assert.deepEqual(h.previews,[]);
  assert.deepEqual(h.decisions,[{...binding,p_id:record.id,p_action:'approve'},
    {...binding,p_id:record.id,p_action:'approve'},{...binding,p_id:record.id,p_action:'verify_steps'}]);
  assert.equal(h.calls.filter(c=>c.method==='answerCallbackQuery').length,3);
  const done=h.calls.filter(c=>c.method==='editMessageText').at(-1)!.body;
  assert.match(done.text,/publish|release|build/i);
  assert.deepEqual(buttons(done).filter(b=>b.callback_data),[{text:'Give feedback',callback_data:'fb.add.'+record.cycle_id}]);
  assert.ok(buttons(done).some(b=>b.url===cfg.origin+'/p/'+record.slug+'/'+record.cycle_id));
});

test('old Verified buttons can replay a published receipt but never present a blocked decision as published',async()=>{
  const h=harness(),m=await h.initial(),old='V'+choose(m,'Approve').slice(1);
  const args={p_id:record.id,p_nonce_hash:sha(old.split('.')[2]),p_chat_hash:sha(cfg.admin)};
  h.options.reply={status:'blocked',reason:'Waiting for application instructions.'};
  assert.equal((await h.trigger(press(old))).status,200);
  assert.deepEqual(h.calls.slice(1).map(c=>c.method),['answerCallbackQuery']);
  assert.match(h.calls.at(-1)!.body.text,/Waiting for application instructions/);
  h.options.reply={status:'published',...record};
  assert.equal((await h.trigger(press(old))).status,200);
  assert.deepEqual(h.previews,[args,args]);
  assert.deepEqual(h.decisions,Array(2).fill({...args,p_action:'verify'}));
  const receipt=h.calls.find(c=>c.method==='editMessageText')!.body;
  assert.match(receipt.text,/Published to staging/);
  assert.equal(choose(receipt,'Give feedback'),'fb.add.'+record.cycle_id);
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

const stepsGuide={
  summary:'Join the beginner course.',route:'Course portal',watchOut:'Check the certificate charge.',
  steps:[
    {text:'Check the course dates.',source:'Opening dates',url:record.official_url},
    {text:'Select the learner registration form.',source:'Registration',url:record.official_url},
  ],
};
test('the owner sees the complete proposed guide before the guide-specific publication tap',async()=>{
  const h=harness(),initial=await h.initial(),first=choose(initial,'Approve');
  h.options.reply={status:'approved',card:{...record,application_guide:stepsGuide}};
  assert.equal((await h.trigger(press(first))).status,200);
  const final=h.calls.find(c=>c.method==='editMessageText')!.body;
  for (const value of [stepsGuide.route,stepsGuide.watchOut,stepsGuide.summary,'How to apply',
    ...stepsGuide.steps.flatMap((step,i)=>[(i+1)+'. '+step.text,step.source])])
    assert.ok(final.text.includes(value),'Missing preview text '+value);
  assert.equal(choose(final,'Give feedback'),'fb.add.'+record.cycle_id);
  const confirmed=choose(final,'Verified · Publish');
  assert.equal(confirmed,'G'+first.slice(1));
  h.options.reply={status:'published',...record};
  assert.equal((await h.trigger(press(confirmed))).status,200);
  assert.deepEqual(h.previews,[]);
  assert.deepEqual(h.decisions,[{p_id:record.id,p_action:'approve',p_nonce_hash:sha(first.split('.')[2]),p_chat_hash:sha(cfg.admin)},
    {p_id:record.id,p_action:'verify_steps',p_nonce_hash:sha(first.split('.')[2]),p_chat_hash:sha(cfg.admin)}]);
});

test('an old Verified button upgrades in place without publishing or losing feedback',async()=>{
  const h=harness(),m=await h.initial(),old='V'+choose(m,'Approve').slice(1);
  h.options.preview={...record,application_guide:stepsGuide};
  assert.equal((await h.trigger(press(old))).status,200);
  assert.equal(h.decisions.length,0);
  assert.deepEqual(h.previews,[{p_id:record.id,p_nonce_hash:sha(old.split('.')[2]),p_chat_hash:sha(cfg.admin)}]);
  const final=h.calls.find(c=>c.method==='editMessageText')!.body;
  assert.equal(final.message_id,13);
  assert.equal(choose(final,'Verified · Publish'),'G'+old.slice(1));
  assert.equal(choose(final,'Give feedback'),'fb.add.'+record.cycle_id);
  assert.ok(final.text.includes('2. '+stepsGuide.steps[1].text));
});

test('missing, mismatched or unsafe previews never turn an old tap into a publication',async()=>{
  for(const preview of [record,{...record,id:record.cycle_id,application_guide:stepsGuide},
    {...record,application_guide:{...stepsGuide,steps:[stepsGuide.steps[0]]}},
    {...record,application_guide:{...stepsGuide,steps:[stepsGuide.steps[0],{...stepsGuide.steps[1],url:'https://wrong.example.org/'}]}}]) {
    const h=harness(),m=await h.initial();
    h.options.preview=preview;
    assert.equal((await h.trigger(press('V'+choose(m,'Approve').slice(1)))).status,503);
    assert.deepEqual(h.decisions,[]);
    assert.deepEqual(h.calls.map(c=>c.method),['sendMessage']);
  }
});

test('supplemental cited groups appear before publication and malformed groups are rejected',async()=>{
  const item={text:'Gather your records.',source:'Official page',url:record.official_url};
  const guide={...stepsGuide,preparation:[item],documents:[item],beforeFunding:[item]};
  const h=harness(),initial=await h.initial();
  h.options.reply={status:'approved',card:{...record,application_guide:guide}};
  assert.equal((await h.trigger(press(choose(initial,'Approve')))).status,200);
  const text=h.calls.find(c=>c.method==='editMessageText')!.body.text;
  for(const heading of ['Preparation','Documents','Before funding']) assert.ok(text.includes(heading));
  assert.equal(text.match(/Gather your records\. · Official page/g)?.length,3);
  assert.ok(text.indexOf('Before funding')<text.indexOf('Before publishing'));
  for(const bad of [[],[null],[{...item,url:'https://wrong.example.org/'}],[item,{...item,text:'GATHER YOUR RECORDS.'}],Array(5).fill(item)]) {
    const x=harness(),m=await x.initial();
    x.options.preview={...record,application_guide:{...stepsGuide,documents:bad}};
    assert.equal((await x.trigger(press('V'+choose(m,'Approve').slice(1)))).status,503);
    assert.deepEqual(x.decisions,[]);
  }
});

test('the final review links each reference to the exact supporting page, including after emoji',async()=>{
  const label='Reference #3 · eligibility',url='https://learn.example.org/course/eligibility';
  const guide={...stepsGuide,documents:[{text:'Prepare your ID 📄',source:label,url:record.official_url}]};
  const h=harness(), initial=await h.initial();
  h.options.reply={status:'approved',card:{...record,guide_sources:{[label]:url},application_guide:guide}};
  assert.equal((await h.trigger(press(choose(initial,'Approve')))).status,200);
  const card=h.calls.find(c=>c.method==='editMessageText')!.body as Message & {entities:{offset:number;length:number;type:string;url?:string}[]};
  const target=card.entities.find(e=>e.type==='text_link' && e.url===url);
  assert.ok(target);
  assert.equal(card.text.slice(target.offset,target.offset+target.length),label);
  for(const invalid of [{},{[label]:'http://learn.example.org/old'}]) {
    const x=harness(),m=await x.initial();
    x.options.preview={...record,application_guide:guide,guide_sources:invalid};
    assert.equal((await x.trigger(press('V'+choose(m,'Approve').slice(1)))).status,503);
    assert.deepEqual(x.decisions,[]);
  }
});

test('a prepared first card shows the full evidence and Publish now submits one bound decision',async()=>{
  const prepared={...record,application_guide:stepsGuide,verify_org:true};
  const h=harness(prepared), initial=await h.initial();
  assert.ok(initial.text.includes(record.proof));
  for (const {text} of stepsGuide.steps) assert.ok(initial.text.includes(text));
  assert.ok(initial.text.includes(record.org_domain) && initial.text.includes('publishes to staging'));
  assert.ok(!buttons(initial).some(b=>b.text==='Approve'));
  const tap=choose(initial,'Publish now');
  assert.match(tap,/^P\./);
  const stranger=press(tap);
  stranger.callback_query.from.id++;
  assert.equal((await h.trigger(stranger)).status,403);
  assert.equal((await h.trigger(press(tap),nonce())).status,403);
  assert.equal(h.decisions.length,0);
  h.options.reply={status:'published',...record};
  assert.equal((await h.trigger(press(tap))).status,200);
  assert.deepEqual(h.decisions,[{p_id:record.id,p_action:'publish_now',p_chat_hash:sha(cfg.admin),p_nonce_hash:sha(tap.split('.')[2])}]);
  const receipt=h.calls.find(c=>c.method==='editMessageText')!.body;
  assert.ok(buttons(receipt).some(b=>b.url===cfg.origin+'/p/'+record.slug+'/'+record.cycle_id));
  assert.equal(choose(receipt,'Give feedback'),'fb.add.'+record.cycle_id);
});

test('a held review or missing opening proof never offers a shortcut and a blocked tap keeps its review',async()=>{
  for (const extra of [{held:true},{proof:''},{unsafe_evidence:true}]) {
    const card={...record,...extra,application_guide:stepsGuide};
    const initial=await harness(card).initial();
    assert.ok(!buttons(initial).some(b=>/Publish|Approve/.test(b.text)));
    assert.match(initial.text,/Held/);
  }
  const prepared={...record,application_guide:stepsGuide,feedback_open:true};
  const h=harness(prepared), m=await h.initial();
  assert.equal(choose(m,'Open feedback'),'fb.notes.0');
  h.options.reply={status:'blocked',reason:'Resolve open feedback in /feedback before publishing.'};
  assert.equal((await h.trigger(press(choose(m,'Publish now')))).status,200);
  assert.deepEqual(h.calls.slice(1).map(c=>c.method),['answerCallbackQuery']);
  assert.match(h.calls.at(-1)!.body.text,/Resolve open feedback/);
});

test('a refreshed keyboard replaces the old one only after successful Telegram delivery',async()=>{
  for (const valid of [false,true]) {
    const h=harness();
    h.options.messageId=valid?18:0;
    h.options.preview={...record,application_guide:stepsGuide};
    const open=press('reviews.open.'+record.id);
    assert.equal((await h.trigger(open,nonce())).status,403);
    assert.deepEqual(h.refreshes,[]);
    assert.equal((await h.trigger(open)).status,valid?200:503);
    const binding={p_id:record.id,p_chat_hash:sha(cfg.admin)};
    const key=choose(h.calls[0].body,'Publish now').split('.')[2];
    assert.deepEqual(h.refreshes,[{...binding,p_nonce_hash:null},...(valid?[{...binding,p_nonce_hash:sha(key)}]:[])]);
    assert.deepEqual(h.decisions,[]);
  }
});

test('review inbox page controls never issue a replacement or publish',async()=>{
  const h=harness();
  assert.equal((await h.trigger(press('reviews.page.8'))).status,200);
  const menu=h.calls[0].body;
  assert.match(menu.text,/9\. Design for learners/);
  assert.equal(choose(menu,'‹ Back'),'reviews.page.0');
  assert.equal(choose(menu,'Next ›'),'reviews.page.16');
  assert.equal(choose(menu,'Open feedback'),'fb.notes.0');
  assert.equal((await h.trigger(press('reviews.page.-1'))).status,400);
  assert.equal((await h.trigger(press('reviews.open.broken'))).status,400);
  assert.deepEqual([h.refreshes,h.decisions],[[],[]]);
});
