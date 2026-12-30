import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFINITIONS, NOT_MEASURED, buildReport, costPerClick, lagosDay, type ClickRow } from '../src/index.ts';

test('report ladder: raw >= filtered >= token-unique, and labels what is not measured', () => {
  const rows: ClickRow[] = [
    { token: 'a', channel: 'email', is_filtered: false, at: '2026-12-01T10:00:00Z' },
    { token: 'a', channel: 'email', is_filtered: false, at: '2026-12-01T11:00:00Z' },   // forwarded / repeat
    { token: 'b', channel: 'email', is_filtered: true, at: '2026-12-01T10:00:01Z' },    // scanner
    { token: 'p1', channel: 'wa_channel', is_filtered: false, at: '2026-12-02T09:00:00Z' },
    { token: 'p1', channel: 'wa_channel', is_filtered: false, at: '2026-12-02T09:05:00Z' },
  ];
  const r = buildReport(rows);
  assert.equal(r.raw_clicks, 5); assert.equal(r.filtered_clicks, 4); assert.equal(r.token_unique_clicks, 2);
  assert.ok(r.raw_clicks >= r.filtered_clicks && r.filtered_clicks >= r.token_unique_clicks);
  assert.match(DEFINITIONS.filtered_clicks, /scanners.*bots.*10 seconds/);
  assert.match(DEFINITIONS.token_unique_clicks, /per post/);
  assert.deepEqual(r.definitions, DEFINITIONS);
  assert.deepEqual(r.not_measured, NOT_MEASURED);
  assert.ok(r.not_measured.some((s) => /Applications/.test(s)));
  assert.equal(costPerClick(12000, r), 3000);
});
test('LOG-16b report days are Lagos days (WAT), not UTC days', () => {
  assert.equal(lagosDay('2026-12-01T23:30:00Z'), '2026-12-02');
  assert.equal(lagosDay('2026-12-01T22:59:59Z'), '2026-12-01');
  const r = buildReport([{ token: 't', channel: 'email', is_filtered: false, at: '2026-12-01T23:30:00Z' }]);
  assert.deepEqual(Object.keys(r.by_day), ['2026-12-02']);
});
