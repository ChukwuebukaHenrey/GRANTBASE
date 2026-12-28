// Synthetic catalogue for the offline Channel CLI test. The source host is never contacted.
import assert from 'node:assert/strict';
import { sampleDocs } from '../packages/channel/test/samples.ts';

const { CHANNEL_QA_NOW, CHANNEL_QA_VERSION } = process.env;
const now = Date.parse(CHANNEL_QA_NOW);
const RealDate = Date;
assert.ok(Number.isFinite(now), 'The offline Channel test must supply its clock');
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
};

const version = Number(CHANNEL_QA_VERSION);
const official_url = 'https://demo.grantbase.ng/qa-scholarship';
const doc = {
  ...sampleDocs[1],
  version_id: version,
  programme_name: 'QA Books & Tuition Award',
  org_name: 'Synthetic QA Foundation',
  official_url,
  evidence: [
    { field: 'benefit', url: official_url, quote: 'Books and tuition for one year' },
    { field: 'eligibility', url: official_url, quote: 'Nigerian citizens enrolled in their first year' },
    { field: 'deadline', url: official_url, quote: '12 February 2031' },
  ],
};
const rows = [
  { doc, snapshot_hash: 'a'.repeat(64) },
  {
    doc: { ...doc, cycle_id: sampleDocs[0].cycle_id, programme_name: '<b>Unsafe QA title</b>' },
    snapshot_hash: 'b'.repeat(64),
  },
];

globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  if (url.origin === 'https://grantbase-staging.pages.dev') {
    assert.equal(url.pathname, '/p/'+doc.programme_slug+'/'+doc.cycle_id);
    assert.equal(url.search, '');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    const state = process.env.CHANNEL_QA_PAGE;
    if (state==='missing') return new Response('Missing', {status:404});
    const facts = {
      name: doc.programme_name, organizer:{url:official_url}, isAccessibleForFree:true,
      endDate: state==='stale' ? '2030-01-01' : doc.deadline_at,
    };
    return new Response('<meta name="gb-version" content="'+version+'"><script type="application/ld+json">'+JSON.stringify(facts)+'</script>');
  }
  assert.equal(url.origin, 'https://gucafmihsysrqftdeico.supabase.co');
  assert.equal(url.pathname, '/rest/v1/v_public_cycle');
  assert.equal(url.searchParams.get('status'), 'eq.published');
  assert.equal(options.method ?? 'GET', 'GET');
  assert.equal(new Headers(options.headers).get('apikey'), 'offline-channel-test');
  return Response.json(rows, { headers: { 'Content-Range': '0-1/2' } });
};
