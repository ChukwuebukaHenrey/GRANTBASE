import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DB_ERRORS, friendlyDbError } from '../src/errors.ts';

test('P-ERR every GB error code raised in the migrations has user-facing copy, and none is orphaned', () => {
  const dir = new URL('../../../db/migrations/', import.meta.url);
  const sql = [...readdirSync(dir), '../production-catalogue-guard.sql']
    .map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  const raised = new Set([...sql.matchAll(/'(GB\d{3})\b/g)].map((m) => m[1]));
  assert.ok(raised.size >= 15);
  for (const c of raised) assert.ok(DB_ERRORS[c], `missing copy for ${c}`);
  for (const c of Object.keys(DB_ERRORS)) assert.ok(raised.has(c), `copy for ${c} but nothing raises it`);
});
test('P-ERR2 friendly mapping', () => {
  assert.match(friendlyDbError('GB088 Remove the fixture marker.'), /official sources/);
  assert.match(friendlyDbError('GB023 at least one evidence quote is required'), /evidence quote/);
  assert.match(friendlyDbError('connection reset'), /Something went wrong/);
});
