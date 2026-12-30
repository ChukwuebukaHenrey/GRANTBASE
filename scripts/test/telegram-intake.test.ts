import assert from 'node:assert/strict';
import { test } from 'node:test';
import { automation } from '../../supabase/functions/automation/handler.ts';
import { reviewMessage } from '../../supabase/functions/automation/owner.ts';
import { card, nonce, sha, type Rpc } from '../../supabase/functions/automation/telegram.ts';

const admin=12345,bot=54321;
const cfg={enabled:true,admin:String(admin),origin:'https://grantbase-staging.pages.dev',
  token:bot+':'+nonce(),secret:nonce(),ai:{account:'a'.repeat(32),token:nonce()}};
const endpoint='https://project.example.org/functions/v1/automation/';
const source={id:'11111111-1111-4111-8111-111111111111',url:'https://fund.example.org/award',
  organisation:'Study Fund',domain:'fund.example.org',lead:false,revision:'a'.repeat(64)};
const message={message_id:21,from:{id:admin,is_bot:false},chat:{id:admin,type:'private'},
  date:Math.floor(Date.now()/1000),text:source.url};
const update=(body:unknown,secret=cfg.secret)=>new Request(endpoint+'telegram',{method:'POST',
  headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':secret},body:JSON.stringify(body)});
const tick=()=>new Request(endpoint+'intake',{method:'POST',headers:{Authorization:'Bearer '+'a'.repeat(64)}});
const noFetch:typeof fetch=async()=>{throw Error('Unexpected request');};
const path='/p/study-fund/22222222-2222-4222-8222-222222222222';
const page='<h1>Study Fund Scholarship</h1><p>Study Fund</p><p>Open to Nigerians in all fields.</p>'+
  '<p>Full tuition and a monthly stipend.</p><p>Application deadline: '+
  new Date(Date.now()+35*86400000).toISOString().slice(0,10)+'</p><p>Prepare your transcript.</p>'+
  '<p>Apply through the <a href="/admissions">admissions portal</a>.</p><p>No application fee.</p>';

test('only authenticated original private owner messages reach the intake RPC',async()=>{
  let calls=0;
  const rpc:Rpc=async()=>{calls++;return null;};
  for (const body of [
    {update_id:1,edited_message:message},{update_id:1,message,edited_message:message},
    ...[{from:{id:999,is_bot:false}},{chat:{id:admin,type:'group'}},{chat:{id:999,type:'private'}},
      {from:{id:admin,is_bot:true}},{forward_origin:{}},{edit_date:message.date},{via_bot:{}},{message_id:0}]
      .map(patch=>({update_id:1,message:{...message,...patch}})),
  ]) await automation(update(body),cfg,rpc,noFetch);
  assert.equal((await automation(update({update_id:1,message},nonce()),cfg,rpc,noFetch)).status,403);
  assert.equal(calls,0);
});

test('malformed or ambiguous input receives help without link inspection',async()=>{
  let replies=0;
  for (const text of ['http://fund.example.org','https://localhost/','https://127.0.0.1/','https://a:b@fund.example.org/',
      source.url+'?token=secret',source.url+'#a','click here',Array(6).fill(source.url).join('\n')]) {
    const response=await automation(update({update_id:1,message:{...message,text}}),cfg,async name=>{
      assert.equal(name,'telegram_intake_status');return [];
    },async url=>{
      assert.equal(url,'https://api.telegram.org/bot'+cfg.token+'/sendMessage');replies++;
      return Response.json({ok:true,result:true});
    });
    assert.equal(response.status,200);
  }
  assert.equal(replies,8);
});

test('owner paste, deterministic evidence, explicit approval and verified URL stay separate',async()=>{
  const links=[source.url,source.url+'/second'];
  const replies:{text:string;reply_markup?:{inline_keyboard:{callback_data:string}[][]}}[]=[];
  const requests:string[]=[];
  let card:unknown,key:unknown,queued=false,approved=false,staged=false,phase='inspect',ticket=true;
  const fetcher:typeof fetch=async(url,init)=>{
    requests.push(String(url));
    if (url===source.url) {
      assert.equal(init?.redirect,'error');
      return new Response(page,{headers:{'Content-Type':'text/html'}});
    }
    const base='https://api.telegram.org/bot'+cfg.token+'/';
    assert.ok([base+'sendMessage',base+'answerCallbackQuery',base+'editMessageReplyMarkup'].includes(String(url)));
    if (url===base+'sendMessage') replies.push(JSON.parse(String(init?.body)));
    return Response.json({ok:true,result:true});
  };
  const rpc:Rpc=async(name,args)=>{
    if (name==='consume_dispatch_ticket') {
      assert.equal(args.p_digest,'intake:'+sha('a'.repeat(64)));
      const ok=ticket;ticket=false;return ok;
    }
    if (name==='telegram_intake_sources') return [source];
    assert.equal(args.p_chat_hash,sha(String(admin)));
    if (name==='acknowledge_telegram_intake') return true;
    if (name==='queue_owner_links') {
      assert.deepEqual(args.p_links,links);assert.equal(args.p_sent_at,message.date);
      if (queued) return {status:'replay'};
      queued=true;return {status:'accepted',queued:1};
    }
    if (name==='take_telegram_intake') {
      assert.ok(queued);
      const task={id:'task',lease:'lease'};
      if (phase==='inspect') return {...task,kind:'inspect',payload:{url:source.url,position:1}};
      if (phase==='card') {key=args.p_nonce_hash;return {...task,kind:'card',payload:card};}
      return {...task,kind:'notice',payload:{state:phase,position:1,ref:'id',seconds:65,path}};
    }
    if (name==='stage_telegram_intake') {
      assert.equal(args.p_revision,source.revision);assert.equal(args.p_source,source.id);
      assert.match(JSON.stringify(args.p_candidate),/transcript/);
      card={id:source.id,position:1,status:'pending',candidate:args.p_candidate};
      staged=true;phase='card';return 'pending';
    }
    if (name==='decide_scholarship') {
      assert.equal(args.p_nonce_hash,key);assert.equal(args.p_action,'approve');assert.equal(args.p_id,source.id);
      approved=true;phase='building';return {status:'published'};
    }
    if (name==='finish_telegram_intake') {assert.equal(args.p_ok,true);return true;}
    throw Error('Unexpected RPC '+name);
  };
  const post=()=>automation(update({update_id:1,message:{...message,text:links.join('\n')}}),cfg,rpc,fetcher);
  assert.equal((await post()).status,200);assert.equal((await post()).status,200);
  assert.equal(replies.length,1);assert.ok(queued && !staged && !approved);
  const work=()=>automation(tick(),cfg,rpc,fetcher);
  assert.equal((await work()).status,200);assert.equal((await work()).status,403);
  assert.ok(staged && !approved);
  assert.match(replies[1].text,/Link 1 · Reading/);
  assert.match(replies[2].text,/Drafted · Checks passed/);
  assert.match(replies[2].text,/transcript/);
  const data=replies[2].reply_markup!.inline_keyboard[1][0].callback_data;
  const decision=await automation(update({callback_query:{id:'cb',data,from:message.from,
    message:{message_id:10,chat:message.chat,from:{id:bot,is_bot:true}}}}),cfg,rpc,fetcher);
  assert.equal(decision.status,200);assert.ok(approved);
  for (const state of ['building','mismatch','delayed','unavailable','live']) {
    phase=state;ticket=true;
    assert.equal((await work()).status,200);
    assert.equal(replies.at(-1)!.text.includes(cfg.origin+path),state==='live');
  }
  assert.match(replies.at(-1)!.text,/65 seconds from paste/);
  assert.deepEqual(requests.filter(u=>!u.startsWith('https://api.telegram.org/')),[source.url]);
});

test('revoked or unavailable sources never produce an approval',async()=>{
  for (const mode of ['revoked','timeout','missing fee']) {
    let fetched=0;
    const receipts:Record<string,unknown>[]=[];
    const rpc:Rpc=async(name,args)=>{
      if (name==='consume_dispatch_ticket') return true;
      if (name==='take_telegram_intake') return receipts.length ? null :
        {id:'id',kind:'inspect',lease:'lease',payload:{url:source.url,position:1}};
      if (name==='telegram_intake_sources') return mode==='revoked'?[]:[source];
      if (name==='finish_telegram_intake') {receipts.push(args);return true;}
      throw Error('Unexpected RPC '+name);
    };
    const result=await automation(tick(),cfg,rpc,async url=>{
      if (url==='https://api.telegram.org/bot'+cfg.token+'/sendMessage')
        return Response.json({ok:true,result:{message_id:22}});
      assert.equal(url,source.url);fetched++;
      if (mode==='timeout') throw new TypeError('transient failure with private detail');
      return new Response(page.replace('No application fee.',''),{headers:{'Content-Type':'text/html'}});
    });
    assert.equal(fetched,mode==='revoked'?0:1);assert.equal(receipts.length,1);
    assert.equal(receipts[0].p_ok,mode!=='timeout');assert.equal(result.status,mode==='timeout'?503:200);
    assert.doesNotMatch(JSON.stringify(receipts),/private detail/);
  }
});

test('a failed Telegram acknowledgement is retried without another inspection',async()=>{
  let submitted=0, delivered=false, attempts=0;
  const rpc:Rpc=async name=>{
    if (name==='acknowledge_telegram_intake') {delivered=true;return true;}
    assert.equal(name,'queue_owner_links');
    if (delivered) return {status:'replay'};
    if (submitted) return {status:'retry_ack'};
    submitted++;return {status:'accepted',queued:1};
  };
  const invoke=()=>automation(update({update_id:11,message}),cfg,rpc,async url=>{
    assert.equal(url,'https://api.telegram.org/bot'+cfg.token+'/sendMessage');
    return ++attempts===1 ? new Response(null,{status:429}) : Response.json({ok:true,result:true});
  });
  assert.equal((await invoke()).status,503);
  assert.equal((await invoke()).status,200);
  assert.equal((await invoke()).status,200);
  assert.ok(delivered);assert.equal(submitted,1);assert.equal(attempts,2);
});

test('status is private and never treats a pending release as verified',async()=>{
  const replies:string[]=[];
  const send:typeof fetch=async(url,init)=>{
    assert.equal(url,'https://api.telegram.org/bot'+cfg.token+'/sendMessage');
    replies.push(JSON.parse(String(init?.body)).text);
    return Response.json({ok:true,result:true});
  };
  for (const status of [null,[{state:'building',path,position:1,ref:'job'}],[{state:'live',path,position:1,ref:'job'}]]) {
    const response=await automation(update({update_id:12,message:{...message,text:'/status'}}),cfg,async(name,args)=>{
      assert.equal(name,'telegram_intake_status');assert.equal(args.p_chat_hash,sha(cfg.admin));return status;
    },send);
    assert.equal(response.status,200);
  }
  assert.equal(replies.length,2);assert.ok(!replies[0].includes(path));assert.ok(replies[1].includes(cfg.origin+path));
});

test('long corrections keep full values and line numbers next to short, unambiguous controls',()=>{
  const fields='Business Administration or Mechanical Engineering or Environmental Science or Information Technology';
  const message=reviewMessage(source.id,nonce(),{
    kind:'partial',target:source.url,text:'Partial draft\n'+'z'.repeat(3950),
    suggestions:[{field:'fields',line:11,value:fields},{field:'fee',line:14,value:'NGN 2500'}],
  });
  assert.ok(message.text.length<=4096);
  assert.ok(message.text.includes('1. fields · '+fields+' · L11'));
  assert.match(message.text,/2\. fee · NGN 2500 · L14/);
  assert.ok('reply_markup' in message && message.reply_markup);
  const controls=message.reply_markup.inline_keyboard.flat();
  assert.deepEqual(controls.map(b=>b.text),['Confirm 1 · fields','Confirm fee · NGN 2500','Decline']);
  assert.deepEqual(controls.map(b=>'callback_data' in b && b.callback_data.split('.')[0]),['0','1','x']);
  assert.ok(controls.every(b=>'callback_data' in b && b.text.length<=32 && b.callback_data.length<=64));
});

test('the ready card includes cost, conditions, second cutoff and action evidence without copying private quotes',()=>{
  const candidate={
    parser:'prose-v1',url:source.url,organiser:'Test sponsor',title:'Example Scholarship',
    eligibility:'Nigerian students in Engineering',funding:'a stipend',fee_required:null,
    profile:{deadlineWAT:'2027-03-15 · time not stated'},
    quotes:{eligibility:'Private source sentence'},
    lines:{title:1,organiser:2,eligibility:3,fields:4,funding:5,age:6,year:7,deadline:8,institutionDeadline:9,route:10},
    guide:{route:'University nomination',watchOut:'Age range 18 to 25. Required year of study final year. The university nomination deadline is 25 March 2027.',
      steps:Array.from({length:8},(_,i)=>({text:'Prepare '+String(i+1)+' '+('x'.repeat(380)),source:'Official page · line '+(11+i)}))},
  };
  const result=card({id:source.id,status:'pending',candidate},nonce(),cfg);
  assert.match(result.text,/Eligibility · Nigerian students in Engineering · L3, L4/);
  assert.match(result.text,/Funding · a stipend · L5/);
  assert.match(result.text,/Fee · Unknown · check with the organiser\n/);
  assert.match(result.text,/Deadline · 2027-03-15 · time not stated · L8/);
  assert.ok(result.text.includes(candidate.guide.watchOut+' · L6, L7, L9'));
  assert.match(result.text,/8\. Prepare 8 .* · L18/);
  assert.match(result.text,/Check the source before approving/);
  assert.doesNotMatch(result.text,/Private source sentence/);
  assert.ok(('Link 5 · Drafted · Checks passed\n'+result.text).length<=4096);
});
