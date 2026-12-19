import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchHackClub, reviewHackClub } from '../../apps/worker/src/hack-club.ts';

const event = {
  id: 'p_1', name: 'Example hackathon', website: 'https://example.org/events?utm_source=ref#join',
  countryCode: 'NG', city: 'Ikeja', state: 'Lagos', start: '2027-01-10T14:00:00.000Z', end: '2027-01-11T14:00:00Z',
  virtual: false, hybrid: false, description: 'do not copy', contact: 'private@example.org',
};
const now = Date.parse('2027-01-10T16:00:00Z');

test('Hack Club credits the source, minimises fields, and retains ongoing Nigerian events for review', () => {
  const batch = reviewHackClub([event], now);
  assert.deepEqual(batch.attribution, { name: 'Hack Club Hackathons', url: 'https://hackathons.hackclub.com/' });
  assert.match(batch.review, /organiser/);
  assert.deepEqual(batch.leads, [{
    external_id: 'p_1', title: event.name, url: 'https://example.org/events', starts_at: event.start,
    ends_at: '2027-01-11T14:00:00.000Z', country_code: 'NG', city: 'Ikeja', state: 'Lagos', virtual: false, hybrid: false,
  }]);
  assert.equal(reviewHackClub([event], Date.parse(event.end)).leads.length, 0);
});

test('Hack Club permits virtual and hybrid leads without assuming Nigerian eligibility', () => {
  const foreign = { ...event, countryCode: 'GH' };
  assert.deepEqual(reviewHackClub([foreign, { ...foreign, virtual: 'true' }], now).leads, []);
  assert.equal(reviewHackClub([{ ...foreign, virtual: true, countryCode: null }], now).leads.length, 1);
  assert.equal(reviewHackClub([{ ...foreign, hybrid: true }], now).leads.length, 1);
});

test('Hack Club deduplicates repeated IDs and event links, keeping future editions', () => {
  const rows = [event, { ...event, website: 'https://example.org/other' }, { ...event, id: '2', website: 'https://example.org/events' },
    { ...event, id: '3', start: '2028-01-10T12:00:00Z', end: '2028-01-10T15:00:00Z' }];
  assert.deepEqual(reviewHackClub(rows, now).leads.map(r => r.external_id), ['p_1', '3']);
});

test('Hack Club refuses invalid dates, unsafe URLs and malformed data', () => {
  const urls = ['http://example.org/', 'https://127.0.0.1/', 'https://[::1]/', 'https://x.internal/', 'https://localhost/',
    'https://a@b.org', 'https://a.org:8443', 'javascript:alert(1)', 'https://a.org\\evil', 'not a url'];
  for (const website of urls) assert.deepEqual(reviewHackClub([{ ...event, website }], now).leads, [], website);
  const malformed = [null, {}, { ...event, name: '<img>' }, { ...event, id: null }, { ...event, start: event.end },
    { ...event, end: '2027-02-30T00:00:00Z' }, { ...event, end: '2027-01-12' }];
  assert.deepEqual(reviewHackClub(malformed, now).leads, []);
  assert.throws(() => reviewHackClub({}), /array/);
});

test('one fixed read, no follow-up requests to organisers or authentication', async () => {
  let calls = 0;
  const result = await fetchHackClub(async (url, opts) => {
    calls++;
    assert.equal(url, 'https://hackathons.hackclub.com/api/events/upcoming/');
    assert.equal(opts?.redirect, 'manual');
    assert.equal(opts?.method ?? 'GET', 'GET');
    assert.equal(new Headers(opts?.headers).has('Authorization'), false);
    return Response.json([{ ...event, end: '2099-01-01T00:00:00Z' }]);
  });
  assert.equal(calls, 1);
  assert.equal(result.leads.length, 1);
});

test('Hack Club rejects denied, oversized or invalid responses without exposing provider content', async () => {
  await assert.rejects(fetchHackClub(async () => new Response('private', { status: 403 })), /^Error: Expected Hack Club JSON, HTTP 403$/);
  await assert.rejects(fetchHackClub(async () => new Response('<p>oops</p>')), /Expected Hack Club JSON/);
  await assert.rejects(fetchHackClub(async () => Response.json('x'.repeat(262145))), /exceeds/);
  await assert.rejects(fetchHackClub(async () => new Response('{private', { headers: { 'content-type': 'application/json' } })), /^Error: Invalid Hack Club JSON$/);
});
