import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPreview, robots, sitemap } from '../src/search-index.ts';
import { listingJsonLd } from '../src/display.ts';
import type { PublicDoc } from '../src/index.ts';

const site = new URL('https://opportunities.example/');
const now = '2027-01-01T23:00:00.000Z'; // Start of 2 January in Lagos.
const cycle = '00000000-0000-4000-8000-000000000001';
const listing = (programme_slug: string, changes: Partial<PublicDoc> = {}) =>
  ({ programme_slug, cycle_id: cycle, status: 'published', deadline_at: null, ...changes }) as PublicDoc;

test('staging and local builds do not advertise a sitemap and expose noindex to crawlers', () => {
  for (const origin of ['https://grantbase-staging.pages.dev', 'https://abc.grantbase-staging.pages.dev', 'http://127.0.0.1:4321']) {
    const preview = new URL(origin);
    assert.equal(isPreview(preview), true);
    assert.doesNotMatch(robots(preview), /Sitemap:|Disallow: \/$/m);
  }
  assert.equal(isPreview(site), false);
  assert.match(robots(site), /^Sitemap: https:\/\/opportunities\.example\/sitemap\.xml$/m);
  assert.match(robots(site), /^Disallow: \/cal\/$/m);
});

test('sitemap uses only canonical, active listings, respects WAT and recheck boundaries, and paginates once', () => {
  const docs = [
    listing('rolling', { rolling: true }), listing('rolling', { rolling: true }),
    listing('ended', { deadline_at: now }), listing('today', { deadline_on: '2027-01-02' }),
    listing('yesterday', { deadline_on: '2027-01-01' }), listing('closed', { status: 'closed' }),
    listing('archived', { status: 'archived' }),
    listing('expired', { open_when_checked: true, last_checked_at: '2026-12-25T23:00:00Z' }),
    listing('fresh', { open_when_checked: true, last_checked_at: '2026-12-26T00:00:00Z' }),
  ];
  const xml = sitemap(site, docs, now, 2);
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]));
  assert.ok(urls.every(u => u.origin === site.origin && !u.search && !u.hash));
  const paths = urls.map(u => u.pathname);
  assert.deepEqual(paths.filter(p => p.startsWith('/p/')), ['/p/fresh','/p/rolling','/p/today'].map(p => p + '/' + cycle));
  assert.deepEqual(paths.filter(p => p.startsWith('/discover')), ['/discover','/discover/2']);
  assert.doesNotMatch(xml, /\/(admin|tracker|saved|notifications|calendar|go|account|preferences|auth)\b/);
  assert.doesNotMatch(sitemap(site, [], now, 24), /\/p\/|\/discover\//);
  assert.throws(() => sitemap(site, docs, now, 0));
  assert.throws(() => sitemap(site, [listing('../admin')], now, 24));
  assert.equal(listingJsonLd(docs[5], 'https://opportunities.example/p/closed').eventStatus, undefined);
});
