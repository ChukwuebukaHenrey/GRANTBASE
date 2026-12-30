import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { CatalogueRow } from '../../../scripts/lib.ts';
import { channelEvidence } from '../src/evidence.ts';

test('private excerpts must match the public digest, never supply the site URL or facts', () => {
  const quote = 'A sample award for test purposes.';
  const ref = {url:'https://example.org',field:'benefit',quote_hash:createHash('sha256').update(quote).digest('hex')};
  const rows = [{doc:{evidence:[ref]}, snapshot_hash:'a'.repeat(64)}] as CatalogueRow[];
  const result = channelEvidence(rows,[quote]);
  assert.deepEqual(result[0].doc.evidence,[{...ref,quote}]);
  assert.deepEqual(rows[0].doc.evidence,[ref]);
  assert.equal(result[0].snapshot_hash, rows[0].snapshot_hash);
  for (const invalid of [[],[quote+'!'],null,[{quote}],['']]) assert.throws(() => channelEvidence(rows,invalid));
  const altered = { ...rows[0], doc:{...rows[0].doc, evidence:[{...ref,quote:'Changed.'}]}};
  assert.throws(() => channelEvidence([altered],[quote]),/changed evidence/);
});
