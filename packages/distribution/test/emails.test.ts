import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEmail, type CycleCtx } from '../src/emails.ts';
import { marketingCompliant } from '../src/index.ts';
import { TEMPLATES } from '../src/templates.ts';
import { unsubscribeToken } from '../../platform/src/index.ts';
import type { OutboxRow } from '../src/dispatch.ts';

const cyc: Record<string, CycleCtx> = {
  a: { programme_name: 'Example <Undergrad> Scholarship', label: '2027 intake', deadline_at: '2027-02-12T22:59:00Z', page_url: 'https://grantbase.ng/p/example', go_url: 'https://grantbase.ng/go/a', status: 'published' },
  b: { programme_name: 'Rolling Fellowship', label: 'Rolling', deadline_at: null, page_url: 'https://grantbase.ng/p/rolling', status: 'published' },
  w: { programme_name: 'Gone Grant', label: '2026', page_url: 'https://grantbase.ng/p/gone', status: 'withdrawn' },
};
const deps = { origin: 'https://grantbase.ng', unsubscribeSecret: 'us', loadCycle: async (id: string) => cyc[id] ?? null };
const row = (template: string, priority: string, payload: Record<string, unknown>, recipient = 'reader@example.com'): OutboxRow =>
  ({ id: 1, channel: 'email', priority, recipient, template, payload });

test('E-01 every template declares the same priority the SQL enqueues', () => {
  assert.equal(TEMPLATES.subscribe_confirm.priority, 'P0'); assert.equal(TEMPLATES.deadline_reminder.priority, 'P1');
  assert.equal(TEMPLATES.cycle_corrected.priority, 'P1'); assert.equal(TEMPLATES.cycle_withdrawn.priority, 'P1');
  assert.equal(TEMPLATES.weekly_digest.priority, 'P3');
});
test('E-02 confirmation email carries the raw token and refuses a purged payload', async () => {
  const m = await buildEmail(row('subscribe_confirm', 'P0', { token: 'AAAAAAAAAAAAAAAAAAAAAA' }), deps);
  assert.match(m.html, /\/confirm\?token=AAAAAAAAAAAAAAAAAAAAAA/); assert.match(m.text, /confirm\?token=/);
  await assert.rejects(buildEmail(row('subscribe_confirm', 'P0', {}), deps), /purged/);
});
test('E-03 reminder escapes names, formats the deadline in WAT, links through /go', async () => {
  const m = await buildEmail(row('deadline_reminder', 'P1', { cycle_id: 'a', days: 2 }), deps);
  assert.equal(m.subject, 'Closes in 2 days: Example <Undergrad> Scholarship (2027 intake)');   // subject is plain text
  assert.match(m.html, /Example &lt;Undergrad&gt; Scholarship/); assert.ok(!m.html.includes('<Undergrad>'));
  assert.match(m.html, /23:59 WAT/); assert.match(m.html, /https:\/\/grantbase.ng\/go\/a/);
  assert.match(m.html, /never charges you/);
});
test('E-04 a reminder for a cycle that is no longer published is not sent', async () => {
  await assert.rejects(buildEmail(row('deadline_reminder', 'P1', { cycle_id: 'w', days: 2 }), deps), /skip/);
});
test('E-05 digest passes the marketing compliance check and uses the deterministic unsubscribe token', async () => {
  const m = await buildEmail(row('weekly_digest', 'P3', { week: '2027-W06', new: ['a', 'b', 'w'], closing: ['a'] }), deps);
  assert.deepEqual(marketingCompliant(m.html, m.headers), []);
  const tok = await unsubscribeToken('READER@example.com ', 'us');      // normalised the same way the Worker does
  assert.equal(m.headers['List-Unsubscribe'], `<https://grantbase.ng/u/${tok}>`);
  assert.equal(m.subject, '2 new opportunities, 1 closing this week');    // withdrawn item dropped
  assert.match(m.text, /Rolling \(no fixed deadline\)/);
});
test('E-06 digest sponsor block is always labelled Sponsored', async () => {
  const m = await buildEmail(row('weekly_digest', 'P3', { week: 'w', new: ['a'], closing: [], sponsor: { name: 'Acme', url: 'https://acme.example', line: 'Bootcamp <now>' } }), deps);
  assert.match(m.html, /Sponsored/); assert.match(m.html, /Bootcamp &lt;now&gt;/); assert.match(m.text, /SPONSORED: Acme/);
});
test('E-07 an empty digest is skipped rather than sent', async () => {
  await assert.rejects(buildEmail(row('weekly_digest', 'P3', { week: 'w', new: ['w'], closing: [] }), deps), /skip/);
});
test('E-08 withdrawn notice warns against paying anyone', async () => {
  const m = await buildEmail(row('cycle_withdrawn', 'P1', { cycle_id: 'w' }), deps);
  assert.match(m.text, /Do not pay anyone/);
});
