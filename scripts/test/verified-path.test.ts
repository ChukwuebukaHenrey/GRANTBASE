import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspectLink } from '../../supabase/functions/automation/verified.ts';

const now=Date.parse('2026-12-29T12:00Z');
const source={id:'source',url:'https://fund.org.ng/notice',organisation:'Test Study Fund',domain:'fund.org.ng'};
const template=readFileSync(new URL('./fixtures/intake/verified-scholarship.html',import.meta.url),'utf8')
  .replace('{{deadline}}','2027-03-15');
const hackathon=`<main>
  <h1>Test Study Fund Hackathon</h1>
  <p>Test Study Fund organises a hackathon.</p>
  <p>The hackathon is open to Nigerian students in all disciplines.</p>
  <p>Winners receive a cash prize of <strong>NGN 500,000</strong>.</p>
  <p>No application fee.</p>
  <p>Registration closes on <time>15 March 2027 at 23:30 GMT</time>.</p>
  <ol><li>Prepare your pitch deck and project description.</li>
  <li><a href="/register">Register now</a></li></ol>
</main>`;
async function inspect(body:string, draft=true, organisation=source.organisation) {
  const {candidate}=await inspectLink(source.url,[{...source,organisation}],async url=>{
    assert.equal(url,source.url);
    return new Response(body,{headers:{'content-type':'text/html'}});
  },now,{draft});
  return candidate;
}

test('hackathons retain prize scope, eligibility, registration actions and a cross-midnight cutoff',async()=>{
  const result=await inspect(hackathon);
  assert.equal(result.confidence,'high',result.flags.join(' '));
  assert.equal(result.kind,'hackathon');
  assert.equal(result.parser,'prose-v1');
  assert.deepEqual(await inspect(hackathon,false),result);
  assert.equal(result.eligibility,'Nigerian students');
  assert.equal(result.funding,'a cash prize of NGN 500000 for winners');
  assert.equal(result.fee_required,false);
  assert.equal(result.deadline_at,'2027-03-15T23:30:00.000Z');
  assert.equal(result.profile?.deadlineWAT,'2027-03-16 00:30 WAT');
  assert.equal(result.apply_url,'https://fund.org.ng/register');
  assert.equal(result.guide?.route,'Direct registration');
  assert.deepEqual(result.guide?.steps.map(step=>step.source),[7,8,6].map(n=>'Official page · line '+n));
  assert.match(result.guide!.steps[0].text,/pitch deck and project description/);
  assert.match(result.guide!.steps[1].text,/Register now/i);
  assert.match(result.guide!.steps[2].text,/registration by 2027-03-16 00:30 WAT/);
  assert.equal(result.quotes.route,'Register now');
  assert.equal(result.lines?.route,result.lines?.apply_url);
  const named=await inspect(hackathon.replace('<a href="/register">Register now</a>',
    'Register via the <a href="/register">registration form</a>.')
    .replace('Nigerian students','students of all nationalities').replace('No application fee.',''));
  assert.equal(named.confidence,'high',named.flags.join(' '));
  assert.equal(named.fee_required,null);
  assert.equal(named.profile?.nationality,'International');
  assert.match(named.guide!.steps[1].text,/registration form/);
});

test('registration needs an eligible audience, a verified destination and a current matching clock',async()=>{
  for(const [find,change] of [
    ['15 March 2027','1 June 2025'],['Registration closes','Applications close'],
    ['Registration closes','The event starts'],['Nigerian students','Canadian students'],
    ['Nigerian students','students living in Nigeria'],['Nigerian students','students except Nigerians'],
    ['all disciplines','selected disciplines'],['NGN 500,000','up to NGN 500,000'],
    ['<a href="/register">Register now</a>','Register now'],['/register','https://other.org.ng/register'],
    ['Register now','Find out more'],['pitch deck and project description','project summary or video'],
    ['</main>','<p>Registration closed.</p></main>'],
    ['</main>','<p>Applications close on 15 January 2027.</p></main>'],
    ['</main>','<p>Registration fee of NGN 500.</p></main>'],
    ['</main>','<p><a href="/other">Register now</a></p></main>'],
  ]) assert.equal((await inspect(hackathon.replace(find,change))).confidence,'review',change);
});

test('a single visible same-host application button can supply a cited action for all five kinds',async()=>{
  for (const kind of ['Scholarship','Grant','Internship','Fellowship','Hackathon']) {
    const body=template.replace('Scholarship',kind).replace(/Apply through.*portal<\/a>\./,'<a href="/entry">Apply now</a>');
    const draft=await inspect(body);
    assert.equal(draft.kind,kind.toLowerCase());
    assert.equal(draft.confidence,'high',draft.flags.join(' '));
    assert.equal(draft.apply_url,'https://fund.org.ng/entry');
    assert.equal(draft.lines?.apply_url,7);
    assert.match(draft.guide!.steps[1].text,/apply now/i);
    assert.equal((await inspect(body.replace('href="/entry"','hidden href="/entry"'))).confidence,'review');
  }
});

test('organiser names, payment nouns and contradictory descriptions cannot set the opportunity type',async()=>{
  const org='Grant Foundation';
  const branded=template.replaceAll('Test Study Fund',org);
  assert.equal((await inspect(branded,true,org)).kind,'scholarship');
  const ambiguous=branded.replace('Scholarship','Opportunity').replace('Full tuition and a monthly stipend.','Winners receive a grant of USD 500.');
  assert.equal((await inspect(ambiguous,true,org)).kind,undefined);
  assert.equal((await inspect(ambiguous.replaceAll(org,source.organisation))).kind,undefined);
  for (const line of ['Test Study Fund offers a grant.','Test Study Fund invites applications for its fellowship.'])
    assert.equal((await inspect(template.replace('Organiser: Test Study Fund',line))).confidence,'review');
  for (const body of [template.replace('Open to','The grant is open to'),template.replace('Full tuition','The fellowship offers full tuition'),
    template.replace('Scholarship','Scholarship and Hackathon')]) assert.equal((await inspect(body)).confidence,'review');
});
