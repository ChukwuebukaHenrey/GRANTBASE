import {draftFromHash,mailto} from '../../ops/compose/draft.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {automation} from '../../supabase/functions/automation/handler.ts';
import {permissionPrompt,permissionPreview,policyGuide} from '../../supabase/functions/automation/permissions.ts';
import {nonce,sha,type Rpc} from '../../supabase/functions/automation/telegram.ts';

const source={host:'publisher.example.org',url:'https://publisher.example.org/scholarships/one',
  state:'pending',ref:'a010000b',follow_up:false,expired:false};
const admin=14321;
function setup(queue:unknown=[source]) {
  const secret=nonce(),token='12345:'+nonce(),free=nonce(), origin='https://site.example.org';
  const env:Record<string,string>={TAVILY_FREE_TIER_ENABLED:'true',TAVILY_API_KEY:free,
    FIRECRAWL_API_KEY:nonce(),INTAKE_SEARCH_ENABLED:'true'};
  const config={secret,token,origin,enabled:true,admin:String(admin),research:(name:string)=>env[name]??''};
  const calls:string[]=[];
  const sent:string[]=[];
  const rpc:Rpc=async(name,args)=>{
    calls.push(name);
    if(name==='consume_dispatch_ticket') return false;
    assert.equal(args.p_chat_hash,sha(config.admin));
    if(name==='research_permission_queue') {
      assert.ok(args.p_ref===null || args.p_ref===source.ref);
      return queue;
    }
    if(name==='research_intake_status') return {enabled:true,healthy:true,last_run:'2030-04-01T12:00:00Z',
      queued_today:3,prompts_today:1,waiting:0,blocked:2,held:1,failed:0,requested:1,follow_up:0,hackathons:4};
    assert.equal(args.p_ref,source.ref);
    if(name==='refresh_research_permission') return args.p_update===6;
    assert.equal(name,'track_research_permission');
    return ['draft','requested','declined'].includes(String(args.p_state));
  };
  const transport:typeof fetch=async (url,init)=>{
    assert.equal(url,'https://api.telegram.org/bot'+token+'/sendMessage');
    const payload=JSON.parse(String(init?.body));
    assert.equal(payload.chat_id,config.admin);
    assert.equal(payload.link_preview_options.is_disabled,true);
    assert.ok(!payload.reply_markup && !payload.text.includes(free) && !payload.text.includes(token));
    sent.push(payload.text);
    return Response.json({ok:true});
  };
  async function send(text:string,from=admin,auth=secret) {
    return automation(new Request(origin+'/automation/telegram',{method:'POST',
      headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':auth},
      body:JSON.stringify({update_id:6,message:{message_id:2,from:{id:from,is_bot:false},chat:{type:'private',id:from},
        text,date:Math.floor(Date.now()/1000)}})}),config,rpc,transport);
  }
  return {send,sent,calls,env,config,transport,rpc};
}

test('private commands ignore other senders and invalid webhook credentials before any lookup',async()=>{
  const {send,sent,calls}=setup();
  for(const input of ['/pipeline','/permissions','/policy a010000b','/draft a010000b','/declined a010000b','/requested a010000b','/refresh a010000b']){
    assert.equal(await (await send(input,admin+1)).text(),'Ignored');
    assert.equal((await send(input,admin,nonce())).status,403);
  }
  assert.deepEqual([sent,calls],[[],[]]);
});

test('malformed, ambiguous, private and absent references never create permission drafts or state changes',async()=>{
  for(const queue of [null,[],[source,source],[{...source,url:'https://127.0.0.1/award'}],[{...source,host:'other.org'}]]){
    const {send,sent,calls}=setup(queue);
    assert.equal((await send('/draft a010000b')).status,200);
    assert.equal((await send('/declined a010000b extra')).status,200);
    assert.deepEqual(calls,['research_permission_queue']);
    assert.doesNotMatch(sent.join(' '),/https:|Subject ·/);
  }
});

test('permission follow-ups never send to an organiser or reset the original request date',async()=>{
  const {send,sent,calls}=setup([{...source,state:'requested',follow_up:true,expired:true}]);
  for(const command of ['/permissions','/draft a010000b','/refresh a010000b','/declined a010000b'])
    assert.equal((await send(command)).status,200);
  assert.match(sent[0],/follow-up due · expired\n\/draft a010000b/);
  assert.match(sent[1],/Follow-up draft · not sent/);
  assert.ok(sent[1].includes(source.url));
  assert.match(sent[2],/New review queued/);
  assert.match(sent[3],/Declined/);
  assert.deepEqual(calls.filter(n=>n!=='research_permission_queue'),['refresh_research_permission','track_research_permission']);
});

test('owner status and authenticated receipts disclose only configured provider labels',async()=>{
  const {send,sent,env,config,transport}=setup();
  for(const flag of ['true','false']){
    env.INTAKE_SEARCH_ENABLED=flag;
    assert.equal((await send('/pipeline')).status,200);
    assert.ok(sent.at(-1)?.includes('tavily · /find '+(flag==='true'?'on':'off')));
    assert.match(sent.at(-1)!,/13:00:00 WAT/);
    assert.match(sent.at(-1)!,/4 for staff review/);
    assert.doesNotMatch(sent.at(-1)!,/firecrawl/);
  }
  for(const allowed of [false,true]){
    const res=await automation(new Request(config.origin+'/automation/intake',{method:'POST',
      headers:{Authorization:'Bearer '+'a'.repeat(64)}}),config,async name=>{
        if(name==='consume_dispatch_ticket') return allowed;
        assert.equal(name,'take_telegram_intake');
        return null;
      },transport);
    assert.equal(res.status,allowed?200:403);
    assert.equal(res.headers.get('X-GrantBase-Search'),allowed?'tavily':null);
    assert.equal(res.headers.get('X-GrantBase-Lookup'),allowed?'off':null);
  }
});

test('preview buttons require the private owner, stay bound to their URL and never mutate permissions',async()=>{
  const {calls,sent,rpc,config,transport,send}=setup([{...source,state:'requested',expired:true,follow_up:true}]);
  const tag=sha(source.url).slice(0,16);
  async function tap(action:string,from=admin,auth=config.secret,key=tag) {
    return automation(new Request(config.origin+'/automation/telegram',{method:'POST',
      headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':auth},
      body:JSON.stringify({callback_query:{id:'query',data:'help.'+action+'.'+source.ref+'.'+key,
        from:{id:from,is_bot:false},message:{message_id:3,chat:{id:from,type:'private'},from:{id:12345,is_bot:true}}}})}),
      config,rpc,async(url,init)=>String(url).endsWith('/answerCallbackQuery') ? Response.json({ok:true}):transport(url,init));
  }
  assert.equal((await tap('draft',admin+1)).status,403);
  assert.equal((await tap('draft',admin,nonce())).status,403);
  assert.deepEqual([calls,sent],[[],[]]);
  assert.equal((await tap('draft',admin,config.secret,sha('different').slice(0,16))).status,200);
  assert.match(sent[0],/no longer available/);
  assert.ok(!sent[0].includes(source.url));
  assert.equal((await tap('draft')).status,200);
  assert.match(sent[1],/Follow-up draft · not sent/);
  assert.ok(sent[1].includes('/refresh '+source.ref));
  assert.equal((await tap('policy')).status,200);
  assert.equal((await send('/policy '+source.ref)).status,200);
  assert.equal(sent[2],sent[3]);
  assert.doesNotMatch(sent[2],/\/source /);
  assert.deepEqual(calls,Array(4).fill('research_permission_queue'));
});

test('university buttons open the same email as the private draft and never include Telegram commands',async()=>{
  const {config}=setup();
  for (const [host,address,evidence] of [
    ['www.kent.ac.uk','WebEditors@kent.ac.uk','https://www.kent.ac.uk/legal/copyright'],
    ['www.lboro.ac.uk','copyright@lboro.ac.uk','https://www.lboro.ac.uk/services/library/copyright/copyright-policy/'],
  ]) {
    const url='https://'+host+'/scholarships/award';
    const prompt=permissionPrompt(source.ref,url);
    const keyboard=prompt.reply_markup.inline_keyboard.flat();
    assert.deepEqual(keyboard.map(b=>b.text),['Open email draft','Draft request','Check terms']);
    const email=keyboard[0];
    assert.ok('url' in email && !('callback_data' in email));
    assert.ok(prompt.text.includes(address));
    assert.ok(prompt.entities.some(e=>e.url===evidence));
    assert.deepEqual(policyGuide(source.ref,url,true).reply_markup?.inline_keyboard.flat(),[email]);
    const link=new URL(email.url);
    assert.equal(link.origin+link.pathname,'https://grantbase-compose-staging.chukwuebukahlove.workers.dev/');
    assert.equal(link.search,'');
    const msg=draftFromHash(link.hash)!;
    assert.equal(msg.to,address);
    assert.match(msg.subject,/Permission to list/);
    assert.ok(msg.body.includes(url));
    const native=new URL(mailto(msg));
    assert.equal(native.protocol,'mailto:');
    assert.equal(native.pathname,address);
    assert.deepEqual([...native.searchParams.keys()],['subject','body']);
    assert.equal(native.searchParams.get('subject'),msg.subject);
    assert.equal(native.searchParams.get('body')!.replaceAll('\r\n','\n'),msg.body);
    assert.ok(!decodeURIComponent(native.href).includes(source.ref));
    for (const state of ['pending','requested']) {
      const messages:Record<string,unknown>[]=[];
      await permissionPreview('draft',source.ref,sha(url).slice(0,16),config,async name=>{
        assert.equal(name,'research_permission_queue');
        return [{...source,host,url,state}];
      },async(method,data)=>{assert.equal(method,'sendMessage');messages.push(data);});
      assert.equal(messages.length,1);
      const draft=messages[0] as {text:string;entities:{type:string;offset:number;length:number}[];reply_markup:typeof prompt.reply_markup};
      const block=draft.entities.find(e=>e.type==='pre')!;
      const action=draft.reply_markup.inline_keyboard.flat()[0];
      assert.ok('url' in action);
      const compose=draftFromHash(new URL(action.url).hash)!;
      assert.equal(compose.body,draft.text.slice(block.offset,block.offset+block.length));
      assert.equal(compose.to,address);
      assert.equal(compose.body.includes('following up'),state==='requested');
      if(state==='pending') assert.equal(action.url,email.url);
    }
  }
  for(const url of ['https://www.kent.ac.uk.somewhere.org/page','https://department.lboro.ac.uk/page',
    'https://www.kent.ac.uk/award?to=someone@other.example','https://www.kent.ac.uk/private/data']){
    const prompt=permissionPrompt(source.ref,url);
    assert.ok(prompt.reply_markup.inline_keyboard.flat().every(b=>'callback_data' in b));
  }
});

test('draft links cannot override recipients, supply arbitrary body text or reuse a different origin',()=>{
  for(const hash of ['','#nlng&bcc=other','#permission=%zz','#permission=https://www.kent.ac.uk/award?bcc=abc',
    '#follow-up='+encodeURIComponent('https://www.lboro.ac.uk/a/../b'),'#permission='+encodeURIComponent('https://other.org/award'),
    '#permission='+encodeURIComponent('https://www.kent.ac.uk/award\r\nbcc:somebody@example.org')]){
    assert.equal(draftFromHash(hash),undefined);
  }
  const link=mailto({to:'test@example.org',subject:'Grants & fees + funding',body:'One?\nTwo & three!'});
  assert.equal(link,'mailto:test@example.org?subject=Grants%20%26%20fees%20%2B%20funding&body=One%3F%0D%0ATwo%20%26%20three!');
});
