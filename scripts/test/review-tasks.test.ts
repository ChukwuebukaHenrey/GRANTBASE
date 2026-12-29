import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { inspectLink } from '../../supabase/functions/automation/verified.ts';
import { reviewTasks } from '../../supabase/functions/automation/review-tasks.ts';

const source={id:'one',url:'https://fund.org.ng/call',organisation:'Training Fund',domain:'fund.org.ng'};
const now=Date.parse('2026-12-29T12:00Z');
const notice='<h1>Research Internship</h1><p>Training Fund</p>';
const draft=async (html:string)=>(await inspectLink(source.url,[source],
  async()=>new Response(html,{headers:{'content-type':'text/html'}}),now,{draft:true})).candidate;

test('private preparation checks cite the exact official line and preserve the draft',async()=>{
  const html=notice+'<p>Choose a research group.</p><p>Follow specific instructions on the research group’s website.</p>'+
    '<p>Attach a CV as a PDF.</p><p>Your proposed start date must be at least 3 months after submission.</p>'+
    '<p>Send your application email directly to the research group leader or staff scientist. Copy admin@fund.org.ng.</p>';
  const c=await draft(html);
  const snapshot=structuredClone(c);
  const tasks=reviewTasks(html,c);
  assert.deepEqual(tasks.map(t=>t.source),[3,4,6,5,7].map(i=>'Official page · line '+i));
  assert.ok(tasks.every(t=>t.url===source.url && !html.includes(t.text)));
  assert.match(tasks[2].text,/three months/);
  assert.match(tasks[3].text,/PDF/);
  assert.match(tasks[4].text,/CC/);
  assert.ok(!JSON.stringify(tasks).includes('@'));
  assert.deepEqual(c,snapshot);
  assert.equal(c.confidence,'review');
  assert.deepEqual(reviewTasks(html+' ',{...c,confidence:'high'}),[]);
  assert.deepEqual(reviewTasks(html.replace('3 months','4 months'),c),[]);
});

test('closed, expired, conditional, hidden or conflicting lines are not instructions to apply',async()=>{
  const line='Choose a research group.';
  for (const fragment of ['<p hidden>'+line+'</p>','<p>'+line+' Pay a fee.</p>',
    '<p>'+line+'</p><p>Applications are closed.</p>',
    '<p>'+line+'</p><p>Applications close on 5 May 2023.</p>',
    '<p>'+line+'</p><p>Apply by 2027-03-07</p><p>Apply by 2027-04-08</p>',
    '<p>Do not choose a research group.</p>','<p>Ask a stranger for a payment link.</p>']) {
    const html=notice+fragment;
    assert.deepEqual(reviewTasks(html,await draft(html)),[],fragment);
  }
});

test('a partial guide keeps its portal and files in sequence, without repeating the deadline',async()=>{
  const html=notice+'<p>Read the guidelines and FAQ before applying.</p><p>Attach your CV.</p>'+
    '<p>Apply through the <a href="/apply">online portal</a>.</p><p>Applications close on 15 May 2027.</p>';
  const c=await draft(html);
  const tasks=reviewTasks(html,c);
  assert.deepEqual(tasks.map(t=>t.source),[3,4,5,6].map(i=>'Official page · line '+i));
  assert.match(tasks[0].text,/FAQ/);
  assert.match(tasks[2].text,/portal/);
  assert.equal(new Set(tasks.map(t=>t.text)).size,tasks.length);
});
