import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSourceFeed, runSourceCollector } from '../src/source-collector.ts';

const url = 'https://funder.example.org/feed.xml';
const rss = '<rss version="2.0"><channel><title>Example funder</title><item>' +
  '<title>Fellowship &amp; research</title><guid isPermaLink="false">001</guid>' +
  '<link>https://funder.example.org/opportunity</link></item></channel></rss>';
const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><title>Example funder</title><entry>' +
  '<id>002</id><title>Student grant</title><link rel="self" href="/ignored"/>' +
  '<link rel="alternate" href="/grants/2027#details"/></entry></feed>';

test('RSS and Atom contribute minimal leads, and Atom chooses the alternate application announcement', () => {
  assert.deepEqual(parseSourceFeed(rss, url), {
    result: 'ok',
    leads: [{ external_id: '001', title: 'Fellowship & research', url: 'https://funder.example.org/opportunity' }],
  });
  assert.deepEqual(parseSourceFeed(atom, url), {
    result: 'ok',
    leads: [{ external_id: '002', title: 'Student grant', url: 'https://funder.example.org/grants/2027' }],
  });
});

test('Atom resolves inherited xml:base at the feed, entry and alternate link without leaking across siblings', () => {
  const body = `<a:feed xmlns:a="http://www.w3.org/2005/Atom" xml:base="https://news.example.org/calls/">
    <a:entry xml:base="2027/"><a:title>New</a:title><a:link rel="self" xml:base="/ignored/" href="item"/>
      <a:link rel=" alternate " xml:base="student/" href=" apply#details "/></a:entry>
    <a:entry base="other/"><a:title>Open</a:title><a:link href="open"/></a:entry>
    <a:entry xml:base="http://unsafe.example.org/"><a:title>Skip</a:title><a:link href="grant"/></a:entry>
    <a:entry><a:title>Broken</a:title><a:link xml:base="bad base" href="apply"/></a:entry>
  </a:feed>`;
  assert.deepEqual(parseSourceFeed(body, url).leads, [
    { title: 'New', external_id: null, url: 'https://news.example.org/calls/2027/student/apply' },
    { title: 'Open', external_id: null, url: 'https://news.example.org/calls/open' },
  ]);
});

test('invalid or unexpected documents differ from a valid empty feed', () => {
  for (const body of ['<html><title>Log in</title></html>', '<rss><channel><title>Broken</channel></rss>',
    '<!DOCTYPE rss [<!ENTITY custom "value">]>' + rss]) {
    assert.deepEqual(parseSourceFeed(body, url), { result: 'invalid_feed', leads: [] });
  }
  assert.deepEqual(parseSourceFeed('<rss><channel><title>Empty</title></channel></rss>', url), { result: 'ok', leads: [] });
});

test('feed announcements cannot introduce unsafe link schemes or get fetched as further sources', () => {
  for (const target of ['http://funder.example.org/', 'javascript:alert(1)', 'https://127.0.0.1/', 'https://u@funder.example.org/', 'https://local.internal/']) {
    assert.deepEqual(parseSourceFeed(rss.replace('https://funder.example.org/opportunity', target), url).leads, []);
  }
  const item = '<item><title>Opportunity</title><link>/apply</link></item>';
  const oversized = '<rss><channel>' + item.repeat(101) + '</channel></rss>';
  const result = parseSourceFeed(oversized, url);
  assert.equal(result.result, 'truncated');
  assert.equal(result.leads.length, 100);
});

test('the collector skips Devpost feeds and submits Devpost event links from approved feeds without visiting them', async () => {
  const announcement = rss.replace('https://funder.example.org/opportunity', 'https://event.devpost.com/');
  const restricted = 'https://devpost.com/feed\nhttps://events.devpost.com/feed\nhttps://DEEP.EVENT.Devpost.COM./rss';
  await runSourceCollector({ SUPABASE_URL: 'https://database.example.org', SOURCE_FEED_URLS: restricted },
    async () => { throw new Error('restricted feeds should never trigger sign-in'); });
  const records: { url: string; options?: RequestInit }[] = [];
  let claims = 0;
  const fetcher: typeof fetch = async (input, options) => {
    const requestUrl = String(input);
    records.push({ url: requestUrl, options });
    if (requestUrl.endsWith('grant_type=password')) return Response.json({ access_token: 'collector-jwt' });
    if (requestUrl.endsWith('/claim_source_feed')) return Response.json(
      ++claims === 1 ? [{ source_id: 'source', url, lease_id: 'lease' }] : [],
    );
    if (requestUrl === url) return new Response(announcement);
    if (requestUrl.endsWith('/finish_source_feed')) return Response.json(1);
    throw new Error('unexpected URL');
  };
  await runSourceCollector({
    SUPABASE_URL: 'https://database.example.org', SUPABASE_ANON_KEY: 'anon',
    SOURCE_COLLECTOR_EMAIL: 'collector@example.org', SOURCE_COLLECTOR_PASSWORD: 'dummy',
    SOURCE_FEED_URLS: restricted + '\n' + url,
  }, fetcher);
  assert.equal(records.length, 5);
  assert.deepEqual(JSON.parse(String(records[1].options?.body)), { p_allowed: [url] });
  assert.equal(new Headers(records[1].options?.headers).get('Authorization'), 'Bearer collector-jwt');
  assert.equal(new Headers(records[2].options?.headers).get('Authorization'), null);
  assert.equal(new Headers(records[2].options?.headers).get('apikey'), null);
  assert.equal(new Headers(records[2].options?.headers).get('User-Agent'),
    'GrantbaseFeedCollector/1.0 (+https://grantbase-staging.pages.dev/about/verification)');
  assert.equal(records[2].options?.redirect, 'error');
  assert.deepEqual(JSON.parse(String(records[3].options?.body)), {
    p_source: 'source', p_lease: 'lease', p_result: 'ok',
    p_leads: [{ external_id: '001', title: 'Fellowship & research', url: 'https://event.devpost.com/' }],
  });
});

test('disabled schedules never call external systems, and feed failures are recorded', async () => {
  const env = {
    SUPABASE_URL: 'https://database.example.org', SUPABASE_ANON_KEY: 'anon',
    SOURCE_COLLECTOR_EMAIL: 'collector@example.org', SOURCE_COLLECTOR_PASSWORD: 'dummy',
  };
  await runSourceCollector(env, async () => { throw new Error('unexpected request'); });
  for (const [response, expected] of [
    [new Response(null, { status: 302 }), 'unreachable'],
    [new Response(null, { status: 403 }), 'denied'],
    [new Response('x'.repeat(256 * 1024 + 1)), 'invalid_feed'],
  ] as const) {
    let claims = 0;
    let result: unknown;
    await runSourceCollector({ ...env, SOURCE_FEED_URLS: url }, async (input, options) => {
      const requestUrl = String(input);
      if (requestUrl.endsWith('grant_type=password')) return Response.json({ access_token: 'collector-jwt' });
      if (requestUrl.endsWith('/claim_source_feed')) return Response.json(
        ++claims === 1 ? [{ source_id: 'source', url, lease_id: 'lease' }] : [],
      );
      if (requestUrl === url) return response;
      result = JSON.parse(String(options?.body)).p_result;
      return Response.json(0);
    });
    assert.equal(result, expected);
  }
});

test('an unexpected claimed URL is refused before any feed request', async () => {
  const calls: string[] = [];
  await assert.rejects(runSourceCollector({
    SUPABASE_URL: 'https://database.example.org', SUPABASE_ANON_KEY: 'anon',
    SOURCE_COLLECTOR_EMAIL: 'collector@example.org', SOURCE_COLLECTOR_PASSWORD: 'dummy', SOURCE_FEED_URLS: url,
  }, async (input) => {
    calls.push(String(input));
    return String(input).endsWith('grant_type=password') ? Response.json({ access_token: 'collector-jwt' }) :
      Response.json([{ source_id: 'source', url: 'https://other.example.org/feed', lease_id: 'lease' }]);
  }), /unconfigured feed/);
  assert.equal(calls.length, 2);
});
