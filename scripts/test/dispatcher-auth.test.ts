import { createHash } from 'node:crypto';
import { consumeTicket, pagesHook, stagingCycleLinks } from '../../supabase/functions/dispatcher/staging.ts';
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

test('staging tickets require exact format and send only SHA-256 to the verifier', async () => {
  const token = 'ab'.repeat(32);
  const issued = new Set([createHash('sha256').update(token).digest('hex')]);
  for (const h of [null, token, 'Bearer ', 'Bearer short', 'Bearer ' + token + 'x']) {
    assert.equal(await consumeTicket(h, async () => assert.fail('malformed ticket reached verifier')), false);
  }
  const verify = async (digest: string) => issued.delete(digest);
  assert.equal(await consumeTicket('Bearer ' + token, verify), true);
  assert.equal(await consumeTicket('Bearer ' + token, verify), false);
});

test('staging build hooks are restricted to Cloudflare Pages', () => {
  const hook = 'https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/1234-abcd';
  assert.equal(pagesHook(hook), hook);
  for (const value of [undefined, '', hook + '?x=y', hook.replace('https:', 'http:'), hook.replace('.com/', '.com.example/')]) {
    assert.equal(pagesHook(value), undefined);
  }
});

test('staging delivery uses the staging domain, even for email context with canonical URLs',()=>{
  const page='/p/programme-2027', go='/go/0ec2bda1-84eb-4c02-9716-010a14a338b1';
  const host='https://grantbase-staging.pages.dev';
  const ctx={page_url:'https://grantbase.ng'+page,go_url:'https://grantbase.ng'+go,label:'2027'};
  const expected={page_url:host+page,go_url:host+go,label:'2027'};
  assert.deepEqual(stagingCycleLinks(ctx),expected);
  assert.deepEqual(stagingCycleLinks(expected),expected);
  assert.deepEqual(stagingCycleLinks({page_url:ctx.page_url}),{page_url:expected.page_url});
  assert.throws(()=>stagingCycleLinks({...ctx,go_url:'https://example.org'+go}));
  assert.throws(()=>stagingCycleLinks({...ctx,page_url:ctx.page_url+'?extra=1'}));
});
