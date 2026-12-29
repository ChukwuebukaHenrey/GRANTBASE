import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkedPage,checkPolicy,checkTerms,pinnedAddress,policyUrl,publicLink,publicRead,withoutTags} from '../../supabase/functions/automation/access.ts';
import {currentProof,inspectOwner,sourceCommand} from '../../supabase/functions/automation/owner.ts';
import {sha} from '../../supabase/functions/automation/telegram.ts';
import {readFile} from 'node:fs/promises';

const url='https://fund.org.ng/awards/programme';
const terms='https://fund.org.ng/terms';
const grant='Automated access is permitted. Commercial reuse of facts is allowed.';
const robots='User-agent: *\nDisallow: /private/';
const stub=(rules=robots,policy=grant,html='<p>Applicant deadline</p>'):typeof fetch=>async input=>{
  switch (String(input)) {
    case url:return new Response(html,{headers:{'content-type':'text/html'}});
    case terms:return new Response(policy);
    case 'https://fund.org.ng/robots.txt':return new Response(rules);
    default:throw Error('Unexpected URL');
  }
};
const none=async()=>{throw Error('Unexpected call');};

test('new notice intake preserves the exact public URL, discards only tracking and refuses ambiguous input',async()=>{
  assert.equal(withoutTags(url+'?utm_source=a&utm_medium=tg'),url);
  for(const bad of ['http://fund.org.ng/test','https://localhost/a','https://10.0.0.1/a','https://[::1]/a',
    'https://fund.org.ng@other.org/a','https://bit.ly/notice','https://devpost.com/event','https://www.worldphoto.org/notice',
    'https://www.campusfrance.org/notice','https://a.lan/a',url+'?utm_source=tg&award=1',url+'#secret',url+'/..',
    url+'/private/file', url+'/session/id', url+'/magic-link/value',url+'/'+'x-y-'.repeat(30),
    url+'/%2fprivate',url+'/'+'a'.repeat(48),url+'?secret=123','https://fund.org.ng:8443/s']) {
    assert.equal(publicLink(withoutTags(bad)),false,bad);
    await assert.rejects(publicRead(bad),/safe public/);
  }
  assert.equal(publicLink(url),true);
  assert.equal(publicLink(url+'/funding-opportunities-for-students-in-science-and-engineering-2027'),true);
  assert.equal(policyUrl(url,terms),true);
  for (const bad of [url,url+'/application','https://www.fund.org.ng/terms','https://other.org/terms']) assert.equal(policyUrl(url,bad),false);
});

test('the DNS request only contains the hostname and every address must be public IPv4',async()=>{
  const dns=(...addresses:string[]):typeof fetch=>async (input,opts)=>{
    assert.equal(String(input),'https://cloudflare-dns.com/dns-query?type=A&name=fund.org.ng');
    assert.equal(opts?.credentials,'omit');
    assert.equal(opts?.redirect,'error');
    return Response.json({Status:0,Answer:addresses.map(data=>({type:1,data}))});
  };
  const lookup=(...addresses:string[])=>pinnedAddress('fund.org.ng',dns(...addresses));
  assert.equal(await lookup('1.1.1.1','8.8.8.8'),'1.1.1.1');
  await assert.rejects(lookup(),/public IPv4/);
  for(const ip of ['10.1.2.3','127.0.0.1','172.31.1.1','100.64.0.1','169.254.169.254','192.168.1.1',
    '192.0.2.3','198.19.1.2','203.0.113.12','224.0.0.1','::1','nonsense'])
    await assert.rejects(lookup('1.1.1.1',ip),/public IPv4/);
  await assert.rejects(pinnedAddress('fund.org.ng',async()=>new Response(null,{status:503})),/confirm/);
});

test('robots and terms must independently permit both reading and reuse',async()=>{
  checkTerms(grant);
  checkTerms('Contact the publisher about licensing.','AUTH-23');
  for (const blocked of ['All rights reserved.','Commercial reuse is prohibited.','Scraping is banned.',
    'Scraping is not permitted.','These terms cover internal users only.','Creative Commons BY-NC 4.0'])
    assert.throws(()=>checkTerms(grant+' '+blocked,'AUTH-23'),/restrictions/);
  for(const unclear of ['CC BY 4.0','Automated reading is allowed.','Automated access is permitted for search engines. Commercial use is permitted.'])
    assert.throws(()=>checkTerms(unclear),/explicit/);
  await assert.rejects(checkPolicy(url,'https://other.org/terms',none),/same host/);
  for(const rules of ['User-agent: *\nDisallow: /awards/*','User-agent: GrantBaseScholarships\nDisallow: /terms',
    'User-agent: *\nCrawl-delay: 10','Not a robots file'])
    await assert.rejects(checkPolicy(url,terms,stub(rules)),/publisher|Publisher/);
  const hash=await checkPolicy(url,terms,stub());
  assert.match(hash,/^[a-f0-9]{64}$/);
  assert.notEqual(await checkPolicy(url,terms,stub(robots,grant+' Welcome.')),hash);
  assert.notEqual(await checkPolicy(url,terms,stub(robots+'\nDisallow: /archive')),hash);
});

test('a blocked or non-HTML response cannot be used as an official notice',async()=>{
  for (const html of ['<meta name="robots" content="noindex">','<base href="/change/">'])
    await assert.rejects(checkedPage(url,stub(robots,grant,html)),/indexing/);
  await assert.rejects(checkedPage(url,async()=>new Response('<p>Terms</p>',{headers:{'X-Robots-Tag':'noarchive'}})),/restricts/);
  await assert.rejects(checkedPage(url,async()=>new Response('plain text')),/HTML/);
  await assert.rejects(checkedPage(url,async()=>Response.redirect('https://other.org/notice')),/redirects/);
});

test('owner source commands send a role, publisher and an optional reference only',async()=>{
  const cfg={token:'',admin:'22222',secret:'',origin:''};
  const call=(text:string,rpc:Parameters<typeof sourceCommand>[2]=none)=>
    sourceCommand({text,updateId:42,sentAt:1234},cfg,rpc,async()=>true);
  assert.equal(await call(url),false);
  assert.equal(await call('/source 1234bad1 official http://localhost/terms Fund'),true);
  let requests=0;
  assert.equal(await call('/source 1234bad1 lead '+terms+' Award Index | PERMIT-02',async(name,args)=>{
    requests++;
    assert.equal(name,'request_intake_terms');
    assert.deepEqual(args,{p_ref:'1234bad1',p_role:'lead',p_terms:terms,p_name:'Award Index',p_update:42,
      p_agreement:'PERMIT-02',p_chat_hash:sha(cfg.admin)});
    return true;
  }),true);
  assert.equal(requests,1);
});

test('approval distinguishes changed evidence from a transient failure and a spent callback',async()=>{
  const args={p_id:'id',p_nonce_hash:'nonce',p_chat_hash:'chat'};
  const hash=await checkPolicy(url,terms,stub());
  const page=sha(url+'\n'+await checkedPage(url,stub()));
  const proof={target:url,hash:page,sources:[{url,terms,hash}]};
  const check=(read:typeof fetch)=>currentProof(args,async()=>proof,read);
  assert.equal(await check(stub()),'current');
  assert.equal(await check(stub(robots,grant,'<p>Changed</p>')),'stale');
  assert.equal(await check(stub(robots,grant+' Policy updated.')),'stale');
  assert.equal(await check(stub(robots,'No automated access.')),'stale');
  assert.equal(await check(async()=>new Response(null,{status:503})),'retry');
  assert.equal(await currentProof(args,async()=>null,none),'inactive');
  assert.equal(await currentProof(args,async()=>({stale:true}),none),'stale');
  assert.equal(await currentProof(args,async()=>({...proof,legacy:true,sources:[]}),stub()),'current');
});

test('expired notices cannot turn into an approvable partial draft',async()=>{
  const raw=await readFile(new URL('./fixtures/intake/verified-scholarship.html',import.meta.url),'utf8');
  for (const [html,expected] of [
    [raw.replace('{{deadline}}','2020-01-01T12:00Z'),/deadline has passed/],
    [raw.replace('Application deadline: {{deadline}}','Applications are now closed.'),/closed or withdrawn/],
  ] as const) {
    const read=stub(robots,grant,html);
    const scope={id:'scope',terms,name:'Test Study Fund',lead:false,hash:await checkPolicy(url,terms,read)};
    await assert.rejects(inspectOwner({p_id:'id',p_chat_hash:'chat',p_lease:'lease'},
      {target:url,scope,corrections:[]},url,async name=>{
        assert.equal(name,'bind_owner_page');
        return {organisation:scope.name,domain:'fund.org.ng',url,id:'source',revision:'revision',lead:false};
      },read,async()=>true),expected);
  }
});

test('copyright notices in footers apply even with affirmative main policy text',async()=>{
  const html=(text:string)=>new Response(text,{headers:{'content-type':'text/html'}});
  const restricted='<footer><span>All rights</span> reserved.</footer>';
  const read:typeof fetch=async input=>input===terms?html('<p>'+grant+'</p>'+restricted):stub()(input);
  await assert.rejects(checkPolicy(url,terms,read,'PERMIT-4'),/restrictions/);
  assert.throws(()=>checkTerms('Welcome to our university.','PERMIT-4'),/explicit/);
  await assert.rejects(checkedPage(url,async()=>html('<main>Open grant</main>'+restricted)),/copyright/);
  await assert.rejects(checkedPage(url,async()=>html('<footer>Commercial reuse is prohibited.</footer>')),/copyright/);
  assert.match(await checkedPage(url,async()=>html('<main>Open grant</main><footer>© Study Fund</footer>')),/Open grant/);
});
