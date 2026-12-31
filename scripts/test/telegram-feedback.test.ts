import assert from 'node:assert/strict';
import {test} from 'node:test';
import {automation} from '../../supabase/functions/automation/handler.ts';
import {button, nonce, sha, type Rpc} from '../../supabase/functions/automation/telegram.ts';

const cfg={enabled:true,admin:'43210',token:'54321:'+nonce(),secret:nonce(),origin:'https://grantbase.example.org'};
const chat={id:43210,type:'private'},owner={id:chat.id,is_bot:false},bot={id:54321,is_bot:true};
const cycle='66666666-1111-4411-8000-555555555555', review='77777777-1111-4411-8000-555555555555';
const item={cycle_id:cycle,title:'Student funding 🌱',official_url:'https://fund.example.org/student',open_count:1};
const note={...item,id:'22222222-1111-4411-8000-555555555555',topic:'broken',note:'Form returns 404',suggested_type:null,created_at:'2026-12-31T15:32:00Z'};
type Button={text:string;callback_data?:string;url?:string};
type Message={chat_id:string;text:string;disable_notification?:boolean;entities?:{type:string;offset:number;length:number;url?:string}[];
  reply_markup?:{inline_keyboard?:Button[][];force_reply?:boolean};link_preview_options?:{is_disabled:boolean}};
const buttons=(m:Message)=>m.reply_markup?.inline_keyboard?.flat()??[];
const parent={message_id:19,chat,from:bot,text:'GrantBase · Review\n'+item.title+'\nStudent Fund'};
const press=(data:string)=>({callback_query:{id:'cb',from:owner,message:parent,data}});
const say=(text:string,reply_to_message?:unknown)=>({update_id:1001,message:{chat,from:owner,message_id:20,
  date:Math.floor(Date.now()/1000),text,reply_to_message}});

function harness() {
  const messages:Message[]=[],calls:{name:string;args:Record<string,unknown>}[]=[];
  const options={state:'saved',count:1,messageId:21,refuse:'',cycleStatus:'published'};
  const rpc:Rpc=async(name,args)=>{
    calls.push({name,args});
    if(name==='consume_dispatch_ticket' || name==='finish_scholarship_job') return true;
    assert.equal(args.p_chat_hash,sha(cfg.admin));
    if(name==='take_scholarship_job') return {id:11,lease:'feedback-lease',kind:'feedback_menu',payload:null};
    if(name==='telegram_intake_status') return [];
    if(name==='listing_feedback_targets') return {status:'ok',items:[{...item,cycle_status:options.cycleStatus}],total:options.count};
    if(name==='save_listing_feedback') return {status:options.state,id:note.id,...item};
    if(name==='listing_feedback_queue') return {status:'ok',items:[note],total:1};
    if(name==='resolve_listing_feedback') return {status:'resolved',id:note.id,...item,open_count:0};
    throw Error('Unexpected RPC '+name);
  };
  const fetcher:typeof fetch=async(url,init)=>{
    const method=String(url).split('/').at(-1);
    assert.equal(url,'https://api.telegram.org/bot'+cfg.token+'/'+method);
    assert.ok(['answerCallbackQuery','sendMessage','editMessageText','editMessageReplyMarkup'].includes(method!));
    if(method===options.refuse) return Response.json({ok:false},{status:429});
    const payload:Message=JSON.parse(String(init?.body));
    if(method!=='answerCallbackQuery') {
      assert.equal(payload.chat_id,cfg.admin);
      for(const b of buttons(payload)) if(b.callback_data) assert.ok(Buffer.byteLength(b.callback_data)<=64);
      messages.push(payload);
    }
    return Response.json({ok:true,result:method==='sendMessage'?{message_id:options.messageId}:true});
  };
  const run=(body:unknown,secret=cfg.secret)=>automation(new Request(cfg.origin+'/automation/telegram',{method:'POST',
    headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':secret},
    body:JSON.stringify(body)}),cfg,rpc,fetcher);
  const tick=()=>automation(new Request(cfg.origin+'/automation/tick',{method:'POST',
    headers:{Authorization:'Bearer '+'f'.repeat(64)}}),cfg,rpc,fetcher);
  return {run,calls,messages,options,tick};
}

test('the private picker opens a targeted reply box and saves the answer against its exact cycle',async()=>{
  const h=harness();
  assert.equal((await h.run(say('/feedback'))).status,200);
  assert.ok(buttons(h.messages[0]).some(b=>b.callback_data==='fb.add.'+cycle));
  assert.equal((await h.run(press('fb.add.'+cycle))).status,200);
  const prompt=h.messages.at(-1)!;
  assert.equal(prompt.reply_markup?.force_reply,true);
  assert.ok(prompt.text.includes(item.title));
  assert.ok(prompt.entities?.some(e=>e.type==='text_link' && e.url===item.official_url && prompt.text.slice(e.offset,e.offset+e.length).trim()));
  assert.ok(prompt.entities?.some(e=>e.type==='text_link' && e.url===cfg.origin+'/admin?cycle='+cycle));
  const reply=say('Move to grants',{...parent,message_id:21,text:prompt.text,entities:prompt.entities});
  assert.equal((await h.run(reply)).status,200);
  const save=h.calls.find(c=>c.name==='save_listing_feedback')?.args;
  assert.ok(save);
  assert.equal(save.p_update_id,reply.update_id);
  assert.equal(save.p_sent_at,reply.message.date);
  assert.equal(save.p_note,'Move to grants');
  assert.equal(save.p_topic,'placement');
  assert.equal(save.p_suggested_type,'grant');
  assert.equal(save.p_cycle_id,cycle);
  assert.ok(!save.p_title && !save.p_review_id);
  assert.match(h.messages.at(-1)!.text,/move to grant/i);
});

test('replying with a URL to a pre-update card binds its nonce and never initiates discovery',async()=>{
  const h=harness(),key=nonce();
  const old={...parent,reply_markup:{inline_keyboard:[[{text:'Official page',url:item.official_url}],
    [button('A','Approve',review,key),button('R','Reject',review,key)]]}};
  const url='https://forms.example.org/real-application';
  assert.equal((await h.run(say(url,old))).status,200);
  assert.deepEqual(h.calls.map(c=>c.name),['save_listing_feedback']);
  const args=h.calls[0].args;
  assert.equal(args.p_note,url);
  assert.equal(args.p_nonce_hash,sha(key));
  assert.equal(args.p_review_id,review);
  assert.ok(!h.messages.some(m=>m.text.includes(key)));
});

test('feedback on a waiting preview is tied to the same review, even for repeated titles',async()=>{
  const h=harness(),key=nonce();
  const card={...parent,reply_markup:{inline_keyboard:[[button('A','Refresh preview',review,key)]]}};
  assert.equal((await h.run(say('Check the steps',card))).status,200);
  assert.equal(h.calls[0].args.p_nonce_hash,sha(key));
  assert.equal(h.calls[0].args.p_review_id,review);
});

test('old terminal and informational cards with no keyboard use exact titles and never repeat a decision',async()=>{
  const h=harness();
  for(const text of [item.title+'\n\nPublished to staging. Site rebuild queued.',item.title+'\n\nRejected. This listing stays hidden.',
    'GrantBase · Already approved\n'+item.title+'\n\nAlready approved in the staging database.']) {
    assert.equal((await h.run(say(note.note,{...parent,text}))).status,200);
    const last=h.calls.at(-1)!;
    assert.equal(last.name,'save_listing_feedback');
    assert.equal(last.args.p_title,item.title);
    assert.equal(last.args.p_topic,'broken');
  }
});

test('an ambiguous title cannot guess a target, publish, or claim feedback was saved',async()=>{
  const h=harness();
  h.options.state='unavailable';
  assert.equal((await h.run(say('This application has closed',parent))).status,200);
  assert.equal(h.calls[0].args.p_title,item.title);
  assert.ok(h.calls.every(c=>['save_listing_feedback','listing_feedback_targets'].includes(c.name)));
  assert.doesNotMatch(h.messages[0].text,/feedback saved|note saved/i);
  assert.ok(buttons(h.messages[0]).some(b=>b.callback_data==='fb.list.0'));
});

test('private feedback is never accepted from a different owner, bot, group or forwarded message',async()=>{
  const h=harness();
  const original=say('This one has closed',parent);
  const messages=[{...original.message,from:{...owner,id:42},chat:{...chat,id:42}},
    {...original.message,chat:{...chat,type:'group'}},{...original.message,forward_origin:{type:'user'}},
    {...original.message,reply_to_message:{...parent,from:{...bot,id:77777}}},
    {...original.message,reply_to_message:{...parent,from:owner}}];
  for (const message of messages) await h.run({...original,message});
  assert.equal((await h.run(original,nonce())).status,403);
  const bad=press('fb.done.'+note.id);
  bad.callback_query.from={...owner,id:42};
  assert.equal((await h.run(bad)).status,403);
  assert.ok(!h.calls.some(c=>c.name==='save_listing_feedback' || c.name==='resolve_listing_feedback'));
});

test('reading the issue queue does not resolve a note, and resolution cannot invoke a publication RPC',async()=>{
  const h=harness();
  assert.equal((await h.run(press('fb.notes.0'))).status,200);
  const resolve=h.messages.flatMap(buttons).find(b=>b.callback_data==='fb.done.'+note.id);
  assert.ok(resolve);
  assert.ok(h.messages.some(m=>m.text.includes(note.note)));
  assert.ok(!h.calls.some(c=>c.name==='resolve_listing_feedback'));
  assert.equal((await h.run(press(resolve.callback_data!))).status,200);
  assert.equal(h.calls.find(c=>c.name==='resolve_listing_feedback')?.args.p_id,note.id);
  assert.ok(!h.calls.some(c=>/approve|publish|decide/.test(c.name)));
});

test('the existing owner receives one quiet menu and missing Telegram IDs fail dispatch',async()=>{
  for (const messageId of [21,0]) {
    const h=harness();
    h.options.messageId=messageId;
    h.options.count=40;
    assert.equal((await h.tick()).status,messageId?200:503);
    assert.equal(h.messages.length,1);
    const [menu]=h.messages;
    assert.equal(menu.disable_notification,true);
    assert.equal(menu.link_preview_options?.is_disabled,true);
    assert.ok(buttons(menu).some(b=>b.callback_data==='fb.add.'+cycle));
    assert.ok(buttons(menu).some(b=>b.callback_data==='fb.list.10'));
    assert.ok(buttons(menu).some(b=>b.callback_data==='fb.notes.0'));
    assert.deepEqual(h.calls.at(-1),{name:'finish_scholarship_job',args:{p_id:11,p_lease:'feedback-lease',p_ok:messageId>0}});
  }
});

test('an external editor lookalike cannot redirect a private note to a different cycle',async()=>{
  const h=harness();
  const text='GrantBase · Feedback\n'+item.title+'\nOpen editor';
  const external={...parent,text,entities:[{type:'text_link',offset:text.indexOf('Open editor'),length:11,
    url:'https://other.example.org/admin?cycle='+review}]};
  assert.equal((await h.run(say('Change the deadline',external))).status,200);
  assert.ok(!h.calls.some(c=>c.args.p_cycle_id===review));
});

test('only a failed prompt delivery asks Telegram to retry, never a failed spinner after a successful prompt',async()=>{
  const h=harness(),tap=press('fb.add.'+cycle);
  h.options.refuse='sendMessage';
  assert.equal((await h.run(tap)).status,503);
  assert.equal(h.messages.length,0);
  h.options.refuse='answerCallbackQuery';
  assert.equal((await h.run(tap)).status,200);
  assert.equal(h.messages.length,1);
  assert.equal(h.messages[0].reply_markup?.force_reply,true);
});

test('draft and quarantined editor links open the correct queue and still identify the exact cycle on reply',async()=>{
  for (const status of ['draft','quarantined']) {
    const h=harness();
    h.options.cycleStatus=status;
    assert.equal((await h.run(press('fb.add.'+cycle))).status,200);
    const [prompt]=h.messages;
    assert.ok(prompt.entities?.some(e=>e.type==='text_link' && e.url===cfg.origin+'/admin?cycle='+cycle+'&queue='+status));
    assert.equal((await h.run(say(note.note,{...parent,text:prompt.text,entities:prompt.entities}))).status,200);
    const save=h.calls.find(c=>c.name==='save_listing_feedback')?.args;
    assert.equal(save?.p_cycle_id,cycle);
  }
});

test('replying to a separate intake notice with /status still invokes the original Telegram command',async()=>{
  const h=harness();
  assert.equal((await h.run(say('/status',{...parent,text:'Received 1 · queued for source checks.'}))).status,200);
  assert.deepEqual(h.calls.map(c=>c.name),['telegram_intake_status']);
  assert.match(h.messages[0].text,/no recent links/i);
});
