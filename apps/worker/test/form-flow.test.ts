import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, type Db, type Env } from '../src/index.ts';
import { onRequest } from '../src/staging-pages.ts';

const origin = 'https://grantbase-staging.pages.dev';
const cycle = '00000000-0000-0000-0000-000000000011';
const enquiry = { org_name:'Student club', contact_name:'Test Person', product:'other', contact_email:'rehearsal@example.invalid', message:'on' };
const report = { cycle_id:cycle, field:'other', note:'staging report' };
const suggestion = { org_name:'Student club', title:'Scholarship', contact_email:'rehearsal@example.invalid', official_url:'https://example.invalid/open' };

// In-process Pages -> Worker -> mocked siteverify and database. No external requests.
function rehearsal() {
  const calls: {fn:string; args:Record<string,unknown>}[] = [];
  const replies: Record<string, unknown> = { submit_report:{status:'received'}, submit_listing:42, submit_enquiry:7,
    staging_digest_enabled:true, subscribe_request:{status:'pending_confirmation'} };
  const checks: string[] = [];
  const counts = new Map<string, number>();
  const env: Env = {
    SITE_ORIGIN:origin, TURNSTILE_SECRET:'fixture', TURNSTILE_REQUIRE_ACTION:'1', IP_HASH_SECRET:'fixture',
    RATE_LIMITER:{limit: async ({key})=>{
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key,next);
      return {success: next <= 10};
    }},
    SUPABASE_URL:'https://fixture.invalid', SUPABASE_SERVICE_KEY:'fixture', UNSUBSCRIBE_SECRET:'fixture',
    PAYSTACK_SECRET:'fixture', EMAIL_WEBHOOK_SECRET:'fixture', CONSENT_TEXT_VERSION:'fixture',
  };
  const db: Db = {async rpc(fn,args) {
    calls.push({fn,args});
    const reply = replies[fn];
    if (reply instanceof Error) throw reply;
    return reply as never;
  }};
  const fetcher: typeof fetch = async (_, init)=>{
    const action = String((init!.body as FormData).get('response'));
    checks.push(action);
    return Response.json(action === 'bad-response' ? null : {success:true, hostname:new URL(origin).hostname, action});
  };
  const relay = (request: Request) => onRequest({ request,
    env:{STAGING_EDGE:{fetch:async req=>handle(req,env,{db,fetcher,log:()=>{}})}},
  });
  const send = (route: string, data: Record<string,unknown>, token = route, ip = '192.0.2.4') => relay(
    new Request(origin+'/api/'+route, { method:'POST', headers:{'CF-Connecting-IP':ip,'Content-Type':'application/json'}, body:JSON.stringify({...data,turnstile:token}) }),
  );
  return {send,relay,calls,checks,replies,env};
}

test('staging relays valid reports, duplicate acknowledgements, unknown cycles and enquiry receipts', async ()=>{
  const {send,replies,calls} = rehearsal();
  const ok = await send('report', report);
  assert.equal(ok.status,202);
  assert.deepEqual(await ok.json(),{status:'received'});
  assert.equal(calls[0].args.p_note,report.note);
  assert.equal(calls[0].args.p_field,'other');
  assert.ok(calls[0].args.p_reporter_hash && !String(calls[0].args.p_reporter_hash).includes('192.0.2.4'));
  replies.submit_report = {status:'duplicate'};
  assert.deepEqual(await (await send('report',report)).json(),{status:'received'});
  replies.submit_report = {status:'unknown_cycle'};
  assert.equal((await send('report',report)).status,404);
  assert.deepEqual(await (await send('enquiry',enquiry)).json(), {reference:'E-7'});
  assert.equal(calls[3].args.p_message,'on');
  assert.deepEqual(await (await send('submit',suggestion)).json(), {reference:'S-42'});
});

test('rate limit is scoped to one form and network, rejects before verification or writes',async()=>{
  const {send,calls,checks}=rehearsal();
  for (let i=0;i<10;i++) assert.equal((await send('enquiry',enquiry)).status,202);
  const blocked=await send('enquiry',enquiry);
  assert.equal(blocked.status,429);
  assert.equal(blocked.headers.get('Retry-After'),'60');
  assert.equal(calls.length,10);
  assert.equal(checks.length,10);
  assert.equal((await send('report',report)).status,202);
  assert.equal((await send('enquiry',enquiry,'enquiry','192.0.2.8')).status,202);
});

test('unverified, oversized, invalid and mismatched forms do not reach the database', async()=>{
  const {send,calls,checks}=rehearsal();
  assert.equal((await send('report',report,'enquiry')).status,403);
  assert.equal((await send('enquiry',enquiry,'bad-response')).status,503);
  assert.equal((await send('report',{...report,note:'a'.repeat(1001)})).status,422);
  assert.equal((await send('enquiry',{...enquiry,product:'unsupported'})).status,422);
  assert.equal((await send('submit',{...suggestion,official_url:'https://'})).status,422);
  assert.equal((await send('submit',{...suggestion,kind:42})).status,422);
  const before = checks.length;
  assert.equal((await send('enquiry',{...enquiry,other:'₦'.repeat(3000)})).status,400);
  assert.equal(checks.length,before);
  assert.deepEqual(calls,[]);
});

test('missing or invalid database receipts never claim success',async()=>{
  const {send,replies}=rehearsal();
  const subscribe = { email:'reader@example.invalid', consent:true };
  for (const reply of [null, {}, {status:'error'}]) {
    replies.subscribe_request = reply;
    assert.equal((await send('subscribe', subscribe)).status,503);
  }
  replies.submit_enquiry = null;
  replies.submit_listing = -1;
  replies.submit_report = {status:'unavailable'};
  assert.equal((await send('enquiry',enquiry)).status,503);
  assert.equal((await send('submit',suggestion)).status,503);
  assert.equal((await send('report',report)).status,503);
});

test('each form requires its own service settings before consuming a verification token', async()=>{
  const {send,checks,calls,env}=rehearsal();
  env.UNSUBSCRIBE_SECRET = '';
  assert.equal((await send('subscribe',{email:'reader@example.invalid',consent:true})).status,503);
  env.IP_HASH_SECRET = '';
  assert.equal((await send('report',report)).status,503);
  assert.deepEqual(calls,[]);
  assert.deepEqual(checks,[]);
  // Staging submissions and enquiries remain available while email is paused.
  assert.equal((await send('submit',suggestion)).status,202);
  assert.equal((await send('enquiry',enquiry)).status,202);
  env.TURNSTILE_SECRET = '';
  assert.equal((await send('enquiry',enquiry)).status,503);
  assert.deepEqual(checks,['submit','enquiry']);
});

test('staging digest signup requires a true server switch before verifying Turnstile or requesting consent', async () => {
  const {send,checks,calls,replies} = rehearsal();
  const subscription = { email: 'reader@example.invalid', consent: true, cadence: 'daily' };
  for (const off of [false, null, 'true', new Error('unavailable')]) {
    replies.staging_digest_enabled = off;
    assert.equal((await send('subscribe', subscription)).status, 503);
  }
  assert.deepEqual(checks, []);
  assert.deepEqual(calls, Array.from({ length: 4 }, () => ({ fn: 'staging_digest_enabled', args: {} })));

  replies.staging_digest_enabled = true;
  const response = await send('subscribe', subscription);
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { status: 'check_your_email' });
  assert.deepEqual(checks, ['subscribe']);
  assert.deepEqual(calls.slice(-2).map(({fn}) => fn), ['staging_digest_enabled', 'subscribe_request']);
});

test('only an explicit, verified daily signup uses the daily consent version', async () => {
  const {send,calls,env} = rehearsal();
  const subscription = { email: 'reader@example.invalid', consent: true };
  for (const payload of [subscription, { ...subscription, cadence: 'weekly' }, { ...subscription, cadence: 'daily' }]) {
    assert.equal((await send('subscribe', payload)).status, 202);
  }
  for (const cadence of ['', 'monthly', null, ['daily']]) {
    assert.equal((await send('subscribe', { ...subscription, cadence })).status, 422);
  }
  const daily = { ...subscription, cadence: 'daily' };
  assert.equal((await send('subscribe', { ...daily, consent: false })).status, 422);
  assert.equal((await send('subscribe', daily, 'enquiry')).status, 403);

  const requests = calls.filter(({fn}) => fn === 'subscribe_request');
  assert.deepEqual(requests.map(({args}) => args.p_text_version), [env.CONSENT_TEXT_VERSION, env.CONSENT_TEXT_VERSION, 'digest-daily-v1']);
  assert.deepEqual(requests.map(({args}) => args.p_purposes), [['digest_email'], ['digest_email'], ['digest_email']]);
});

test('staging relays confirmation and one-click unsubscribe while signup is paused', async () => {
  const {relay,calls,replies} = rehearsal();
  const token = 'ABCDEFGHIJKLMNOPQRSTUV';
  replies.staging_digest_enabled = false;
  replies.subscribe_confirm = 'active';
  replies.unsubscribe = 'unsubscribed';

  const page = await relay(new Request(`${origin}/confirm?token=${token}`));
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('Referrer-Policy'), 'no-referrer');
  assert.match(await page.text(), /Confirm your digest subscription<\/h1><form method="post" action="\/confirm">/);
  const unsubscribe = await relay(new Request(`${origin}/u/${token}`));
  assert.equal(unsubscribe.status, 200);
  assert.match(await unsubscribe.text(), /Unsubscribe from the digest\?/);
  assert.deepEqual(calls, []);

  const confirm = (body: URLSearchParams) => relay(new Request(`${origin}/confirm`, { method: 'POST', body }));
  assert.equal((await confirm(new URLSearchParams())).status, 400);
  const r = await confirm(new URLSearchParams({token}));
  assert.equal(r.status, 200);
  assert.match(await r.text(), /You will receive the digest at the frequency you chose/);
  replies.subscribe_confirm = 'invalid_or_used';
  assert.equal((await confirm(new URLSearchParams({token}))).status, 410);

  const u = await relay(new Request(`${origin}/u/${token}`, { method: 'POST', body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }) }));
  assert.equal(u.status, 200);
  assert.equal(u.headers.get('Referrer-Policy'), 'no-referrer');
  assert.match(await u.text(), /The digest will stop for any subscription linked to this request/);
  assert.deepEqual(calls, ['subscribe_confirm', 'subscribe_confirm', 'unsubscribe'].map((fn) => ({ fn, args: { p_token: token } })));
});
