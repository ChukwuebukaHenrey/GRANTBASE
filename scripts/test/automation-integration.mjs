// After npm run test:db. Real SQL and Edge handler, no external requests.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mock } from 'node:test';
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
async function fixture(url, options) {
  if (url === source) return new Response('<h1>Example University Scholarship</h1><p>Open to Nigerian students in all fields of study.</p>'+
    '<p>Full tuition and a monthly stipend.</p><p>Application deadline: '+deadline+'</p><p>No application fee.</p>',
    {headers:{'Content-Type':'text/html'}});
  const method = url.split('/').pop();
  assert.equal(url, 'https://api.telegram.org/bot'+cfg.token+'/'+method);
  assert.ok(['sendMessage','answerCallbackQuery','editMessageReplyMarkup'].includes(method));
  if (method === 'sendMessage') sent.push(JSON.parse(options.body));
  return Response.json({ok:true,result:true});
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
  for (let i=0; i<2; i++) {
    const request = JSON.parse(await sql('select app.enqueue_scholarship_tick() as rid \\gset\nselect to_jsonb(r) from pg_temp.requests r where id=:rid;'));
    assert.equal(new URL(request.url).pathname, '/functions/v1/automation/tick');
    const tick = () => automation(new Request(cfg.origin+'/automation/tick',{method:'POST',headers:request.headers}), cfg,rpc,fixture);
    const result = await tick();
    assert.equal(result.status,200);
    assert.deepEqual(await result.json(),{processed:1});
    assert.equal((await tick()).status,403);
    assert.equal(sent.length,i);
  }
  assert.equal(sent[0].chat_id,cfg.admin);
  assert.match(sent[0].text,/Example University Scholarship/);
  const approve = sent[0].reply_markup.inline_keyboard.flat().find(b=>b.text==='Approve');
  assert.ok(approve && Buffer.byteLength(approve.callback_data)<=64, 'Expected a Telegram-compatible approval');
  assert.equal(await sql("select count(*) from public.outbox where channel='build';"),'0');
  const callback = () => automation(new Request(cfg.origin+'/automation/telegram',{method:'POST',
    headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':cfg.secret},
    body:JSON.stringify({callback_query:{id:'one',from:{id:12345,is_bot:false},message:{message_id:12,
      chat:{id:12345,type:'private'},from:{id:312345,is_bot:true}},data:approve.callback_data}})}),cfg,rpc,fixture);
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
