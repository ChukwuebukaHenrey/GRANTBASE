import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fallback } from '../../supabase/functions/automation/providers.ts';

const enabled: Record<string, string> = {
  TAVILY_FREE_TIER_ENABLED: 'true', TAVILY_API_KEY: 'test',
  FIRECRAWL_FREE_TIER_ENABLED: 'true', FIRECRAWL_API_KEY: 'test',
};
const scholarshipDay = Date.parse('1970-01-01T06:00:00Z');
const day = 86_400_000;
const scholarship = {
  url: 'https://www.ng.emb-japan.go.jp/itpr_en/edu.html',
  title: 'Scholarship notice', evidence: 'Applications for this scholarship are open to Nigerian students.',
};

async function search(
  primary: typeof scholarship[] | null,
  backup: typeof scholarship[] | null,
  now = scholarshipDay,
  env = enabled,
) {
  const calls: { host: string; query: string; domains?: string[] }[] = [];
  const reserved: [string, number][] = [];
  const result = await fallback(name => env[name] ?? '', async (url, init) => {
    const host = new URL(String(url)).hostname;
    const body = JSON.parse(String(init?.body));
    calls.push({ host, query: body.query, domains: body.include_domains });
    if (host === 'api.tavily.com') {
      if (!primary) return new Response(null, { status: 503 });
      return Response.json({ results: primary.map(({ url, title, evidence }) => ({ url, title, content: evidence })) });
    }
    assert.equal(host, 'api.firecrawl.dev');
    if (!backup) return new Response(null, { status: 503 });
    return Response.json({ success: true, data: { web: backup.map(({ url, title, evidence }) => ({ url, title, description: evidence })) } });
  }, async (provider, units) => {
    reserved.push([provider, units]);
    return true;
  }, now);
  return { result, calls, reserved };
}

test('rotates by Lagos calendar day through all opportunity types and repeats the same slot within a day', async () => {
  const cases = [
    ['scholarship', scholarship.url],
    ['grant', 'https://pulitzercenter.org/grants-fellowships/opportunities-journalists/global-reporting-grants'],
    ['internship', 'https://phd.pages.ista.ac.at/scientific-internships/'],
    ['fellowship', 'https://www.embo.org/funding/fellowships-grants-and-career-support/postdoctoral-fellowships/'],
  ];
  for (const [offset, [topic, url]] of cases.entries()) {
    const lead = { url, title: `Example ${topic}`, evidence: `The ${topic} is open to applicants from any country.` };
    const now = scholarshipDay + offset * day;
    const { result, calls, reserved } = await search([lead], [], now);
    assert.deepEqual(result, { provider: 'search', leads: [lead] });
    assert.equal(calls.length, 2);
    assert.match(calls[0].query, new RegExp(`^${topic} .*Nigeria`));
    assert.ok(calls[0].domains?.includes(new URL(url).hostname));
    assert.match(calls[1].query, new RegExp(`^${topic} `));
    assert.deepEqual(reserved, [['tavily', 1], ['firecrawl', 2]]);
    const retry = await search([lead], [], now + 10_000);
    assert.deepEqual(retry.calls, calls);
    assert.deepEqual(retry.result, result);
  }
  const beforeMidnight = await search([], [], Date.parse('1970-01-04T22:59:59Z'));
  const atMidnight = await search([], [], Date.parse('1970-01-04T23:00:00Z'));
  assert.match(beforeMidnight.calls[0].query, /^fellowship /);
  assert.match(atMidnight.calls[0].query, /^scholarship /);
});

test('empty, sparse or unavailable primary results can use the backup at most once and preserve search order', async () => {
  const next = { ...scholarship, url: 'https://femibewajifoundation.org/programs/undergraduate' };
  const last = { ...scholarship, url: 'https://www.gatescambridge.org/apply/timeline/' };
  for (const primary of [[], null]) {
    const run = await search(primary, [next]);
    assert.deepEqual(run.result, { provider: 'search', leads: [next] });
    assert.deepEqual(run.reserved, [['tavily', 1], ['firecrawl', 2]]);
  }
  assert.deepEqual((await search([scholarship], [scholarship, next, last])).result,
    { provider: 'search', leads: [scholarship, next, last] });
  const complete = await search([scholarship, next, last, { ...last, url: last.url + 'extra' }], []);
  assert.deepEqual(complete.reserved, [['tavily', 1]]);
  assert.deepEqual(complete.result, { provider: 'search', leads: [scholarship, next, last] });
  assert.deepEqual((await search([scholarship], null)).result, { provider: 'search', leads: [scholarship] });
  assert.deepEqual((await search([], null)).result, { provider: 'search', leads: [] });
  assert.equal((await search(null, null)).result, null);
  assert.deepEqual(await search([], [], scholarshipDay, {}), { result: null, calls: [], reserved: [] });
});

test('only on-topic public snippets from scoped publishers become model-free leads', async () => {
  for (const url of [
    'https://www.manchester.ac.uk/study/international/nigeria/scholarships/',
    'https://education.gov.ng/fme-programmes/federal-scholarship-board/',
    'https://www.campusfrance.org/en/scholarship',
    'https://www.ng.emb-japan.go.jp/',
    'https://www.gatescambridge.org/apply/portal/',
    'https://www.gatescambridge.org/apply/register/',
    'https://www.gatescambridge.org/apply/session/',
    'https://www.gatescambridge.org/apply/scholarship.pdf',
    'https://www.gov.uk/government/news/test-scholarship',
    'https://hackathons.hackclub.com/data/',
    'https://devpost.com/official-scholarship',
    'https://www.mlh.com/scholarship',
    'https://scholarship.ptdf.gov.ng/news/award',
    'https://opportunitydesk.org/official-scholarship',
  ]) {
    const { result, calls } = await search([{ ...scholarship, url }], null);
    assert.equal(result, null, url);
    const host = new URL(url).hostname;
    if (!['www.ng.emb-japan.go.jp', 'www.gatescambridge.org'].includes(host)) {
      assert.ok(calls.every(call => !call.query.includes(host) && !call.domains?.includes(host)), url);
    }
  }
  for (const lead of [
    { ...scholarship, title: 'Fellowship notice', evidence: 'Applications are open to Nigerians.' },
    { ...scholarship, evidence: 'Applications for this scholarship are open to students in Japan.' },
    { ...scholarship, evidence: 'Scholarship applications are closed. Eligibility was open to Nigerian students.' },
    { ...scholarship, evidence: 'Applicants can apply for the scholarship. Nigerians are not eligible.' },
  ]) {
    assert.deepEqual((await search([lead], [])).result, { provider: 'search', leads: [] });
  }
});
