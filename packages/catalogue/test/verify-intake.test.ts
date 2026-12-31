import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyDeploy } from '../src/verify.ts';

const url = 'https://fund.example.org/notice';
const steps = ['Prepare an academic transcript.', 'Submit via the application portal.']
  .map((text, i) => ({ text, source: 'Official page · line ' + (i + 4), url }));

function release(cost: 'paid' | 'free' | 'unknown', gated = false) {
  const paid = cost === 'paid';
  const free = cost === 'free';
  const note = paid ? 'NGN 2500' : free ? null : 'Application cost unconfirmed. Check with the organiser.';
  const guide = { steps, summary: 'A student research award.', route: 'Direct application', watchOut: 'Check any additional charges.' };
  const doc = {
    application_guide: guide, cycle_id: 'cycle', programme_name: 'Test Grant', org_name: 'Test Fund',
    eligibility_summary: 'Nigerian students in Engineering', benefit: 'a grant of NGN 500000',
    official_url: url, official_domain:'fund.example.org', deadline_on: '2027-03-15', label: 'Closing 2027-03-15 · time not stated',
    summary: 'Test Fund offers a grant for eligible engineering students.', fee_required: paid, fee_note: note,
  };
  const ld = JSON.stringify({ name: doc.programme_name, endDate: doc.deadline_on, organizer: { url },
    isAccessibleForFree: paid ? false : free ? true : undefined });
  const badge = paid ? '<span class="badge danger">Application fee</span>' : free ? '<span class="badge">Free to apply</span>' : '';
  const sources = steps.map(s => '<p class="step-text">' + s.text + '</p>' + (gated
    ? '<span class="step-source">Source · ' + s.source + '</span>'
    : '<a class="step-source" href="' + s.url + '">Source · ' + s.source + '</a>')).join('');
  const html = [
    '<meta name="gb-version" content="7"><script type="application/ld+json">' + ld + '</script>',
    badge, '<h1>Test Grant</h1><p class="sub">' + doc.label + ' · Test Fund</p>',
    '<p class="summary">' + doc.summary + '</p><p class="eligibility-summary">' + doc.eligibility_summary + '</p>',
    '<p class="award"><strong>What you get</strong>' + doc.benefit + '</p>',
    '<p class="cutoff"><span>Application deadline</span>15 Mar 2027 (time not stated)</p>',
    note ? '<p class="decision-cost"><strong>Cost to apply</strong> ' + note + '</p>' : '',
    '<a class="btn has-icon cta" href="' + (gated ? '#fee-requirements' : '/go/cycle?s=web') + '">Apply</a>',
    '<section id="how-to-apply"><p class="route"><svg></svg>' + guide.route + '</p>',
    '<p class="guide-summary">' + guide.summary + '</p><div class="prepare-info"><h2>Before you apply</h2><p>' + guide.watchOut + '</p></div>',
    sources, '</section>',
    gated ? '<div class="fee-review"><h2 id="fee-requirements">Cost</h2><a href="' + url + '" data-apply-outbound>Source</a></div>' : '',
  ].join('');
  async function check(page: string, approved: Record<string,unknown> = doc) {
    const [result] = await verifyDeploy(async (fn, args) => {
      if (fn === 'pending_versions') return [{ version_id: 7, programme_slug: 'test/cycle', snapshot_hash: 'approved' }];
      return args.p_observed_hash === 'approved' ? 'live' : 'mismatch';
    }, async () => page, { staging:gated, timeoutMs: 0, loadApproved: async () => approved });
    return result.outcome;
  }
  return { html, check, doc };
}

test('paid release checks exact cost, visible facts and the staging review route', async () => {
  for (const gated of [false, true]) {
    const { html, check } = release('paid', gated);
    assert.equal(await check(html), 'live');
    for (const change of ['NGN 2500', 'NGN 500000', '15 Mar 2027', 'Nigerian students', 'Test Fund',
      'Official page · line 5', url, gated ? '#fee-requirements' : '/go/cycle?s=web'])
      assert.equal(await check(html.replaceAll(change, 'changed')), 'mismatch', change);
    if (gated) assert.equal(await check(html.replace('href="' + url, 'href="' + url + '/wrong')), 'mismatch');
  }
});

test('missing cost, changed cost and a false free badge with otherwise correct JSON-LD hold a release', async () => {
  const { html, check } = release('unknown');
  assert.equal(await check(html), 'live');
  assert.equal(await check(html.replace('unconfirmed', 'confirmed')), 'mismatch');
  assert.equal(await check(html.replace('decision-cost', 'other')), 'mismatch');
  assert.equal(await check(html + '<span class="badge">Free to apply</span>'), 'mismatch');
  const free = release('free');
  assert.equal(await free.check(free.html), 'live');
  assert.equal(await free.check(free.html.replace('Free to apply', 'No evidence')), 'mismatch');
});

test('release checks actual preparation groups and resolved reference links, including the paid path', async () => {
  for (const gated of [false, true]) {
    const {html, check, doc} = release(gated ? 'paid' : 'free', gated);
    const source = 'Reference #1 · eligibility';
    const destination = url + '/requirements';
    const note = {source, url, text:'Take your original ID.'};
    const snapshot = {...doc, evidence:[{field:'eligibility', quote:'Required identity proof', url:destination}],
      application_guide:{...doc.application_guide, documents:[note], steps:[{...steps[0],source},steps[1]]}};
    const citation = gated ? '<small>'+source+'</small>' : '<a href="'+destination+'">'+source+'</a>';
    const group = '<div class="guide-notes"><h3>Documents to prepare</h3><ul><li data-guide-note><span>'+
      note.text+'</span>'+citation+'</li></ul></div>';
    let page = html.replace('</section>',group+'</section>').replace(steps[0].source,source);
    if (!gated) page = page.replace('class="step-source" href="'+url, 'class="step-source" href="'+destination);
    assert.equal(await check(page,snapshot),'live');
    for (const fragment of [group,'Documents to prepare',note.text,citation,'Before you apply',doc.application_guide.watchOut])
      assert.equal(await check(page.replace(fragment,'changed'),snapshot),'mismatch',fragment);
    if (!gated) {
      assert.equal(await check(page.replace(destination,url),snapshot),'mismatch');
      assert.equal(await check(page.replace(citation,citation.replace(destination,url)),snapshot),'mismatch');
    }
  }
});

test('fee wording in the evidence needs a check-cost warning even without a declared fee', async () => {
  const {html, check, doc} = release('free',true);
  const snapshot = {...doc,evidence:[{field:'fee',url,quote:'Pay an application fee.'}]};
  const page = html.replace('<span class="badge">Free to apply</span>',
    '<span class="badge danger">Check application costs</span>'+
    '<p class="decision-cost"><strong>Application fee unknown</strong> Confirm costs with the organiser.</p>');
  assert.equal(await check(page,snapshot),'live');
  assert.equal(await check(page,doc),'mismatch');
  assert.equal(await check(html,snapshot),'mismatch');
  assert.equal(await check(page.replace('Check application costs','No costs'),snapshot),'mismatch');
});

test('staging expects its fee gate independently of the served HTML and normalizes a bare organiser host', async () => {
  const {html,check,doc} = release('paid',true);
  assert.equal(await check(release('paid').html),'mismatch');
  const origin = new URL(url).origin;
  const approved = {...doc,official_url:origin,application_guide:{...doc.application_guide,
    steps:steps.map(step=>({...step,url:origin}))}};
  const page = html.replaceAll(url,origin).replace('href="'+origin+'" data-apply-outbound','href="'+origin+'/" data-apply-outbound');
  assert.equal(await check(page,approved),'live');
  assert.equal(await check(page,{...approved,official_domain:'another.example.org'}),'mismatch');
});
