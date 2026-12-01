import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { authorise, constantTimeEqual } from '../../supabase/functions/dispatcher/auth.ts';

const SECRET = 's'.repeat(40);
test('SEC-14 dispatcher refuses when DISPATCH_SECRET is unset, empty or short (never "Bearer undefined")', () => {
  for (const secret of [undefined, null, '', 'short', 'x'.repeat(31)]) {
    for (const header of ['Bearer undefined', `Bearer ${secret}`, 'Bearer ', null, `Bearer ${SECRET}`]) {
      const r = authorise(header, secret as never);
      assert.equal(r.ok, false, `${String(secret)} / ${String(header)}`);
      assert.equal(!r.ok && r.status, 500);
    }
  }
});
test('SEC-14 dispatcher accepts only the exact bearer secret', () => {
  assert.deepEqual(authorise(`Bearer ${SECRET}`, SECRET), { ok: true });
  for (const h of [null, '', SECRET, `bearer ${SECRET}`, `Bearer ${SECRET} `, `Bearer ${SECRET}x`, `Bearer ${SECRET.slice(1)}`, 'Bearer ']) {
    const r = authorise(h, SECRET); assert.equal(r.ok, false, String(h)); assert.equal(!r.ok && r.status, 403);
  }
});
test('SEC-14 constantTimeEqual is correct, including empty and unequal lengths', () => {
  assert.equal(constantTimeEqual('', ''), true);
  assert.equal(constantTimeEqual('a', ''), false); assert.equal(constantTimeEqual('', 'a'), false);
  assert.equal(constantTimeEqual('abc', 'abc'), true); assert.equal(constantTimeEqual('abc', 'abd'), false); assert.equal(constantTimeEqual('abc', 'abcd'), false);
});
test('SEC-14 the edge function uses authorise() and no longer compares the header inline', () => {
  const src = readFileSync(new URL('../../supabase/functions/dispatcher/index.ts', import.meta.url), 'utf8');
  assert.match(src, /authorise\(req\.headers\.get\('Authorization'\), Deno\.env\.get\('DISPATCH_SECRET'\)\)/);
  assert.ok(!/!== `Bearer/.test(src));
});
