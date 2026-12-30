import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discoverOfficial } from '../../supabase/functions/automation/discovery.ts';

const query = 'Manchester Global Futures Scholarship Nigeria';
const host = 'www.manchester.ac.uk';
const notice = `https://${host}/study/global-futures/`;
const other = `https://${host}/study/global-futures.aspx`;
const lease = { p_chat_hash: 'chat-hash', p_id: 'item-id', p_lease: 'worker-lease' };
const tavily = 'https://api.tavily.com/search';
const firecrawl = 'https://api.firecrawl.dev/v2/search';
const config: Record<string, string> = {
  INTAKE_SEARCH_ENABLED: 'true',
  TAVILY_FREE_TIER_ENABLED: 'true', TAVILY_API_KEY: 'tavily-test',
  FIRECRAWL_FREE_TIER_ENABLED: 'true', FIRECRAWL_API_KEY: 'firecrawl-test',
  DEEPSEEK_API_KEY: 'paid-test', AI_MONTHLY_BUDGET_USD: '2',
  GEMINI_FREE_TIER_ENABLED: 'true', GEMINI_API_KEY: 'gemini-test',
};

async function run(options: {
  env?: Record<string, string>;
  query?: string;
  hosts?: string[];
  tavily?: unknown;
  firecrawl?: unknown;
  reserve?: Parameters<typeof discoverOfficial>[4];
} = {}) {
  const events: string[] = [];
  const requests: RequestInit[] = [];
  const keys: string[] = [];
  const links = await discoverOfficial(options.query ?? query, options.hosts ?? [host], name => {
    keys.push(name);
    return ({ ...config, ...options.env })[name] ?? '';
  }, async (url, init) => {
    events.push(String(url));
    requests.push(init!);
    assert.ok(url === tavily || url === firecrawl);
    const data = url === tavily ? options.tavily : options.firecrawl;
    if (data instanceof Error) throw data;
    return data instanceof Response ? data : Response.json(data ?? {});
  }, async (name, args) => {
    assert.equal(name, 'reserve_intake_discovery');
    assert.deepEqual(args, { ...lease, p_provider: args.p_provider, p_units: args.p_provider === 'tavily' ? 1 : 2 });
    events.push(`reserve ${args.p_provider}`);
    return options.reserve ? await options.reserve(name, args) : true;
  }, lease);
  return { links, events, requests, keys };
}

test('basic web search returns only distinct candidate URLs and requests no crawl or inference', async () => {
  const result = await run({ tavily: { results: [
    { url: notice, title: 'Private title', content: 'Private snippet' }, { url: notice }, { url: other }, { url: `${notice}extra/` },
  ] } });
  assert.deepEqual(result.links, [notice, other]);
  assert.deepEqual(result.events, ['reserve tavily', tavily]);
  assert.deepEqual(result.keys, ['INTAKE_SEARCH_ENABLED', 'TAVILY_FREE_TIER_ENABLED', 'TAVILY_API_KEY']);
  const [request] = result.requests;
  assert.deepEqual(JSON.parse(String(request.body)), {
    query, include_domains: [host], max_results: 3, search_depth: 'basic', auto_parameters: false,
    include_answer: false, include_raw_content: false,
  });
  assert.equal(request.redirect, 'error');
  assert.equal(request.credentials, 'omit');
  assert.equal(new Headers(request.headers).get('Authorization'), 'Bearer tavily-test');
  assert.ok(request.signal);
});

test('empty, unusable, rate-limited and failed primary searches can use a free secondary', async () => {
  for (const primary of [
    { results: [] }, { results: [{ url: 'https://example.org/notice/' }] },
    new Response('rate limit', { status: 429 }), new Error('private vendor details'),
  ]) {
    const result = await run({ tavily: primary, firecrawl: { success: true, data: { web: [{ url: notice }] } } });
    assert.deepEqual(result.links, [notice]);
    assert.deepEqual(result.events, ['reserve tavily', tavily, 'reserve firecrawl', firecrawl]);
    assert.deepEqual(JSON.parse(String(result.requests[1].body)), { query: `${query} (site:${host})`, sources: ['web'], limit: 3 });
  }
  const result = await run({
    tavily: new Response('rate limit', { status: 429 }), firecrawl: new Response('rate limit', { status: 429 }),
  });
  assert.deepEqual(result.links, []);
});

test('off, disabled, missing credentials and denied or failed reservations skip provider calls', async () => {
  const off = await run({ env: { INTAKE_SEARCH_ENABLED: 'false' } });
  assert.deepEqual(off.keys, ['INTAKE_SEARCH_ENABLED']);
  assert.deepEqual(off.events, []);
  const noKeys = await run({ env: { TAVILY_FREE_TIER_ENABLED: 'false', FIRECRAWL_API_KEY: '' } });
  assert.deepEqual(noKeys.events, []);
  for (const reserve of [async () => false, async () => 'true', async () => { throw new Error('unavailable'); }]) {
    const result = await run({ reserve });
    assert.deepEqual(result.events, ['reserve tavily', 'reserve firecrawl']);
    assert.deepEqual(result.links, []);
  }
  const result = await run({
    reserve: async (_name, args) => args.p_provider === 'firecrawl',
    firecrawl: { success: true, data: { web: [{ url: notice }] } },
  });
  assert.deepEqual(result.events, ['reserve tavily', 'reserve firecrawl', firecrawl]);
  assert.deepEqual(result.links, [notice]);
});

test('only exact first-party and safe public HTML candidate paths are returned', async () => {
  for (const url of [
    'https://manchester.ac.uk/study/', `https://${host}.evil.com/study/`, `http://${host}/study/`,
    `https://user@${host}/study/`, `https://${host}/study/?code=secret`, `https://${host}/study/#anchor`,
    `https://${host}:443/study/`, `https://${host}/foo/../study/`, `https://${host}/goto/%2f%2fevil.com`,
    `https://${host}/study/award.PDF`, `https://${host}/study/award.zip`, `https://${host}/login/`,
    `https://${host}/study/application-portal/`, `https://${host}/`,
  ]) {
    const result = await run({ tavily: { results: [{ url }] }, env: { FIRECRAWL_FREE_TIER_ENABLED: 'false' } });
    assert.deepEqual(result.links, [], url);
    assert.deepEqual(result.events, ['reserve tavily', tavily]);
  }
});

test('malformed public query or host configuration fails before reserving requests', async () => {
  for (const badQuery of ['', 'https://private.example/path', 'query\nsecond line', 'apply via a@b.org', 'query site:com', 'query '.repeat(31)]) {
    const result = await run({ query: badQuery });
    assert.deepEqual(result.events, []);
  }
  for (const hosts of [
    [], ['*.manchester.ac.uk'], [`${host}/study`], ['user@manchester.ac.uk'],
    ['127.0.0.1'], ['source.pages.dev'], ['scholarships.smapply.io'], ['apply.manchester.ac.uk'],
  ]) {
    const result = await run({ hosts });
    assert.deepEqual(result.events, []);
  }
});
