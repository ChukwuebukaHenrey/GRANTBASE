import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeJson, safeNextPath, canonicalPath } from '../src/web.ts';

test('SEC-08 safeJson cannot close a <script> element and still round-trips', () => {
  const v = { name: '</script><meta http-equiv=refresh content="0;url=https://evil.example">', note: 'a & b > c', ls: 'x\u2028y\u2029z' };
  const s = safeJson(v);
  assert.ok(!/[<>&\u2028\u2029]/.test(s), s);
  assert.ok(s.includes('\\u003c/script\\u003e'));
  assert.deepEqual(JSON.parse(s), v);
  assert.equal(safeJson(undefined), 'null');
});

test('SEC-05 safeNextPath only ever yields a same-origin path', () => {
  const bad = ['/%09/evil.example', '/%0a/evil.example', '/%0D/evil.example', '/\t/evil.example', '/\\evil.example', '/%5Cevil.example',
    '//evil.example', '/%2F/evil.example', 'https://evil.example', 'javascript:alert(1)', '', '%2F%2Fevil.example', '/%252F%252Fevil.example',
    '/\u2028/x', '/%E0%A4%A'];
  for (const b of bad) assert.equal(safeNextPath(b), '/saved', JSON.stringify(b));
  assert.equal(safeNextPath(null), '/saved');
  assert.equal(safeNextPath('/p/example-scholarship?save=abc#fit'), '/p/example-scholarship?save=abc#fit');
  assert.equal(safeNextPath('/account', '/'), '/account');
  for (const b of bad) {
    const out = safeNextPath(b);
    assert.equal(new URL(out, 'https://grantbase.ng').origin, 'https://grantbase.ng');
  }
});

test('GB-F-004 canonicalPath drops .html and index', () => {
  assert.equal(canonicalPath('/index.html'), '/');
  assert.equal(canonicalPath('/'), '/');
  assert.equal(canonicalPath('/discover.html'), '/discover');
  assert.equal(canonicalPath('/p/some-slug.html'), '/p/some-slug');
  assert.equal(canonicalPath('/about/index.html'), '/about');
  assert.equal(canonicalPath('/about/verification'), '/about/verification');
});
