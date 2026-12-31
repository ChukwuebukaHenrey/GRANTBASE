// After npm run test:db. Real SQL and Edge handler, no external requests.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mock } from 'node:test';
import { catalogueReport } from '../catalogue-report.ts';
import { automation } from '../../supabase/functions/automation/handler.ts';
import { nonce, sha } from '../../supabase/functions/automation/telegram.ts';

globalThis.fetch = async () => { throw Error('Unexpected external request'); };
const { PGHOST, TEST_DB = 'grantbase_test' } = process.env;
assert.ok(/^(localhost|127\.0\.0\.1|\/.*)$/.test(PGHOST || '') && /^\w+$/.test(TEST_DB), 'Use a local test database');
const env = { ...process.env };
delete env.PGHOSTADDR;
delete env.PGSERVICE;
const pg = spawn('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-d', TEST_DB], { env, stdio:['pipe','pipe','inherit'] });
const lines = createInterface({ input:pg.stdout })[Symbol.asyncIterator]();
async function sql(stmt) {
  pg.stdin.write(stmt + '\n\\echo END_QUERY\n');
  const result = [];
  for (;;) {
    const { value, done } = await lines.next();
    assert.ok(!done, 'psql exited before the query completed');
    if (value === 'END_QUERY') return result.at(-1);
    result.push(value);
  }
}
const literal = value => value == null ? 'null' : "'" + (typeof value === 'object' ? JSON.stringify(value) : String(value)).replaceAll("'", "''") + "'";
const decisions = [];
async function rpc(name, args) {
  assert.match(name, /^[a-z_]+$/);
  const params = Object.entries(args).map(([k,v]) => {
    assert.match(k, /^p_[a-z_]+$/);
    return k + '=>' + literal(v);
  });
  const row = await sql('set local role service_role; select jsonb_build_array(public.' + name + '(' + params.join(',') + ')); reset role;');
  const [value] = JSON.parse(row);
  if (name === 'decide_scholarship') decisions.push(value);
  return value;
}

const cfg = { enabled:true, admin:'12345', token:'312345:'+nonce(), secret:nonce(), origin:'https://example.org' };
const source = 'https://learn.example.org/scholarship';
const deadline = new Date(Date.now()+45*86400000).toISOString().slice(0,10);
const sent = [];
const edits = [];
async function fixture(url, options) {
  if (url === source) return new Response('<h1>Example University Scholarship</h1><p>Open to Nigerian students in all fields of study.</p>'+
    '<p>Full tuition and a monthly stipend.</p><p>Application deadline: '+deadline+'</p><p>No application fee.</p>',
    {headers:{'Content-Type':'text/html'}});
  const method = url.split('/').pop();
  assert.equal(url, 'https://api.telegram.org/bot'+cfg.token+'/'+method);
  assert.ok(['sendMessage','answerCallbackQuery','editMessageReplyMarkup','editMessageText'].includes(method));
  if (method === 'sendMessage') sent.push(JSON.parse(options.body));
  if (method === 'editMessageText') edits.push(JSON.parse(options.body));
  return Response.json({ok:true,result:method==='sendMessage'?{message_id:13}:true});
}

try {
  assert.equal(await sql("select to_regprocedure('t.ok(boolean,text)') is not null and to_regclass('cron.jobs') is not null and not exists(select from pg_extension where extname in ('pg_net','pg_cron'));"),'t','Test shim required');
  await sql(`begin;
    set local standard_conforming_strings=on;
    create table cron.job(jobid bigint primary key,jobname text,active boolean);
    alter table cron.job_run_details add column jobid bigint,add column status text;
    create table app.operation_incident(id bigint primary key,title text,resolved_at timestamptz);
    create temp table requests(id bigint generated always as identity,url text,headers jsonb);
    create or replace function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int)
      returns bigint language sql as $$ insert into pg_temp.requests(url,headers) values($1,$2) returning id $$;
    \\i db/staging-dispatch.sql
    \\i db/staging-automation.sql
    delete from public.outbox where channel='build';
    select app.bind_scholarship_admin('${sha(cfg.admin)}','00000000-0000-0000-0000-0000000000a1');
    insert into public.organisation(name,official_domain,verified_at) values ('Example University','learn.example.org',now()) returning id as org \\gset
    insert into public.source(name,organisation_id,url,kind,is_primary,permission_status,permission_basis,permission_note)
      values ('Scholarship page',:'org','${source}','official_page',true,'allowed','written_permission','Offline synthetic page') returning id as src \\gset
    select app.enable_scholarship_page(:'src');`);
  async function dispatch() {
    const request = JSON.parse(await sql('select app.enqueue_scholarship_tick() as rid \\gset\nselect to_jsonb(r) from pg_temp.requests r where id=:rid;'));
    assert.equal(new URL(request.url).pathname, '/functions/v1/automation/tick');
    const tick = () => automation(new Request(cfg.origin+'/automation/tick',{method:'POST',headers:request.headers}), cfg,rpc,fixture);
    const result = await tick();
    assert.equal(result.status,200);
    assert.deepEqual(await result.json(),{processed:1});
    assert.equal((await tick()).status,403);
  }
  for (let i=0; i<2; i++) {
    await dispatch();
    assert.equal(sent.length,i);
  }
  assert.equal(sent[0].chat_id,cfg.admin);
  assert.match(sent[0].text,/Example University Scholarship/);
  const approve = sent[0].reply_markup.inline_keyboard.flat().find(b=>b.text==='Approve');
  assert.ok(approve && Buffer.byteLength(approve.callback_data)<=64, 'Expected a Telegram-compatible approval');
  assert.equal(await sql("select count(*) from public.outbox where channel='build';"),'0');
  const callback = (data=approve.callback_data) => automation(new Request(cfg.origin+'/automation/telegram',{method:'POST',
    headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':cfg.secret},
    body:JSON.stringify({callback_query:{id:'one',from:{id:12345,is_bot:false},message:{message_id:12,
      chat:{id:12345,type:'private'},from:{id:312345,is_bot:true}},data}})}),cfg,rpc,fixture);
  assert.equal((await callback()).status,200);
  assert.equal((await callback()).status,200);
  assert.deepEqual(decisions.map(d=>d.status),['published','already_decided']);
  const [{cycle_id,path}] = decisions;
  assert.match(cycle_id,/^[a-f0-9-]{36}$/);
  assert.match(path, /^\/p\/[a-z0-9-]+\/[a-f0-9-]{36}$/);
  assert.equal(await sql(`select '/p/'||v.programme_slug||'/'||v.cycle_id from public.v_public_cycle v where cycle_id='${cycle_id}';`),path);
  assert.equal(await sql(`select count(*) from public.publication_version where cycle_id='${cycle_id}' and build_status='pending';`),'1');
  assert.equal(await sql(`select count(*) from public.outbox where channel='build' and status='pending' and payload->>'reason'='publish ${cycle_id}';`),'1');
  console.log('PASS: cron ticket → HTML → Telegram card → approval → one publication, canonical URL and build despite replay');
  await sql(`savepoint manual_review;
    delete from public.outbox where channel='build';
    select t.mk8(1438,null);
    update public.cycle set open_when_checked=true where id=t.c8(1438);
    insert into public.cycle_evidence(cycle_id,field,url,quote,retrieved_at)
      values(t.c8(1438),'open_status','https://lifecycle.example.org/p1438',
        'Registration is open to Nigerian engineering students.',now()-interval '10 days');
    select app.queue_cycle_review(t.c8(1438),'Check the engineering intake.','test-review');
    select app.queue_cycle_review(t.c8(1438),'Check the engineering intake.','test-review');`);
  assert.equal(await sql("select count(*) from app.scholarship_job where kind='review' and finished_at is null;"),'1');
  await dispatch();
  assert.equal(sent.length,2);
  const review=sent[1].reply_markup.inline_keyboard.flat();
  assert.equal(review.find(b=>b.text==='Official page')?.url,'https://lifecycle.example.org/p1438');
  assert.match(sent[1].text,/Check the engineering intake/);
  assert.ok(!review.some(b=>b.text.includes('Publish')));
  const first=review.find(b=>b.text==='Approve')?.callback_data;
  assert.ok(first);
  const guide={summary:'Apply for an engineering award.',route:'University portal',watchOut:'Check the current fee.',
    steps:['Confirm your degree is eligible.','Use the engineering application form.'].map(text=>
      ({text,url:'https://lifecycle.example.org/p1438',source:'Official page'}))};
  assert.equal(await sql('select app.prepare_review_steps(id,'+literal(guide)+') from app.cycle_review where cycle_id=t.c8(1438);'),'t');
  assert.equal((await callback(first)).status,200);
  assert.equal(await sql("select status from app.cycle_review where cycle_id=t.c8(1438);"),'approved');
  assert.equal(await sql("select count(*) from public.v_public_cycle where cycle_id=t.c8(1438);"),'0');
  assert.equal(await sql("select count(*) from public.outbox where channel='build';"),'0');
  assert.equal(await sql("select verified_at is null from public.organisation where official_domain='lifecycle.example.org';"),'t');
  const confirm=edits.at(-1).reply_markup.inline_keyboard.flat().find(b=>b.text==='Verified · Publish')?.callback_data;
  assert.match(confirm,/^G\./);
  for(const step of guide.steps) assert.ok(edits.at(-1).text.includes(step.text));
  const oldButton='V'+confirm.slice(1);
  assert.equal((await callback(oldButton)).status,200);
  assert.deepEqual(edits.at(-1),edits.at(-2));
  assert.equal(await sql("select count(*) from public.publication_version where cycle_id=t.c8(1438);"),'0');
  // A private issue pauses the same review before publication. Feedback must
  // never become a source, modify the listing or stand in for a final tap.
  const cycle=await sql('select t.c8(1438);');
  const feedback=review.find(b=>b.text==='Give feedback')?.callback_data;
  assert.equal(feedback,'fb.add.'+cycle);
  await sql("insert into app.scholarship_job(job_key,kind) values('feedback:qa','feedback_menu');");
  await dispatch();
  const menu=sent.at(-1);
  assert.equal(menu.chat_id,cfg.admin);
  assert.equal(menu.disable_notification,true);
  assert.ok(menu.reply_markup.inline_keyboard.flat().some(b=>b.callback_data===feedback));
  assert.equal((await callback(feedback)).status,200);
  const prompt=sent.at(-1);
  assert.equal(prompt.reply_markup?.force_reply,true);
  const reply=(target,text,update_id)=>automation(new Request(cfg.origin+'/automation/telegram',{method:'POST',
    headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':cfg.secret},
    body:JSON.stringify({update_id,message:{message_id:99,from:{id:12345,is_bot:false},
      chat:{id:12345,type:'private'},date:Math.floor(Date.now()/1000),text,
      reply_to_message:{message_id:13,chat:{id:12345,type:'private'},from:{id:312345,is_bot:true},
        text:target.text,entities:target.entities,reply_markup:target.reply_markup}}})}),cfg,rpc,fixture);
  const privateNote='This belongs under internships, not scholarships';
  for(let i=0;i<2;i++) assert.equal((await reply(prompt,privateNote,82001)).status,200);
  const issues=()=>rpc('listing_feedback_queue',{p_chat_hash:sha(cfg.admin),p_cycle_id:cycle,p_offset:0});
  const queue=await issues();
  assert.equal(queue.total,1,'Webhook retries must not duplicate a private issue');
  const [issue]=queue.items;
  assert.equal(issue.cycle_id,cycle);
  assert.equal(issue.note,privateNote);
  assert.equal(issue.topic,'placement');
  assert.equal(issue.suggested_type,'internship');
  assert.equal((await callback(confirm)).status,200);
  assert.equal(await sql("select status from app.cycle_review where cycle_id=t.c8(1438);"),'approved');
  assert.equal(await sql("select count(*) from public.publication_version where cycle_id=t.c8(1438);"),'0');
  assert.equal((await callback('fb.done.'+issue.id)).status,200);
  assert.equal((await issues()).total,0);
  assert.equal(await sql("select count(*) from public.outbox where channel='build';"),'0');
  assert.equal(await sql("select count(*) from public.publication_version where cycle_id=t.c8(1438);"),'0');
  assert.equal((await callback(confirm)).status,200);
  assert.equal((await callback(confirm)).status,200);
  const receipt=edits.at(-1);
  assert.match(receipt.text,/published to staging/i);
  assert.deepEqual(edits.at(-2),receipt);
  assert.equal(await sql("select status from app.cycle_review where cycle_id=t.c8(1438);"),'published');
  assert.equal(await sql("select count(*) from public.v_public_cycle where cycle_id=t.c8(1438);"),'1');
  assert.equal(await sql("select count(*) from public.publication_version where cycle_id=t.c8(1438);"),'1');
  assert.equal(await sql("select count(*) from public.outbox where channel='build' and status='pending';"),'1');
  assert.equal(await sql(`select verified_at is not null and verified_by='00000000-0000-0000-0000-0000000000a1'
    from public.organisation where official_domain='lifecycle.example.org';`),'t');
  await sql("select app.queue_cycle_review(t.c8(1438),'Skip published entries.','test-notice');");
  const beforeNotice=sent.length;
  await dispatch();
  assert.equal(sent.length,beforeNotice+1);
  const notice=sent.at(-1).reply_markup.inline_keyboard.flat();
  assert.deepEqual(notice.filter(b=>b.callback_data).map(b=>b.callback_data),[feedback]);
  assert.deepEqual(notice.filter(b=>b.url).map(b=>b.url),receipt.reply_markup.inline_keyboard.flat().filter(b=>b.url).map(b=>b.url));
  const publicDoc=JSON.parse(await sql('select app.public_references(doc) from public.v_public_cycle where cycle_id=t.c8(1438);'));
  assert.deepEqual(publicDoc.application_guide,guide);
  assert.equal(catalogueReport([{doc:publicDoc}],1,new Date().toISOString()).steps,2);
  const publicCopy=()=>sql('select doc::text from public.v_public_cycle where cycle_id=t.c8(1438);');
  const published=await publicCopy();
  assert.ok(published && !published.includes(privateNote));
  assert.equal(JSON.parse(published).type,'scholarship','Placement suggestion cannot silently edit the category');
  // Old published receipts do not contain callback buttons or feedback IDs.
  assert.equal((await reply(receipt,'The page gives a 404',82002)).status,200);
  const afterPublish=await issues();
  assert.equal(afterPublish.total,1);
  assert.equal(afterPublish.items[0].topic,'broken');
  assert.equal(afterPublish.items[0].cycle_id,cycle);
  assert.equal(await publicCopy(),published);
  assert.equal(await sql("select status from app.cycle_review where cycle_id=t.c8(1438);"),'published');
  console.log('PASS: Telegram reply → one private issue → pause → resolve → explicit verification → old receipt feedback');
  assert.equal(await sql("select count(*) from app.cycle_review where cycle_id=t.c8(1438);"),'1');
  await sql('rollback to savepoint manual_review;');
  console.log('PASS: existing draft → one private card → Approve (hidden) → Verified (organiser and listing) → single build on replay');
  // A guide ready before dispatch can publish directly. A fresh card replaces
  // only this review's actions, without extending the decision window.
  const reviewedGuide={...guide,steps:guide.steps.map(s=>({...s,url:'https://lifecycle.example.org/p1439'}))};
  await sql(`delete from public.outbox where channel='build';
    select t.mk8(1439,null);
    update public.cycle set open_when_checked=true where id=t.c8(1439);
    insert into public.cycle_evidence(cycle_id,field,url,quote,retrieved_at)
      values(t.c8(1439),'open_status','https://lifecycle.example.org/p1439',
        'Nigerian engineering students can register today.',now()-interval '10 days');
    select app.queue_cycle_review(t.c8(1439),'Check the intake.','prepared-review');`);
  const reviewId=await sql('select id from app.cycle_review where cycle_id=t.c8(1439);');
  const expiry=()=>sql('select expires_at from app.cycle_review where cycle_id=t.c8(1439);');
  const expires=await expiry();
  const quick=(message,label)=>message.reply_markup.inline_keyboard.flat().find(b=>b.text===label)?.callback_data;
  assert.equal(await sql('select app.prepare_review_steps(id,'+literal(reviewedGuide)+') from app.cycle_review where cycle_id=t.c8(1439);'),'t');
  assert.equal((await rpc('telegram_review_list',{p_chat_hash:sha(cfg.admin),p_offset:0})).total,0);
  await dispatch();
  const delivered=sent.at(-1), original=quick(delivered,'Publish now');
  assert.match(original,/^P\./);
  assert.match(delivered.text,/Nigerian engineering students can register today/);
  assert.equal((await reply(delivered,'Double-check the registration date.',82003)).status,200);
  const ticket=(await rpc('listing_feedback_queue',{p_chat_hash:sha(cfg.admin),p_cycle_id:null,p_offset:0})).items[0];
  assert.equal(ticket.cycle_id,await sql('select t.c8(1439);'));
  assert.equal((await callback(original)).status,200);
  assert.equal(await sql(`select r.status='pending' and r.approved_at is null and e.retrieved_at=now()-interval '10 days'
    and not exists(select from public.outbox where channel='build')
    and (select verified_at is null from public.organisation where official_domain='lifecycle.example.org')
    from app.cycle_review r join public.cycle_evidence e using(cycle_id)
    where r.cycle_id=t.c8(1439) and e.field='open_status';`),'t');
  assert.equal((await reply(delivered,'/reviews',82004)).status,200);
  const reviewList=sent.at(-1);
  assert.match(reviewList.text,/Open feedback/);
  const openReview=reviewList.reply_markup.inline_keyboard.flat()[0].callback_data;
  assert.equal(openReview,'reviews.open.'+reviewId);
  assert.equal((await callback(openReview)).status,200);
  const refreshed=sent.at(-1), publishNow=quick(refreshed,'Publish now');
  assert.match(publishNow,/^P\./);
  assert.notEqual(original,publishNow);
  assert.equal(await expiry(),expires);
  assert.equal((await callback('fb.done.'+ticket.id)).status,200);
  assert.equal((await callback(original)).status,200);
  assert.equal(await sql('select count(*) from public.publication_version where cycle_id=t.c8(1439);'),'0');
  for (let i=0;i<2;i++) assert.equal((await callback(publishNow)).status,200);
  assert.match(edits.at(-1).text,/Published to staging/);
  assert.equal(await sql("select count(*) from public.outbox where channel='build';"),'1');
  assert.equal(await sql('select count(*) from public.publication_version where cycle_id=t.c8(1439);'),'1');
  assert.deepEqual(JSON.parse(await sql("select doc->'application_guide' from public.v_public_cycle where cycle_id=t.c8(1439);")),reviewedGuide);
  assert.equal((await rpc('telegram_review_list',{p_chat_hash:sha(cfg.admin),p_offset:0})).total,0);
  await sql('rollback to savepoint manual_review;');
  console.log('PASS: prepared card → feedback hold → /reviews → replaced keyboard → one publish and build despite retry');
  // Use the same local Postgres transaction and real Edge router. Fake only the clock and provider HTTP.
  await sql(`\\i db/staging-research.sql
    create or replace function app.research_now() returns timestamp language sql stable as $$
      select current_setting('test.research_time')::timestamp
    $$;
    set local test.research_time='2031-03-01 06:05';`);
  assert.equal(await sql("select app.submit_chatgpt_research('2031-03-01','[]');"),'t');
  assert.equal(await sql("set local test.research_time='2031-03-01 06:30'; select app.enqueue_research_tick() is null;"),'t');
  const env = { TAVILY_API_KEY: nonce(), TAVILY_FREE_TIER_ENABLED:'true', GEMINI_API_KEY: nonce(),
    GEMINI_FREE_TIER_ENABLED:'true', DEEPSEEK_API_KEY: nonce(), AI_MONTHLY_BUDGET_USD:'0.0032' };
  const calls=[];
  const lead = {title:'Test Scholarship',url:'https://www.ng.emb-japan.go.jp/itpr_en/edu.html',
    evidence:'Test Scholarship applications open to Nigerians.'};
  const transport = async (url, init) => {
    const host = new URL(url).hostname;
    calls.push(host);
    if (host==='api.tavily.com') {
      assert.match(JSON.parse(init.body).query, /^scholarship /);
      return Response.json({results:[{...lead,content:lead.evidence}]});
    }
    if (host==='api.deepseek.com') return new Response(null,{status:429});
    if (host==='generativelanguage.googleapis.com') return Response.json({candidates:[
      {finishReason:'STOP',content:{parts:[{text:JSON.stringify({leads:[lead]})}]}}]});
    throw Error('Unknown provider');
  };
  for(const [day,provider] of [['02','gemini'],['06','gemini'],['10','search']]) {
    const request=JSON.parse(await sql(`set local test.research_time='2031-03-${day} 06:30';
      select app.enqueue_research_tick() as rid \\gset
      select to_jsonb(r) from pg_temp.requests r where id=:rid;`));
    const settings=provider==='search' ? { ...env, GEMINI_API_KEY:'', AI_MONTHLY_BUDGET_USD:'0' } : env;
    const invoke=()=>automation(new Request(request.url,{method:'POST',headers:request.headers}),
      {...cfg,enabled:false,research:name=>settings[name]??''},rpc,transport);
    const clock=mock.method(Date,'now',()=>Date.parse(`2031-03-${day}T05:30:00Z`));
    const result=await invoke().finally(()=>clock.mock.restore());
    assert.equal(result.status,200, `Research day ${day} (${provider}): ${await result.clone().text()}`);
    assert.deepEqual(await result.json(),{processed:1,provider,leads:1});
    assert.equal((await invoke()).status,403);
  }
  assert.deepEqual(calls,['api.tavily.com','api.deepseek.com','generativelanguage.googleapis.com',
    'api.tavily.com','generativelanguage.googleapis.com','api.tavily.com']);
  assert.equal(await sql("select count(*) from app.research_lead;"),'1');
  assert.equal(await sql("select count(*) from public.outbox where channel='build';"),'1');
  assert.equal(await sql("select app.research_status()->>'monthly_micros';"),'3200');
  console.log('PASS: ChatGPT empty receipt, fallback after silence, DeepSeek 429, Gemini, model-free search, budget, duplicate and replay');
} finally {
  pg.stdin.end('rollback;\n\\q\n');
}
