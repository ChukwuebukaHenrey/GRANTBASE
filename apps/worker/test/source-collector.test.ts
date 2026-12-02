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

test('the scheduled collector signs in, claims an approved feed, and submits a private batch', async () => {
  const records: { url: string; options?: RequestInit }[] = [];
  let claims = 0;
  const fetcher: typeof fetch = async (input, options) => {
    const requestUrl = String(input);
    records.push({ url: requestUrl, options });
    if (requestUrl.endsWith('grant_type=password')) return Response.json({ access_token: 'collector-jwt' });
    if (requestUrl.endsWith('/claim_source_feed')) return Response.json(
      ++claims === 1 ? [{ source_id: 'source', url, lease_id: 'lease' }] : [],
    );
    if (requestUrl === url) return new Response(rss);
    if (requestUrl.endsWith('/finish_source_feed')) return Response.json(1);
    throw new Error('unexpected URL');
  };
  await runSourceCollector({
    SUPABASE_URL: 'https://database.example.org', SUPABASE_ANON_KEY: 'anon',
    SOURCE_COLLECTOR_EMAIL: 'collector@example.org', SOURCE_COLLECTOR_PASSWORD: 'dummy',
    SOURCE_FEED_URLS: url,
  }, fetcher);
  assert.equal(records.length, 5);
  assert.deepEqual(JSON.parse(String(records[1].options?.body)), { p_allowed: [url] });
  assert.equal(new Headers(records[1].options?.headers).get('Authorization'), 'Bearer collector-jwt');
  assert.equal(new Headers(records[2].options?.headers).get('Authorization'), null);
  assert.equal(records[2].options?.redirect, 'error');
  assert.deepEqual(JSON.parse(String(records[3].options?.body)), {
    p_source: 'source', p_lease: 'lease', p_result: 'ok', p_leads: parseSourceFeed(rss, url).leads,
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
