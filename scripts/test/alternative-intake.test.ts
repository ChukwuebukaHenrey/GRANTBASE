import {draftFromHash} from '../../ops/compose/draft.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {alternativeCommand,alternativeMessage,type Lookup} from '../../supabase/functions/automation/alternatives.ts';
import {checkPolicy,checkedPage,publicRead} from '../../supabase/functions/automation/access.ts';
import {readSource,restrictedPortal} from '../../supabase/functions/automation/extract.ts';
import {inspectOwner} from '../../supabase/functions/automation/owner.ts';
import {nonce,sha,type Rpc} from '../../supabase/functions/automation/telegram.ts';
import {InspectionError} from '../../supabase/functions/automation/verified.ts';

const cfg={admin:'29871',secret:nonce(),token:'12345:'+nonce(),origin:'https://grantbase.example.org'};
const id='abcde715-1cd0-4b94-ad3b-1b5594f47a00',ref=id.slice(0,8);
const lease={p_id:id,p_chat_hash:sha(cfg.admin),p_lease:'lease'};
const portal='https://nlngscholarships.smapply.io/prog/ugss/';
const fund='https://fund.org.ng';
const notice=fund+'/notice';
const none=async()=>{throw Error('Unexpected call');};

test('portal addresses remain inert at every read boundary including a legacy registration',async()=>{
  for(const host of ['nlngscholarships.smapply.io','x.y.smapply.ca','surveymonkey.com','www.surveymonkey.ca']) {
    const url='https://'+host+'/award';
    assert.ok(restrictedPortal(url));
    assert.ok(!restrictedPortal(url.replace(host,host+'.other.org')));
    let calls=0;
    const read=async()=>{calls++;throw Error('Portal read');};
    await assert.rejects(readSource({id:'id',url,domain:host,organisation:'Study Fund'},read),/manual/);
    await assert.rejects(checkedPage(url,read),/safe public/);
    await assert.rejects(checkPolicy(url,'https://'+host+'/terms',read,'REF-42'),/same host/);
    await assert.rejects(publicRead(url),/safe public/);
    assert.equal(calls,0);
  }
});

test('unknown tenants stay local, match the exact publisher only and never authorize an automatic read',async()=>{
  const target='https://studyfund.smapply.ca/prog/award';
  const calls:string[]=[];
  const rpc:Rpc=async(name,params)=>{
    calls.push(name);
    if(name==='telegram_intake_sources') return [
      {url:notice,organisation:'Study Fund'}, {url:fund+'/directory',organisation:'Study Fund',lead:true},
      {url:fund+'/other',organisation:'Other Study Fund'}, {url:target,organisation:'Study Fund'},
    ];
    assert.deepEqual(params.p_urls,[notice]);
    assert.match(String(params.p_reason),/SurveyMonkey/);
    return true;
  };
  assert.equal(await inspectOwner(lease,{target,corrections:[]},target,rpc,none,none,none),null);
  assert.deepEqual(calls,['telegram_intake_sources','hold_owner_alternatives']);
});

test('an explicit public search checks the selected domain even with unrelated registry pages',async()=>{
  const search={host:'fund.org.ng',query:'Education Fellowship'};
  const lookup:Lookup=async(query,hosts,args)=>{
    assert.equal(query,search.query);
    assert.deepEqual(hosts,[search.host]);
    assert.deepEqual(args,lease);
    return [notice,notice,portal,'https://other.org/wrong',fund+'/private/a',fund+'/terms.pdf'];
  };
  let saved=false;
  const result=await inspectOwner(lease,{target:portal,corrections:[],request:{search}},portal,async(name,args)=>{
    if(name==='telegram_intake_sources') return [{url:fund+'/different-award',organisation:'Fund'}];
    assert.equal(name,'hold_owner_alternatives');
    assert.deepEqual(args.p_urls,[notice]);
    assert.ok(!JSON.stringify(args).includes(search.query));
    saved=true;
    return true;
  },none,none,lookup);
  assert.ok(saved && result===null);
});

test('permanent policy refusals offer an alternative, transient failures retain a retry',async()=>{
  const request={lead:false,terms:fund+'/terms',name:'Fund'};
  for(const code of [301,403,404,408,429,503]) {
    const reads:string[]=[];
    let held=false;
    const call=inspectOwner(lease,{target:notice,corrections:[],request},notice,async(name,args)=>{
      if(name==='telegram_intake_sources') return [];
      assert.equal(name,'hold_owner_alternatives');
      assert.match(String(args.p_reason),new RegExp(String(code)));
      held=true;
      return true;
    },async url=>{
      reads.push(String(url));
      return url===request.terms?new Response(null,{status:code}):new Response('User-agent: *\nDisallow:');
    },none,none);
    if([408,429,503].includes(code)) await assert.rejects(call,e=>e instanceof InspectionError && e.retryable);
    else assert.equal(await call,null);
    assert.deepEqual(reads,[fund+'/robots.txt',request.terms]);
    assert.equal(held,[301,403,404].includes(code));
  }
  await assert.rejects(checkedPage(notice,async()=>new Response('PDF',{headers:{'content-type':'application/pdf'}})),
    e=>e instanceof InspectionError && !e.retryable && e.message.includes('HTML'));
});

test('choice cards fit Telegram and carry only nonce-bound review actions',()=>{
  const host='a'.repeat(60);
  const target='https://'+[host,host,host,host,'com'].join('.')+'/a';
  const urls=['a','b','c'].map(c=>('https://fund.org.ng/'+c+'/').padEnd(1000,c));
  const offer={kind:'alternatives' as const,target,reason:'r'.repeat(200),urls};
  const key=nonce();
  const msg=alternativeMessage(id,key,offer);
  assert.ok(msg.text.length<=4096 && urls.every(url=>msg.text.includes(url)));
  assert.ok(msg.link_preview_options.is_disabled);
  const buttons=msg.reply_markup!.inline_keyboard.flat();
  assert.deepEqual(buttons.map(b=>'callback_data' in b && b.callback_data[0]),['u','v','w']);
  assert.ok(buttons.every(b=>'callback_data' in b && b.callback_data.endsWith(key) && b.callback_data.length<=64 && !/approve/i.test(b.text)));
  assert.equal(alternativeMessage(id,key,{...offer,urls:[]}).reply_markup,undefined);
});

async function command(text:string,rpc:Rpc=none) {
  const messages:Record<string,unknown>[]=[];
  assert.ok(await alternativeCommand({text,updateId:66,sentAt:0},cfg,rpc,async(method,body)=>{
    assert.equal(method,'sendMessage');
    assert.equal(body.chat_id,cfg.admin);
    assert.ok(!body.reply_markup);
    messages.push(body);
  }));
  assert.equal(messages.length,1);
  return String(messages[0].text);
}

test('untrusted search, notice and private note inputs never reach storage or search',async()=>{
  for(const input of ['localhost award','sub.smapply.io award','127.0.0.1 award','fund.org.ng site:example.com',
    'fund.org.ng private@example.com','fund.org.ng Password test','fund.org.ng 08012345678'])
    assert.match(await command('/find '+ref+' '+input),/public domain/);
  for(const url of [portal,notice+'?email=x',fund+'/sign-in',fund+'/private/a',fund+'/programme.pdf'])
    assert.match(await command('/notice '+ref+' '+url),/cannot be read/);
  for(const bad of ['me@example.org',portal,'secret\u202d','08012345678','x'.repeat(242)])
    assert.match(await command('/facts '+ref+' title | '+bad+' | funding | fee | deadline | action'),/six short/);
});

test('manual notes convert times and preserve unknowns but cannot create or change evidence',async()=>{
  const due=new Date(Date.now()+45*86400000).toISOString().slice(0,10);
  const call=(date:string)=>command('/facts '+ref+' Title | Nigerian students | Tuition | ? | '+date+' | Submit CV',
    async(name,args)=>{
      assert.equal(name,'owner_notes_available');
      assert.deepEqual(args,{p_chat_hash:sha(cfg.admin),p_ref:ref});
      return true;
    });
  const reply=await call(due+'T23:30Z');
  assert.match(reply,/Unverified/);
  assert.match(reply,/Fee · Unconfirmed/);
  assert.match(reply,/00:30 WAT/);
  assert.doesNotMatch(reply,/Free to apply/);
  assert.match(await call('2020-05-19'),/deadline has passed/);
});

test('the organiser must visibly link the exact Apply programme, with only the notice in student-facing steps',async()=>{
  const {readFile}=await import('node:fs/promises');
  const {inspectLink}=await import('../../supabase/functions/automation/verified.ts');
  const source={id:'fund',url:notice,domain:'fund.org.ng',organisation:'Test Study Fund'};
  const fixture=(await readFile(new URL('./fixtures/intake/verified-scholarship.html',import.meta.url),'utf8'))
    .replace('{{deadline}}',new Date(Date.now()+40*86400000).toISOString().slice(0,10));
  const inspect=(href:string,lead:string)=>inspectLink(notice,[source],async url=>{
    assert.equal(url,notice);
    return new Response(fixture.replace('/admissions',href),{headers:{'content-type':'text/html'}});
  },Date.now(),{draft:true,portalLead:lead});
  const result=await inspect(portal,portal);
  const c=result.candidate;
  assert.equal(c.confidence,'high');
  assert.equal(c.quotes.apply_url,portal);
  assert.equal(c.apply_url,undefined);
  assert.ok(c.guide?.steps.every(s=>s.url===notice));
  assert.match(c.guide!.steps[1].text,/Open the organiser’s notice/);
  for(const bad of [portal+'another',portal+'?code=1',portal+'#form',portal.replace('ugss','postgraduate'),
    'https://other.smapply.io/prog/ugss/','https://www.surveymonkey.com/r/poll']) {
    assert.equal((await inspect(bad,portal)).candidate.confidence,'review');
  }
  assert.equal((await inspect(portal+'?code=1',portal+'?code=1')).candidate.confidence,'review');
});

test('NLNG holds show a single copyable notice command and hide disabled search',async()=>{
  const offer={kind:'alternatives' as const,target:portal,reason:'Restricted form.',urls:[]};
  const card=alternativeMessage(id,nonce(),offer);
  const spans=(type:string)=>card.entities.filter(e=>e.type===type).map(e=>card.text.slice(e.offset,e.offset+e.length));
  assert.equal(spans('bold')[0],'NLNG undergraduate scholarship');
  assert.deepEqual(spans('code'),['/notice '+ref]);
  assert.match(card.text,/SurveyMonkey hosts the application form/);
  assert.match(card.text,/NLNG · General enquiries\nContact@nlng\.com/);
  const button=card.reply_markup!.inline_keyboard.flat()[0];
  assert.ok('url' in button);
  const url=new URL(button.url);
  assert.equal(url.href,'https://grantbase-compose-staging.chukwuebukahlove.workers.dev/#nlng');
  const draft=draftFromHash(url.hash)!;
  assert.equal(draft.to,'Contact@nlng.com');
  assert.match(draft.subject,/Undergraduate Scholarship/);
  assert.match(draft.body,/official link/);
  assert.doesNotMatch(decodeURIComponent(button.url),/smapply|notice abcde715|\/facts|\/find/);
  for(const target of [portal.replace('ugss','other'),portal.replace('nlngscholarships','unrelated')]){
    const other=alternativeMessage(id,nonce(),{...offer,target});
    assert.ok(!other.text.includes('@nlng.com') && !other.reply_markup);
  }
  assert.doesNotMatch(card.text,/\/find|\/facts|smapply/);
  assert.match(alternativeMessage(id,nonce(),offer,true).text,/\/find /);
  assert.match(await command(spans('code')[0]),/^Add the link/);
});
