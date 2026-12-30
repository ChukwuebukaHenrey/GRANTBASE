import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkLinks} from '../../supabase/functions/dispatcher/link-checks.ts';

const url = 'https://phd.pages.ista.ac.at/scientific-internships/';
const excerpt = 'Applications close on 11 January 2027';
const target = {cycle_id:'cycle',version_id:'9007199254740993', claimed_at:'2026-12-20', url, excerpt, registration:false};
const html = (body: string) => new Response(body,{ headers:{'Content-Type':'text/html; charset=UTF-8'} });
const full = (body: string) => html('<html><body>' + body + ' Public information.'.repeat(20) + '</body></html>');

function batch(rows: unknown[], stale = 0) {
  const outcomes:string[] = [];
  const rpc = async (name:string,args?:Record<string,unknown>) => {
    if (name === 'claim_link_checks') return {data:rows,error:null};
    assert.equal(name,'record_link_checks');
    const results = args?.p_results as {outcome:string}[];
    for (const row of results) {
      assert.deepEqual(Object.keys(row).sort(), ['claimed_at','cycle_id','outcome','version_id']);
      outcomes.push(row.outcome);
    }
    return {data:results.length - stale,error:null};
  };
  return {rpc,outcomes};
}

test('Only exact reviewed URLs get credential-free requests, deduplicated across listings', async () => {
  const unsupported = [url+'?tracking',url+'#section',url+'other',url.replace('https:','http:'),
    url.replace('phd','other'),url.replace('phd','user@phd'),
    null,'https://training.vbc.ac.at/how-to-apply/','https://www.ycombinator.com/apply','https://devpost.com/','https://127.0.0.1/','https://vc4a.com/listings'];
  const db = batch([target, {...target,cycle_id:'b'}, ...unsupported.map(url=>({...target,url}))],1);
  let calls = 0;
  const result = await checkLinks(db,async (input, init) => {
    calls++;
    assert.equal(input,url);
    assert.equal(init?.method,'GET');
    assert.equal(init?.redirect,'manual');
    assert.equal(init?.credentials,'omit');
    assert.ok(init?.signal);
    assert.deepEqual([...new Headers(init?.headers).keys()],['accept','user-agent']);
    return full('Applications <b>close</b> on 11&nbsp;January 2027.');
  });
  assert.equal(calls,1);
  assert.deepEqual(db.outcomes,['matched','matched',...unsupported.map(()=>'skipped')]);
  assert.deepEqual(result,{claimed:14,requests:1,recorded:13,skipped:12,stale:1});
});

test('Status and request failures remain distinct, with no redirect or immediate retry',async () => {
  for (const [status, outcome] of [[404,'missing'],[410,'gone'],[403,'blocked'],[429,'blocked'],
      [302,'redirect'],[503,'unavailable'],[206,'partial'],[0,'unavailable']] as const) {
    const db = batch([target]);
    let calls = 0;
    await checkLinks(db,async () => {
      calls++;
      if (!status) throw new Error('private');
      return new Response('private',{status,headers:{Location:'https://devpost.com/'}});
    });
    assert.equal(calls,1);
    assert.deepEqual(db.outcomes,[outcome]);
  }
});

test('Only substantive current wording can trigger evidence review',async () => {
  const registration = {...target,registration:true,excerpt:'Register for AWS Educate'};
  for (const [row, response, outcome] of [
    [target, full('<script>'+excerpt+'</script>Applications close on 18 January 2027.'), 'changed'],
    [target, full('<!--'+excerpt+'-->Applications close on 17 January 2027.'), 'changed'],
    [registration, full('Register for AWS Educate'), 'matched'],
    [registration, full('Registration is now closed'), 'changed'],
    [registration, full('Registration is now closed. Register for AWS Educate.'), 'partial'],
    [target, full('Applications. Loading…'), 'partial'],
    [target, full(excerpt + ' '.repeat(530000)), 'partial'],
    [{...registration,excerpt:'Apply now'}, full('Register'), 'reachable_only'],
    [{...target,excerpt:null}, full('Registration'), 'reachable_only'],
    [target, full('Access denied'), 'partial'],
    [target, html('<div></div><script>'+excerpt+'</script>'), 'partial'],
    [target, html('<html><body>'+excerpt+'</body></html>'), 'partial'],
    [target, html('<html><body>'+excerpt+' Public information.'.repeat(20)), 'partial'],
    [target, html('<html><body>'+excerpt+' Public information.'.repeat(20)+'<!-- </body></html> -->'), 'partial'],
    [target, html('Deadline '.repeat(64000)+excerpt), 'partial'],
    [target, html('Deadline '.repeat(99)), 'partial'],
    [target, new Response('Documents'), 'partial']
  ] as const) {
    const db = batch([row]);
    await checkLinks(db,async () => response);
    assert.deepEqual(db.outcomes,[outcome]);
  }
});

test('Database failure stops work, an empty claim is idle',async () => {
  const failed = {rpc:async () => ({error:'private',data:null})};
  const never = async () => assert.fail('unexpected fetch');
  await assert.rejects(checkLinks(failed,never), /^Error: Link checks unavailable$/);
  assert.equal((await checkLinks(batch([]),never)).requests,0);
  await assert.rejects(checkLinks({rpc:async name => name==='claim_link_checks' ?
    {data:[target],error:null} : failed.rpc()},async () => full(excerpt)), /results unavailable/);
});
