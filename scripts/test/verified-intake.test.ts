import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Source } from '../../supabase/functions/automation/extract.ts';
import { InspectionError, inspectLink, studentDeadline } from '../../supabase/functions/automation/verified.ts';

const now = Date.parse('2026-12-29T05:00:00Z');
const future = '2027-03-15';
const title = 'Test Study Fund Scholarship';
const organisation = 'Test Study Fund';
const dateLine = 'Application deadline: ' + future;
const eligibility = 'Open to Nigerian students in all fields of study.';
const funding = 'Full tuition and a monthly stipend.';
const route = 'Apply through the <a href="/admissions">admissions portal</a>.';
const docs = 'Required documents: academic transcript and CV.';
const fee = 'No application fee.';
const page = readFileSync(new URL('./fixtures/intake/verified-scholarship.html', import.meta.url), 'utf8').replace('{{deadline}}',future);
const source: Source = {id:'official',url:'https://fund.org.ng/student-award',organisation,domain:'fund.org.ng',revision:'approved-revision'};
const lead: Source = {id:'lead',url:'https://leads.org.ng/opportunity',organisation:'Synthetic Lead Directory',domain:'leads.org.ng',lead:true};

function html(body: string, status = 200, type = 'text/html; charset=utf-8') {
  return new Response(body,{status,headers:{'content-type':type}});
}

function add(line: string, body = page) { return body.replace('</main>','<p>' + line + '</p></main>'); }

function inspect(body = page) { return inspectLink(source.url,[source],async () => html(body),now); }

function expectError(message: RegExp, retryable = false) {
  return (error: unknown) => {
    assert(error instanceof InspectionError);
    assert.match(error.message,message);
    assert.equal(error.retryable,retryable);
    return true;
  };
}

test('a direct notice preserves exact official evidence and names the verified application actions',async () => {
  const {source: approved,candidate} = await inspectLink(source.url,[source],async (input,options) => {
    assert.equal(input,source.url);
    assert.equal(options?.credentials,'omit');
    assert.equal(options?.redirect,'error');
    assert(options?.signal);
    return html(page);
  },now);

  assert.equal(approved,source);
  assert.equal(candidate.url,source.url);
  assert.equal(candidate.apply_url,'https://fund.org.ng/admissions');
  assert.equal(candidate.original_url,source.url);
  assert.equal(candidate.title,title);
  assert.equal(candidate.organiser,organisation);
  assert.equal(candidate.kind,'scholarship');
  assert.equal(candidate.confidence,'high');
  assert.deepEqual(candidate.flags,[]);
  assert.equal(candidate.fee_required,false);
  assert.equal(candidate.deadline_on,future);
  assert.equal(candidate.deadline_at,undefined);
  assert.deepEqual(candidate.quotes,{eligibility,funding,deadline:dateLine,fee});
  assert.deepEqual(candidate.lines,{title:1,organiser:2,eligibility:3,funding:4,deadline:6,fee:5,route:7,documents:8});
  assert.equal(candidate.profile?.nationality,'Nigeria');
  assert.equal(candidate.profile?.age,null);
  assert.equal(candidate.profile?.degree,null);
  assert.equal(candidate.profile?.applicationCost,'No application fee');
  assert.equal(candidate.profile?.deadlineWAT,'2027-03-15 · time not stated');
  assert.equal(candidate.guide?.route,'Direct application');
  assert.match(candidate.guide?.summary ?? '',/Nigerian students can apply across disciplines/);
  assert.match(candidate.guide?.watchOut ?? '',/Confirm any unlisted visa or moving costs/);
  assert.deepEqual(candidate.guide?.steps,[
    {text:'Prepare the required academic transcript and CV.',url:source.url,source:'Official page · line 8'},
    {text:'Use the organiser’s admissions portal to submit your application.',url:source.url,source:'Official page · line 7'},
    {text:'Confirm submission by 15 March 2027. The closing time is unstated.',url:source.url,source:'Official page · line 6'},
  ]);
});

test('the international, timed and cost fields reflect independently verified lines',async () => {
  const body = add('Relocation costs are not covered.',add('Visa costs are included.',page
    .replace(title,'Test Study Fund Fellowship')
    .replace(eligibility,'Open to students of all nationalities in any discipline.')
    .replace(dateLine,'Application deadline: 15 March 2027 at 23:45 GMT')
    .replace(fee,'No application fee is required.')));
  const {candidate} = await inspect(body);
  assert.equal(candidate.kind,'fellowship');
  assert.equal(candidate.profile?.nationality,'International');
  assert.equal(candidate.deadline_on,'2027-03-15');
  assert.equal(candidate.deadline_at,'2027-03-15T23:45:00.000Z');
  assert.equal(candidate.profile?.deadlineWAT,'2027-03-16 00:45 WAT');
  assert.equal(candidate.profile?.visa,'included');
  assert.equal(candidate.profile?.relocation,'not covered');
  assert.match(candidate.guide?.watchOut ?? '',/Visa costs are included\. Relocation costs are not covered\./);
});

test('university nomination and referee submission require distinct actors and an explicit student cutoff',async () => {
  const nominationPage = page.replace(dateLine,'Student deadline: '+future).replace(route,'Your university must nominate you.');
  const {candidate: nomination} = await inspect(add('Contact the international office at grants@fund.org.ng.',nominationPage));
  assert.equal(nomination.guide?.route,'University nomination');
  assert.equal(nomination.apply_url,undefined);
  assert.equal(nomination.profile?.contact,'grants@fund.org.ng');
  assert.match(nomination.guide?.steps[0].text ?? '',/grants@fund\.org\.ng/);
  assert.match(nomination.guide?.steps[2].text ?? '',/university submits the nomination/);
  assert(nomination.guide?.steps.every(step => step.url===source.url));

  const refereePage = page.replace(dateLine,'Student application deadline: '+future).replace(route,'Your referee must submit your application.');
  const {candidate: referee} = await inspect(refereePage);
  assert.equal(referee.guide?.route,'Referee submission');
  assert.match(referee.guide?.steps[1].text ?? '',/Ask your referee to make the submission/);
  await assert.rejects(inspect(nominationPage),expectError(/university nomination contact/));
  await assert.rejects(inspect(add('Contact the admissions office.',nominationPage.replace('Student deadline','Internal deadline'))),expectError(/institutional deadline/));
  await assert.rejects(inspect(refereePage.replace('Student application deadline','Application deadline')),expectError(/institutional deadline/));
  await assert.rejects(inspect(refereePage.replace('submit your application','submit a reference letter')),expectError(/submission role/));
});

test('a nomination keeps a demonstrably later institutional cutoff out of the student deadline fields',async () => {
  const nominationPage = add('Contact the admissions office.',page.replace(dateLine,'Student deadline: 2027-03-15T10:00WAT')
    .replace(route,'Your university must nominate you.'));
  const institution = 'University nomination deadline: 2027-03-15T12:00WAT';
  const {candidate} = await inspect(add(institution,nominationPage));
  assert.equal(candidate.deadline_on,'2027-03-15');
  assert.equal(candidate.deadline_at,'2027-03-15T09:00:00.000Z');
  assert.equal(candidate.quotes.deadline,'Student deadline: 2027-03-15T10:00WAT');
  assert.equal(candidate.profile?.deadlineWAT,'2027-03-15 10:00 WAT');
  assert.equal(candidate.profile?.institutionDeadlineWAT,'2027-03-15 12:00 WAT');
  assert.equal(candidate.lines?.institutionDeadline,10);
  assert.match(candidate.guide?.watchOut ?? '',/university nomination deadline is 2027-03-15 12:00 WAT/);
  assert.match(candidate.guide?.steps.at(-1)?.text ?? '',/10:00 WAT/);
  for (const ambiguous of ['2027-03-15T10:00WAT','2027-03-15','2027-03-14','2027-03-15T12:00+03:00','2027-03-16 at 08:00']) {
    await assert.rejects(inspect(add('Institutional deadline: '+ambiguous,nominationPage)),expectError(/institutional cutoff|single student deadline/));
  }
  await assert.rejects(inspect(add(institution,add(institution,nominationPage))),expectError(/institutional deadline/));
  await assert.rejects(inspect(add(institution,page)),expectError(/additional institutional deadline/));
});

test('explicit qualifications are cited, but uncertainty and contradictory conditions hold',async () => {
  const profilePage = ['Level: Master’s','Age: 18–25','Degree: Bachelor’s degree','Year of study: Final year']
    .reduce((body,line) => add(line,body),page.replace(title,'Test Study Fund Master’s Scholarship'));
  const {candidate} = await inspect(profilePage);
  assert.equal(candidate.profile?.level,'masters');
  assert.equal(candidate.profile?.age,'18–25');
  assert.equal(candidate.profile?.degree,'Bachelor’s degree');
  assert.equal(candidate.profile?.year,'final year');
  assert.equal(candidate.lines?.level,9);
  assert.equal(candidate.lines?.age,10);
  assert.equal(candidate.lines?.degree,11);
  assert.equal(candidate.lines?.year,12);
  assert.match(candidate.guide?.summary ?? '',/if they meet the listed requirements/);
  assert.match(candidate.guide?.watchOut ?? '',/Master’s study required\. Age range 18 to 25\. Degree requirement Bachelor’s degree\. Required year of study final year\./);
  for (const body of [
    profilePage.replace('Level: Master’s','Level: PhD'),profilePage.replace('Level: Master’s','Level: Masters or PhD'),
    profilePage.replace('Age: 18–25','Age: 25–18'),profilePage.replace('Age: 18–25','Age: 18–25 at the start of summer'),
    profilePage.replace('Degree: Bachelor’s degree','Degree: Bachelor’s degree or HND'),
    profilePage.replace('Year of study: Final year','Year of study: Second year or above'),
    ...['Age: 16–24','Level: Postgraduate','Degree: HND','Year of study: First year'].map(line => add(line,profilePage)),
  ]) await assert.rejects(inspect(body),expectError(/ambiguous|unclear statements|needs a human check/));
});

test('a lead follows only a literal approved official link and keeps the lead out of all evidence',async () => {
  const calls: string[] = [];
  const leadPage = '<h1>Directory listing</h1><p>Pay a fee to the directory.</p><a href="'+source.url+'">Official notice</a>';
  const {source: approved,candidate} = await inspectLink(lead.url,[source,lead],async (input) => {
    calls.push(String(input));
    return html(input===lead.url ? leadPage : page);
  },now);
  assert.equal(approved,source);
  assert.deepEqual(calls,[lead.url,source.url]);
  assert.equal(candidate.original_url,lead.url);
  assert.equal(candidate.url,source.url);
  assert.deepEqual(candidate.quotes,{eligibility,funding,deadline:dateLine,fee});
  assert(candidate.guide?.steps.every(step => step.url===source.url));
  const other = {...source,id:'second',url:source.url+'/second'};
  for (const content of [
    '<a href="'+source.url+'#fragment">Anchor alias</a>',
    '<a href="https://fund.org.ng:443/student-award">Port alias</a>',
    '<a href="//fund.org.ng/student-award">Scheme shorthand</a>',
    '<a href="https://fund.org.ng/not-permitted">Other official page</a>',
    '<a href="'+lead.url+'">Another lead</a>',
    '<div hidden>'+leadPage+'</div>',
    leadPage+'<a href="'+other.url+'">A second approved page</a>',
  ]) {
    let requests = 0;
    await assert.rejects(inspectLink(lead.url,[source,other,lead],async (input) => {
      assert.equal(input,lead.url);
      requests++;
      return html(content);
    },now),expectError(/exactly one permitted official page/));
    assert.equal(requests,1);
  }
});

test('missing or ambiguous permissions and malformed registry URLs never invoke the transport',async () => {
  let requests = 0;
  const fetcher: typeof fetch = async () => { requests++; return html(page); };
  await assert.rejects(inspectLink(source.url+'/not-listed',[source],fetcher,now),expectError(/permission/));
  await assert.rejects(inspectLink(source.url,[source,{...source,id:'other'}],fetcher,now),expectError(/permission/));
  for (const url of [
    'http://fund.org.ng/student-award','https://fund.org.ng:443/student-award','https://user@fund.org.ng/student-award',
    'https://fund.org.ng/student-award?session=private','https://127.0.0.1/student-award','https://other.org.ng/student-award',
    'https://fund.org.ng/student-award#preview','https://projects.pages.dev/student-award',
  ]) {
    await assert.rejects(inspectLink(url,[{...source,url}],fetcher,now),expectError(/unreadable/));
  }
  assert.equal(requests,0);
});

test('an official application anchor can stay on the organiser host and cannot switch the destination',async () => {
  const officialPage = page;
  let requests = 0;
  const {candidate} = await inspectLink(source.url,[source],async input => {
    assert.equal(input,source.url);
    requests++;
    return html(officialPage);
  },now);
  assert.equal(requests,1);
  assert.equal(candidate.guide?.steps[1].url,source.url);
  assert.equal(candidate.apply_url,'https://fund.org.ng/admissions');
  for (const href of ['https://other.org.ng/form','//other.org.ng/form','mailto:grants@other.org.ng','https://fund.org.ng:444/form',
    '/form?api_key=private','/student-award','/admissions#form','https://www.fund.org.ng/admissions','https:admissions']) {
    await assert.rejects(inspect(officialPage.replace('/admissions',href)),expectError(/application link/));
  }
  await assert.rejects(inspect(officialPage.replace(route,'Apply through the admissions portal.')),expectError(/visible link/));
  await assert.rejects(inspect(add('<a href="/other">admissions portal</a>',officialPage)),expectError(/visible link/));
  await assert.rejects(inspect(officialPage.replace(route,'Apply through the admissions portal. <a href="/admissions">Click here</a>')),expectError(/submission role|visible link/));
  await assert.rejects(inspect(officialPage.replace('<head>','<head><base href="https://other.org.ng/">')),expectError(/base address/));
});

test('transport errors retry while non-HTML, redirects and bad bodies are held',async () => {
  const check = (fetcher: typeof fetch) => inspectLink(source.url,[source],fetcher,now);
  for (const status of [408,429,500,503]) {
    await assert.rejects(check(async () => html('Unavailable',status)),expectError(/temporarily unavailable/,true));
  }
  for (const error of [new TypeError('Connection failure'),new DOMException('Timeout','TimeoutError')]) {
    await assert.rejects(check(async () => { throw error; }),expectError(/temporarily unavailable/,true));
  }
  await assert.rejects(check(async () => html('Forbidden',403)),expectError(/unreadable/));
  await assert.rejects(check(async () => Response.redirect('https://other.org.ng/')),expectError(/redirected/));
  await assert.rejects(check(async () => html(page,200,'application/json')),expectError(/visible official HTML/));
  await assert.rejects(check(async () => html('x'.repeat(256*1024+1))),expectError(/oversized/));
  await assert.rejects(check(async () => new Response(new Uint8Array([0xff]),{headers:{'content-type':'text/html'}})),expectError(/unreadable/));
  const response = html(page);
  Object.defineProperty(response,'url',{value:'https://other.org.ng/student-award'});
  await assert.rejects(check(async () => response),expectError(/redirected/));
});

test('hidden and structured text cannot provide or contradict the decisive visible facts',async () => {
  const shadow = '<script type="application/ld+json">{"description":"Canadian citizenship required"}</script>'+
    '<div hidden>Applicants pay a fee.</div><p aria-hidden="true">Applications closed.</p><p style="display:none">Pay a deposit.</p>';
  const {candidate} = await inspect(page.replace('</main>',shadow+'</main>'));
  assert.equal(candidate.confidence,'high');
  await assert.rejects(inspect(page.replace('<p>'+fee+'</p>','<p hidden>'+fee+'</p>')),expectError(/application costs/));
  await assert.rejects(inspect(page.replace('<h1>'+title+'</h1>','<h2>'+title+'</h2>')),expectError(/visible opportunity title/));
  await assert.rejects(inspect(page.replace('</main>','<h1>Another Scholarship</h1></main>')),expectError(/visible opportunity title/));
  await assert.rejects(inspect(page.replace('Organiser: '+organisation,'Organiser: Another Fund')),expectError(/named organiser/));
  await assert.rejects(inspect(add('Organiser: Another Fund')),expectError(/named organiser/));
});

test('uncertain eligibility, funding, fees, application actors and documents always hold',async () => {
  const rejected = [
    page.replace(eligibility,'Open to students living in Nigeria in all fields of study.'),
    page.replace(eligibility,'Open to Nigerian students in all fields of study with a first degree.'),
    page.replace(eligibility,'Open to Nigerian students in most fields of study.'),
    page.replace(eligibility,'Open to Nigerian students and all nationalities in all fields of study if approved.'),
    page.replace(title,'Test Study Fund Postgraduate Scholarship'),
    add('Canadian citizenship required.'),add('Bachelor degree preferred.'),add('Candidates aged 18–24 when selected.'),
    add('18–24 on the start date.'),add('A minimum of 3.5 GPA applies.'),add('An HND or equivalent is required.'),
    add('Programme has been withdrawn.'),add('Applicants pay ₦5000 at registration.'),add('You will be billed after selecting a course.'),
    add('£50 is due on registration.'),add('Admission costs are assessed separately.'),
    page.replace(fee,'No application fee if you obtain a waiver.'),page.replace(fee,'No application fee. A processing charge applies.'),
    page.replace(funding,'Tuition and stipend details pending confirmation.'),page.replace(funding,'Up to full tuition and a monthly stipend.'),
    page.replace(funding,'Full tuition and a stipend after admission is confirmed.'),add('Applications have been postponed.'),
    page.replace(route,'Apply directly.'),page.replace(route,'Apply through the admissions portal after a referral.'),
    page.replace(route,'Your organisation may nominate you.'),page.replace(route,'Your referee emails the application to an external agency.'),
    page.replace(docs,'Required documents: academic transcript, bank statement and CV.'),
    page.replace(docs,'Required documents: academic transcript or CV.'),page.replace(docs,'Upload your academic transcript if requested.'),
    add('Contact the admissions office at grants@fund.org.ng.evidence.org.ng.'),
    add('Contact grants@fund.org.ng or team@other.org.ng.'),
    add('Visa costs are covered only for travel on specific dates.'),
  ];
  for (const body of rejected) {
    await assert.rejects(inspect(body),error => error instanceof InspectionError && !error.retryable,body);
  }
});

test('calendar validation and explicit UTC offsets preserve the printed day and WAT rollover',() => {
  assert.deepEqual(studentDeadline(future,now),{deadline_on:future,wat:future+' · time not stated'});
  assert.deepEqual(studentDeadline('29 February 2028',Date.parse('2027-03-15T08:30:00Z')),{deadline_on:'2028-02-29',wat:'2028-02-29 · time not stated'});
  assert.deepEqual(studentDeadline('2027-01-06T23:59Z',now),{deadline_on:'2027-01-06',deadline_at:'2027-01-06T23:59:00.000Z',wat:'2027-01-07 00:59 WAT'});
  assert.deepEqual(studentDeadline('2027-03-15T01:15+13:30',now),{deadline_on:'2027-03-15',deadline_at:'2027-03-14T11:45:00.000Z',wat:'2027-03-14 12:45 WAT'});
  assert.deepEqual(studentDeadline('15 March 2027, at 18:30 CEST.',now),{deadline_on:future,deadline_at:'2027-03-15T16:30:00.000Z',wat:'2027-03-15 17:30 WAT'});
  for (const deadline of ['2026-12-28','2026-12-29','2026-12-29T20:00Z','2027-02-29','2027-04-31','2027-03-15 at 03:00',
    '2027-03-15T25:00Z','2027-03-15T10:62Z','2027-03-15T10:00-00:00','2027-03-15T10:00+14:30','2027-03-15T12:00PST',
    '2027-03-15 and 2027-03-20','2037-03-15','15 March','March 2027','31 Dec 2027']) {
    assert.throws(() => studentDeadline(deadline,now),InspectionError,deadline);
  }
  assert.throws(() => studentDeadline('2026-12-30T00:01+14:00',Date.parse('2026-12-29T14:00Z')),expectError(/passed/));
  assert.throws(() => studentDeadline('2026-12-30',Date.parse('2026-12-29T23:15Z')),expectError(/dated today/));
});

test('missing, competing and institution-only dates do not turn into publication-ready dates',async () => {
  for (const body of [
    page.replace(dateLine,''),add('Referee deadline: 2027-03-18.'),
    page.replace(dateLine,'Institutions must submit by 2027-03-20.'),
    page.replace(dateLine,'Extended deadline: 2027-03-20.'),
    page.replace(dateLine,'The notice gives the dates 15 and 20 March 2027.'),
  ]) await assert.rejects(inspect(body),error => error instanceof InspectionError && !error.retryable);
});

test('Eiffel field notes cannot authorize a fetch or turn a national deadline into an open student route', async () => {
  const record = JSON.parse(readFileSync(new URL('./fixtures/intake/eiffel-observations.json',import.meta.url),'utf8'));
  const reference = Date.parse(record.observed + 'T12:00Z');
  assert.equal(record.pages.length,5);
  let reads = 0;
  for (const observation of record.pages) {
    assert.equal(observation.nomination,true);
    assert.ok(observation.lines.every((n:number) => n>0 && n<=observation.lineCount));
    if (observation.studentDeadline) {
      assert.throws(() => studentDeadline(observation.studentDeadline,reference), /passed/);
    }
    if (observation.institutionDeadline) {
      const nominal = page.replace(dateLine,'Institution deadline: '+observation.institutionDeadline);
      await assert.rejects(inspectLink(source.url,[source],async()=>new Response(nominal,
        {headers:{'Content-Type':'text/html'}}),reference),InspectionError);
    }
    const allowed = observation.permission === 'allowed' ? [source] : [];
    await assert.rejects(inspectLink('https://'+observation.host+'/',allowed,async()=>{
      reads++;
      throw Error('The real page must stay offline');
    },reference), /permission/);
  }
  assert.equal(reads,0);
});
