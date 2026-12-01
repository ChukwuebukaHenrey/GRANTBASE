import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomToken, sha256Hex, ipHash, provenanceRef, classifyUserAgent, classifyRequest, decideRedirect, safeTarget, normaliseHost } from '../src/index.ts';

test('tokens are 22-char base64url and unique', () => {
  const s = new Set(Array.from({ length: 2000 }, randomToken));
  assert.equal(s.size, 2000);
  for (const t of s) assert.match(t, /^[A-Za-z0-9_-]{22}$/);
});
test('sha256Hex matches Postgres app.sha256_hex for the same input', async () => {
  // value produced by Postgres: select app.sha256_hex('conf-raw')  (tokens hashed at the edge must match DB hashes)
  assert.equal(await sha256Hex('conf-raw'), '2fa788f6f34f72627e5c231fcbfb7166c420d3420c388e7ade863ceacd67ad74');
  assert.match(await sha256Hex('x'), /^[0-9a-f]{64}$/);
});
test('ip hash rotates daily and never contains the IP', async () => {
  const a = await ipHash('102.89.1.1', 's', '2026-12-01'), b = await ipHash('102.89.1.1', 's', '2026-12-02');
  assert.notEqual(a, b); assert.ok(!a.includes('102'));
  assert.equal(a, await ipHash('102.89.1.1', 's', '2026-12-01'));
});
test('provenance refs differ per client and are stable', async () => {
  const a = await provenanceRef('client-a', 'c1', 'k'), b = await provenanceRef('client-b', 'c1', 'k');
  assert.notEqual(a, b); assert.equal(a, await provenanceRef('client-a', 'c1', 'k')); assert.match(a, /^gb_/);
});
test('user-agent classes filter scanners, previews and bots', () => {
  assert.equal(classifyUserAgent('Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile Safari/537.36'), 'browser');
  assert.equal(classifyUserAgent('WhatsApp/2.23.20.0 A'), 'preview');
  assert.equal(classifyUserAgent('TelegramBot (like TwitterBot)'), 'preview');
  assert.equal(classifyUserAgent('Mozilla/5.0 (compatible; Barracuda Sentinel)'), 'scanner');
  assert.equal(classifyUserAgent('python-requests/2.31'), 'bot');
  assert.equal(classifyUserAgent(''), 'bot');
});
test('GB-F-021 real-world user agents: real phones are browsers, crawlers and scanners are not', () => {
  const browsers = [
    'Mozilla/5.0 (Linux; Android 11; CUBOT P50) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 10; CUBOT_X30 Build/QP1A.190711.020; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/114.0.5735.131 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 13; TECNO KG5k) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 12; Infinix X669) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 9; itel W5504) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 Mobile Safari/537.36',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/119.0.6045.169 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0',
    'Mozilla/5.0 (Android 12; Mobile; rv:109.0) Gecko/118.0 Firefox/118.0',
    'Opera/9.80 (Android; Opera Mini/36.2.2254/119.132; U; en) Presto/2.12.423 Version/12.16',
  ];
  for (const ua of browsers) assert.equal(classifyUserAgent(ua), 'browser', ua);
  const bots = [
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
    'Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)',
    'Mozilla/5.0 (compatible; MJ12bot/v1.4.8; http://mj12bot.com/)',
    'Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)',
    'curl/8.4.0', 'Wget/1.21.3', 'python-requests/2.31.0', 'Go-http-client/2.0', 'Mozilla/5.0 HeadlessChrome/120.0.0.0 Safari/537.36', '',
  ];
  for (const ua of bots) assert.equal(classifyUserAgent(ua), 'bot', ua);
  assert.equal(classifyUserAgent('Mozilla/5.0 (Windows NT 10.0) Safari/537.36 Microsoft Office/16.0 (Microsoft Outlook 16.0.1; Pro)'), 'scanner');
  assert.equal(classifyUserAgent('Mozilla/5.0 (compatible; Mimecast URL Protect)'), 'scanner');
  assert.equal(classifyUserAgent('Mozilla/5.0 (Windows NT 10.0; WOW64) Safelinks'), 'scanner');
  assert.equal(classifyUserAgent('facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)'), 'preview');
  assert.equal(classifyUserAgent('Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)'), 'preview');
});
test('GB-F-021 prefetch / prerender requests are not counted as human clicks', () => {
  const ua = 'Mozilla/5.0 (Linux; Android 11; CUBOT P50) Chrome/120 Mobile Safari/537.36';
  const h = (o: Record<string, string>) => new Headers(o);
  assert.equal(classifyRequest(ua, h({})), 'browser');
  assert.equal(classifyRequest(ua, h({ 'Sec-Purpose': 'prefetch' })), 'preview');
  assert.equal(classifyRequest(ua, h({ 'Sec-Purpose': 'prefetch;prerender' })), 'preview');
  assert.equal(classifyRequest(ua, h({ Purpose: 'prefetch' })), 'preview');
  assert.equal(classifyRequest('curl/8', h({ 'Sec-Purpose': 'prefetch' })), 'bot');
});

const ORG = { orgDomain: 'example.org', allowedHosts: ['forms.partner.com'] };
test('GB-F-011 safeTarget table: only canonical https URLs on the approved host pass', () => {
  const pass: Array<[string, string]> = [
    ['https://example.org/apply', 'example.org'],
    ['https://apply.example.org/f?x=1#y', 'apply.example.org'],
    ['https://EXAMPLE.ORG/Apply', 'example.org'],             // uppercase host is normalised, not refused
    ['https://forms.partner.com/x', 'forms.partner.com'],     // explicitly allowed host
  ];
  for (const [u, host] of pass) { const r = safeTarget(u, ORG); assert.ok(r.ok, u); assert.equal(r.ok && r.host, host); }
  const fail: string[] = [
    'https://evil.example\\.example.org/pay-fee',            // SEC-02 backslash: browsers read host evil.example
    'https://evil\\.example.org',
    'https://example.org\\@evil.example/',
    'https://example.org:x@evil.example/pay-fee',            // SEC-02 userinfo
    'https://example.org@evil.example/',
    'https://user:pw@example.org/',
    'https://example.org:8443/',                              // non-default port (even the default 443 is refused: not canonical)
    'https://example.org:443/',
    'https://example.org./',                                  // trailing dot
    'https://evil.example.example.org./',
    'https://EVIL.example%2E.example.org/',                   // percent-escape in host
    'https://evil.example\t.example.org/',                    // tab: parsers strip it
    'https://evil.example\n.example.org/',
    'https://example.org /x',
    'http://example.org/',                                    // not https
    'javascript:alert(1)', 'data:text/html,<script>1</script>', 'JAVASCRIPT:alert(1)', 'ftp://example.org/', '//example.org/', 'example.org',
    'https://notexample.org/', 'https://example.org.evil.example/', 'https://evil.example/?u=example.org',
    'https://xn--exmple-cua.org/',                            // punycode of a different (homograph) domain
    'https://exämple.org/',                                   // unicode IDN: parser rewrites it, so refuse as non-canonical
    'https://[::1]/', 'https://127.0.0.1/', 'https://', 'https:///example.org',
    '', null as never, undefined as never,
  ];
  for (const u of fail) assert.equal(safeTarget(u, ORG).ok, false, String(u));
});
test('GB-F-011 safeTarget: punycode hosts match only when approved as punycode; empty approvals fail closed', () => {
  assert.ok(safeTarget('https://xn--exmple-cua.org/a', { orgDomain: 'xn--exmple-cua.org' }).ok);
  assert.ok(safeTarget('https://www.xn--exmple-cua.org/a', { orgDomain: 'XN--EXMPLE-CUA.ORG.' }).ok);   // approval normalised: case, trailing dot
  assert.equal(safeTarget('https://example.org/', {}).ok, false);
  assert.equal(safeTarget('https://example.org/', { orgDomain: null, allowedHosts: [] }).ok, false);
  assert.equal(safeTarget('https://example.org/', { orgDomain: 'org' }).ok, true);   // approval is whatever the DB says; the DB owns the domain list
  assert.equal(safeTarget('https://a.example.org/', { allowedHosts: ['example.org'] }).ok, false);   // allowed hosts are exact, not suffix
  assert.equal(normaliseHost('Example.ORG.'), 'example.org'); assert.equal(normaliseHost('ex ample.org'), null); assert.equal(normaliseHost('a/b'), null);
});
test('R-01..R-06 /go decisions fail closed', () => {
  const t = { url: 'https://example.org/apply', approved: { orgDomain: 'example.org' } };
  assert.equal(decideRedirect({ dbReachable: true, found: true, status: 'withdrawn', allowed: true, ...t }).action, 'blocked');
  assert.equal(decideRedirect({ dbReachable: false, blocklisted: true }).action, 'blocked');
  assert.equal(decideRedirect({ dbReachable: false }).action, 'interstitial');
  assert.equal(decideRedirect({ dbReachable: true, found: true, status: 'closed', allowed: true }).action, 'closed');
  assert.equal(decideRedirect({ dbReachable: true, found: true, status: 'published', allowed: false, ...t }).action, 'blocked');
  assert.equal(decideRedirect({ dbReachable: true, found: true, status: 'published', allowed: true, riskScore: 25, publishedHoursAgo: 5, ...t }).action, 'interstitial');
  assert.equal(decideRedirect({ dbReachable: true, found: true, status: 'published', allowed: true, riskScore: 0, publishedHoursAgo: 5, ...t }).action, 'redirect');
  assert.equal(decideRedirect({ dbReachable: true, found: false }).action, 'not_found');
});
test('GB-F-011 decideRedirect never redirects or shows a link for an unsafe or unapproved target', () => {
  const base = { dbReachable: true, found: true, status: 'published', allowed: true, riskScore: 0, publishedHoursAgo: 500 };
  for (const url of ['https://evil.example\\.example.org/pay-fee', 'https://example.org:x@evil.example/pay-fee', 'http://example.org/', 'javascript:alert(1)', null]) {
    const d = decideRedirect({ ...base, url, approved: { orgDomain: 'example.org' } });
    assert.equal(d.action, 'blocked', String(url));
    // the same refusal applies when risk would otherwise give an interstitial that renders the link
    assert.equal(decideRedirect({ ...base, riskScore: 30, publishedHoursAgo: 1, url, approved: { orgDomain: 'example.org' } }).action, 'blocked', String(url));
  }
  assert.equal(decideRedirect({ ...base, url: 'https://example.org/a' }).action, 'blocked');   // no approved host from the DB: fail closed
});
