import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discover, type Source } from '../../supabase/functions/automation/extract.ts';

const source: Source = {id:'source',url:'https://fund.org.ng/scholarships',organisation:'Study Fund',domain:'fund.org.ng'};
const future = new Date(Date.now()+95*86400000).toISOString().slice(0,10);
const eligibility = 'Open to Nigerian students in all fields of study.';
const funding = 'Full tuition and a monthly stipend.';
const deadline = 'Application deadline: ' + future;
const fee = 'No application fee.';
const body = [eligibility,funding,deadline,fee].map(line => '<p>'+line+'</p>').join('');
const title = 'Study Fund Scholarship';
const html = '<h1>'+title+'</h1>'+body;
const fetchText = (content:string,type='text/html') => async () => new Response(content,{headers:{'Content-Type':type}});
const find = (content:string,type?:string) => discover(source,{fetcher:fetchText(content,type)});

test('official HTML uses source evidence, omits invisible text and skips AI', async () => {
  let uses = 0;
  const rows = await discover(source, {fetcher:fetchText(html+'<p hidden>Not open</p><script>Pay a deposit</script>'),
    ai:async () => { uses++; return null; }});
  assert.equal(uses,0);
  assert.equal((await find(html.replace(fee,'No application fee is required.')))[0].confidence,'high');
  assert.deepEqual(rows,[{url:source.url,title,organiser:source.organisation,eligibility,funding,deadline_on:future,
    fee_required:false, quotes:{eligibility,funding,deadline,fee},flags:[],confidence:'high'}]);
});

test('RSS and Atom retain entry evidence and never follow embedded links', async () => {
  const item = (href:string) => '<item><title>'+title+'</title><link>'+href+'</link><description><![CDATA['+body+']]></description></item>';
  const xml = '<rss><channel>'+[source.url,source.url+'#share','https://devpost.com/test','https://sub.fund.org.ng/item',
    'http://fund.org.ng/a','https://other.com/test','https://fund.org.ng:443/a'].map(item).join('')+'</channel></rss>';
  let calls = 0;
  const rows = await discover(source,{fetcher:async (url,init) => {
    calls++; assert.equal(url,source.url);assert.equal(init?.redirect,'error');assert.equal(init?.credentials,'omit');
    assert.ok(init?.signal);return fetchText(xml,'application/rss+xml')();
  }});
  assert.equal(calls,1);
  assert.equal(rows.length,1);
  assert.equal(rows[0].confidence,'high');
  assert.equal(rows[0].quotes.deadline,deadline);
  const atom = '<feed><entry><title>'+title+'</title><link href="/apply" rel="alternate"/><summary><![CDATA['+body+']]></summary></entry></feed>';
  const [entry] = await find(atom,'application/atom+xml');
  assert.equal(entry.url,'https://fund.org.ng/apply');
  assert.equal(entry.confidence,'high');
  const many = '<rss><channel>'+Array.from({length:20},(_,i)=>item('/scholarship-'+i)).join('')+'</channel></rss>';
  assert.equal((await find(many,'application/xml')).length,8);
  const conflict = '<rss><channel>'+item('/apply')+item('/apply').replace(fee,'Pay a fee.')+'</channel></rss>';
  assert.equal((await find(conflict,'text/xml'))[0].confidence,'review');
});

test('JSON-LD extracts application dates and demotes contradictory visible terms', async () => {
  const doc = {'@type':'Scholarship',name:title,provider:{name:source.organisation},eligibility,funding,applicationDeadline:future,applicationFee:fee};
  const script = '<script type="application/ld+json">'+JSON.stringify({'@graph':[{'@type':'WebSite'},doc]})+'</script>';
  const [scholarship] = await find(script);
  assert.equal(scholarship.confidence,'high');
  assert.equal(scholarship.deadline_on,future);
  assert.equal(scholarship.quotes.deadline,future);
  assert.equal((await find(script+'<p>Only open to French residents.</p>'))[0].confidence,'review');
  for (const over of [{provider:'Someone Else'},{provider:[{name:'Unknown'}]},{applicationDeadline:future+'T22:59:59Z'}, {applicationFee:250}]) {
    assert.equal((await find(JSON.stringify({...doc,...over}),'application/json'))[0].confidence,'review');
  }
  assert.equal((await find(JSON.stringify({...doc,url:'https://other.com/apply'}),'application/ld+json')).length,0);
  assert.equal((await find('<script type="application/ld+json">{</script>'+html))[0].confidence,'high');
});

test('non-ISO calendar dates normalize without fabricating a time or rolling over an invalid day', async () => {
  const english = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(future));
  const [c] = await find(html.replace(future,english));
  assert.equal(c.deadline_on,future);
  assert.equal(c.confidence,'high');
  assert.equal((await find(html.replace(future,'2027-02-30')))[0].deadline_on,null);
  assert.equal((await find(html+'<p>Extended deadline: 2026-01-01</p>'))[0].deadline_on,null);
});

test('manual review blocks incomplete, restricted, closed and conflicting claims', async () => {
  for (const page of [
    html.replace(eligibility,'Students from Nigeria are ineligible.'),
    html.replace(eligibility,'Eligible students in all disciplines.'),
    html.replace(eligibility,'Open to Nigerians in medicine.'),
    html.replace(fee,''), html.replace(funding,''), html.replace(funding,'No funding available.'),
    html+'<p>Application fee: ₦3000.</p>', html+'<p>Canadian citizenship required.</p>',html.replace(deadline,'Applications are rolling.'),
    html.replace(future,'2020-12-31'),html.replace(future,'2099-12-31'),html.replace(future,future+' at 10:00'),
    html+'<p>Pay a processing fee.</p>',html+'<p>Except Nigerian citizens.</p>',
    html+'<p>Applications are closed.</p>',html+'<p>Postgraduates only.</p>',html+'<h1>Scholarship 2</h1>',
  ]) assert.equal((await find(page))[0].confidence,'review',page);
  const [paid] = await find(html.replace(fee,'Application fee: ₦3,000.'));
  assert.equal(paid.fee_required,true);
  assert.equal(paid.confidence,'review');
  const [ambiguous] = await find(html.replace(eligibility,'A new scholarship in Nigeria for students in all fields.'));
  assert.equal(ambiguous.confidence,'review');
  assert.deepEqual(await find('<h1>Research jobs</h1>'+body),[]);
});

test('a missing field can use an exact public quote as a hint, never an approval',async () => {
  const real = 'Course costs are covered.';
  const excerpt = html.replace(funding,real)+'<form>Private details</form><p>secret: hidden</p><p>user@example.org</p><p>+2348012345678</p>';
  let prompt = '';
  const [match] = await discover(source,{fetcher:fetchText(excerpt),ai:async text => {
    prompt = text;
    return JSON.stringify({eligibility:'Invented',funding:real});
  }});
  assert.match(prompt,/Course costs/);
  assert.doesNotMatch(prompt,/Private|secret|hidden|@|23480/);
  assert.equal(match.eligibility,eligibility);assert.equal(match.funding,real);assert.equal(match.confidence,'review');
  for (const answer of ['{"funding":"Invented"}','invalid',null,'timeout']) {
    const [row] = await discover(source,{fetcher:fetchText(excerpt),ai:async () => {
      if (answer==='timeout') throw new Error('rate limited');return answer;
    }});
    assert.equal(row.funding,null);assert.equal(row.confidence,'review');
  }
});

test('refuse untrusted targets before network access and never parse failed or oversized responses',async () => {
  let calls = 0;
  for (const url of ['http://fund.org.ng/feed','https://127.0.0.1/rss','https://[::1]/rss','https://local.internal/rss',
    'https://tenant.pages.dev/rss','https://events.devpost.com/rss','https://user@fund.org.ng/rss',
    'https://fund.org.ng:443/rss','https://fund.org.ng/rss?api_key=private','https://example.org./rss']) {
    await assert.rejects(discover({...source,url,domain:new URL(url).hostname},
      {fetcher:async () => {calls++;return new Response('unexpected')}}),/not approved/);
  }
  assert.equal(calls,0);
  await assert.rejects(discover(source,{fetcher:async () => Response.redirect('https://elsewhere.org')}),/refused/);
  await assert.rejects(discover(source,{fetcher:async () => new Response(html,{status:429})}),/429/);
  await assert.rejects(find(html,'image/png'),/refused/);
  await assert.rejects(find('z'.repeat(262145)),/byte limit/);
  await assert.rejects(find('<!DOCTYPE rss><rss/>','application/rss+xml'),/Invalid scholarship feed/);
  await assert.rejects(find('<rss><channel>','application/rss+xml'),/Invalid scholarship feed/);
});
