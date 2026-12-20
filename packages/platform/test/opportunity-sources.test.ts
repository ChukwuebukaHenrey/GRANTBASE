import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { collectOpportunities, runOpportunitySources, sources } from '../src/opportunity-sources.ts';

const now = Date.parse('2026-12-20T18:00:00Z');
function repo(name = 'ML-For-Beginners', skills = false) {
  const org = skills ? 'skills' : 'microsoft';
  return {
    name, id: skills ? 445316705 : 343965132,
    owner:{login:org, id: skills ? 103777734 : 6154722, type:'Organization'},
    full_name:org + '/' + name, html_url:'https://github.com/' + org + '/' + name,
    fork:false, archived:false, private:false, disabled:false, visibility:'public',
    topics: skills ? ['skills-exercise','beginner'] : ['microsoft-for-beginners'],
    pushed_at:'2026-12-20T03:00:00Z', license:{spdx_id:'MIT'},
    description:'secret description', homepage:'https://other.example.org/',
  };
}
function search(...items: unknown[]) {
  return {incomplete_results:false, total_count:items.length, items};
}
function api(body: unknown) { return async () => Response.json(body); }

const term = `term:
  year: 2027
  number: 1
repo: cncf/mentoring
schedule:
  - key: proposals_open
    end: 2027-01-27
  - key: applications_open
    label: Mentee Applications Open
    start: 2027-02-03
    start_time: 00:00 UTC
    end: 2027-02-16
    end_time: 23:59 UTC
  - key: term_start
    start: 2027-03-08
`;

function calendar(yaml = term, changed = false) {
  const file = {type:'file', name:'2027-t1.yml', sha:'a'.repeat(40), size:yaml.length,
    path:'programs/lfx-mentorship/automation/terms/2027-t1.yml', download_url:'https://other.example.org/'};
  const calls: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.deepEqual([...new Headers(init?.headers).keys()].sort(), ['accept','user-agent']);
    assert.ok(init?.signal);
    calls.push(String(url));
    if (url === sources.cncf.url) return Response.json([file,{name:'../../escape.yml'},{name:'README.md'}]);
    return Response.json({...file,sha:(changed?'b':'a').repeat(40),encoding:'base64',content:btoa(yaml)});
  };
  return {fetcher,calls};
}

test('CNCF collects only the mentee window and constructs the two approved REST paths', async () => {
  const {fetcher,calls} = calendar();
  const batch = await collectOpportunities('cncf', fetcher, now);
  assert.deepEqual(calls,[sources.cncf.url,sources.cncf.url.replace('?ref=main','/2027-t1.yml?ref=main')]);
  assert.deepEqual(batch,{result:'ok',leads:[{
    external_id:'lfx-2027-t1', title:'CNCF LFX Mentorship 2027 – Term 1',
    url:'https://github.com/cncf/mentoring/tree/main/programs/lfx-mentorship/2027/01-Mar-May',
    opens_at:'2027-02-03T00:00:00Z', closes_at:'2027-02-16T23:59:00Z',
  }]});
});

test('malformed, changed or ambiguous calendars never substitute project or programme dates', async () => {
  for (const yaml of [term.replace('2027-02-16','2027-02-30'),term.replace('23:59','24:00'),
    term.replace('applications_open','no_applications'), term.replace('00:00 UTC','TBD'),
    term.replace('2027-02-16','2027-02-02'), term.replace('2027-02-03','2026-02-03'),
    term.replace('term_start','applications_open'),term.replace('repo: cncf/mentoring','repo: private/fork')]) {
    assert.deepEqual(await collectOpportunities('cncf',calendar(yaml).fetcher,now),{result:'invalid_feed',leads:[]});
  }
  assert.equal((await collectOpportunities('cncf',calendar(term,true).fetcher,now)).result,'invalid_feed');
  for (const time of ['2026-06-01','2027-02-16T23:59:00Z']) {
    assert.deepEqual(await collectOpportunities('cncf',calendar().fetcher,Date.parse(time)),{result:'ok',leads:[]});
  }
});

test('only distinct, current and openly licensed official courses survive', async () => {
  const disabled = [{fork:true},{archived:true},{disabled:true},{private:true},{visibility:'internal'},
    {license:{spdx_id:'NOASSERTION'}},{license:null},{topics:[]},
    {pushed_at:'2023-01-01T12:00:00Z'},{pushed_at:'2027-01-01T12:00:00Z'}];
  const batch = await collectOpportunities('microsoft', api(search(
    ...disabled.map(change=>({...repo(),...change})),repo('ForBeginners'),repo(),repo(),
    {...repo('AI-For-Beginners'),id:344190478},
  )),now);
  assert.equal(batch.result,'ok');
  assert.deepEqual(batch.leads.map(lead => lead.title),['Microsoft ML for Beginners','Microsoft AI for Beginners']);
  assert.deepEqual(batch.leads[0],{external_id:'repo-343965132',title:'Microsoft ML for Beginners',url:repo().html_url});
  const skills = await collectOpportunities('skills',api(repo('introduction-to-github',true)),now);
  assert.deepEqual(skills.leads,[{external_id:'repo-445316705',title:'GitHub Skills – Introduction to GitHub',
    url:'https://github.com/skills/introduction-to-github'}]);
});

test('wrong owner, mixed response, truncated search, invalid calendar and unrelated GitHub links are rejected', async () => {
  for (const body of [null, {incomplete_results:true,items:[],total_count:0}, {...search(),total_count:1},
    search({...repo(),owner:{...repo().owner,id:42}}), search(repo(),{...repo(),html_url:'https://github.com/other/fake'}),
    search({...repo(),pushed_at:'2026-09-31T12:00:00Z'}), search(...Array(31).fill(repo()))]) {
    assert.deepEqual(await collectOpportunities('microsoft',api(body),now),{result:'invalid_feed',leads:[]});
  }
  assert.equal((await collectOpportunities('skills',api(repo('other',true)),now)).result,'invalid_feed');
});

test('denials, rate limits, redirects and oversized responses are distinct and contain no imported data', async () => {
  for (const [status,expected] of [[401,'denied'],[403,'denied'],[429,'unreachable'],[301,'unreachable'],[502,'unreachable']] as const) {
    assert.deepEqual(await collectOpportunities('skills',async()=>new Response('private',{status})),{result:expected,leads:[]});
  }
  const limited = async()=>new Response(null,{status:403,headers:{'x-ratelimit-remaining':'0'}});
  assert.equal((await collectOpportunities('skills',limited)).result,'unreachable');
  for (const response of [
    Response.json(repo(),{headers:{'content-length':'262145'}}),
    Response.json('x'.repeat(262145)),
    new Response('<html>'),
    new Response('{',{headers:{'content-type':'application/json'}}),
  ]) {
    assert.deepEqual(await collectOpportunities('skills',async()=>response),{result:'invalid_feed',leads:[]});
  }
});

test('dispatch verifies claim URLs and isolates upstream failures without exposing data', async () => {
  const calls:string[] = [];
  const summary = await runOpportunitySources(async (name,args) => {
    if (name === 'claim_opportunity_sources') return [
      {key:'cncf',url:'https://other.example.org',lease:'1'},
      {key:'skills',url:sources.skills.url,lease:'2'},
      {key:'microsoft',url:sources.microsoft.url,lease:'3'},
    ];
    assert.equal(name,'finish_opportunity_source');
    assert.deepEqual(args?.p_leads,[]);
    return 0;
  },async url => {
    calls.push(String(url));
    if (url === sources.skills.url) throw new Error('upstream response');
    return Response.json(search());
  });
  assert.deepEqual(calls,[sources.skills.url,sources.microsoft.url]);
  assert.deepEqual(summary,{added:0,checked:2,failed:2});
});

test('deployment pins exactly the same source URLs and ids as the adapters',() => {
  const sql = readFileSync(new URL('../../../db/staging-api-sources.sql',import.meta.url),'utf8');
  for (const src of Object.values(sources)) {
    assert.ok(sql.includes("'" + src.id + "'"));
    assert.ok(sql.includes("'" + src.url + "'"));
  }
});
