import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatchOnce, renderTemplate, type DispatchDeps, type OutboxRow } from '../src/dispatch.ts';

const unsubscribeUrl = 'https://grantbase.ng/u/AAAAAAAAAAAAAAAAAAAAAA';

function deps(rows: { build?: OutboxRow[]; email?: OutboxRow[] }, over: Partial<DispatchDeps> = {}) {
  const completed: Array<[number, boolean, string | undefined]> = []; const sentTo: string[] = []; const logs: string[] = [];
  const d: DispatchDeps = {
    dailyCap: 300, reserve: 45, batch: 100,
    claim: async (ch) => (ch === 'build' ? rows.build ?? [] : rows.email ?? []),
    complete: async (id, ok, err) => { completed.push([id, ok, err]); return ok ? 'sent' : 'retry'; },
    skip: async (id, reason) => { completed.push([id, false, 'SKIPPED ' + reason]); },
    renderEmail: async (r) => ({ subject: 's', html: r.priority === 'P3' ? `<a href="${unsubscribeUrl}">Unsubscribe</a>. We never charge you.` : 'hi', text: 'hi',
      headers: (r.priority === 'P3' ? { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {}) as Record<string, string> }),
    sendEmail: async (to) => { sentTo.push(to); return { ok: true }; },
    triggerBuild: async () => ({ ok: true }),
    log: (e) => logs.push(e), ...over,
  };
  return { d, completed, sentTo, logs };
}
const row = (id: number, priority: string, recipient: string | null = 'a@b.co', template = 'deadline_reminder'): OutboxRow =>
  ({ id, channel: 'email', priority, recipient, template, payload: {} });

test('D-01 sends claimed email and completes each row once', async () => {
  const { d, completed, sentTo } = deps({ email: [row(1, 'P1'), row(2, 'P3')] });
  const r = await dispatchOnce(d);
  assert.deepEqual(r, { sent: 2, failed: 0, builds: 0 }); assert.equal(sentTo.length, 2);
  assert.deepEqual(completed.map((c) => c[0]), [1, 2]);
});
test('D-02 provider failure is reported to the outbox for retry, not swallowed', async () => {
  const { d, completed } = deps({ email: [row(1, 'P1')] }, { sendEmail: async () => ({ ok: false, error: 'brevo 503' }) });
  const r = await dispatchOnce(d);
  assert.equal(r.failed, 1); assert.deepEqual(completed[0], [1, false, 'brevo 503']);
});
test('D-03 a non-compliant marketing email is never sent', async () => {
  const { d, sentTo, completed } = deps({ email: [row(1, 'P3')] }, { renderEmail: async () => ({ subject: 's', html: 'no footer', text: '', headers: {} }) });
  await dispatchOnce(d);
  assert.equal(sentTo.length, 0); assert.match(String(completed[0][2]), /compliance/);
});
test('D-04 quota exhausted: nothing claimed for email, builds still run', async () => {
  let claimedEmail = false;
  const { d, logs } = deps({ build: [{ id: 9, channel: 'build', priority: 'P1', recipient: null, template: 'site_build', payload: { reason: 'x' } }] },
    { dailyCap: 0, claim: async (ch) => { if (ch === 'email') claimedEmail = true; return ch === 'build' ? [{ id: 9, channel: 'build', priority: 'P1', recipient: null, template: 'site_build', payload: {} }] : []; } });
  const r = await dispatchOnce(d);
  assert.equal(r.builds, 1); assert.equal(claimedEmail, false); assert.ok(logs.includes('quota_exhausted'));
});
test('D-05 rows without a recipient fail safely', async () => {
  const { d, completed } = deps({ email: [row(1, 'P1', null)] });
  await dispatchOnce(d);
  assert.equal(completed[0][1], false);
});
test('D-06 template rendering escapes and requires every variable', () => {
  const t = { x: { subject: 'Deadline: {{title}}', html: '<p>{{title}}</p>', text: '{{title}}' } };
  assert.equal(renderTemplate(t, 'x', { title: 'A & B' }).html, '<p>A &amp; B</p>');
  assert.equal(renderTemplate(t, 'x', { title: 'A & B' }).subject, 'Deadline: A & B');
  assert.throws(() => renderTemplate(t, 'missing', {}));
});
test('D-07 a "skip:" render outcome is skipped without retry or failure count', async () => {
  const { d, completed } = deps({ email: [row(1, 'P1')] }, { renderEmail: async () => { throw new Error('skip: cycle is withdrawn'); } });
  const r = await dispatchOnce(d);
  assert.equal(r.failed, 0); assert.match(String(completed[0][2]), /^SKIPPED skip:/);
});

test('D-08 a row cancelled after it was claimed (account deleted, consent withdrawn) is not handed to the provider', async () => {
  const { d, sentTo, completed, logs } = deps({ email: [row(1, 'P1'), row(2, 'P1', 'b@c.co')] }, { handoff: async (id) => id !== 1 });
  const r = await dispatchOnce(d);
  assert.deepEqual(sentTo, ['b@c.co']); assert.equal(r.sent, 1);
  assert.deepEqual(completed.map((c) => c[0]), [2]);            // the cancelled row is left as the database set it
  assert.ok(logs.includes('cancelled_before_send'));
});
test('D-09 without a handoff dependency the dispatcher behaves as before', async () => {
  const { d, sentTo } = deps({ email: [row(1, 'P1')] });
  await dispatchOnce(d); assert.equal(sentTo.length, 1);
});

test('D-10 uncertain delivery does not schedule another send or stop the next row', async () => {
  const { d, completed, logs } = deps({ email: [row(1, 'P1'), row(2, 'P1', 'b@c.co')] }, {
    handoff: async () => true,
    sendEmail: async to => {
      if (to === 'a@b.co') throw new Error('connection lost after provider accepted message');
      return { ok: true };
    },
  });
  assert.deepEqual(await dispatchOnce(d), { sent: 1, failed: 1, builds: 0 });
  assert.deepEqual(completed, [[2, true, undefined]]);
  assert.ok(logs.includes('delivery_unknown'));
});

test('D-11 a lost success response never becomes a failure completion', async () => {
  const calls: [number, boolean][] = [];
  const { d, logs } = deps({ email: [row(1, 'P1'), row(2, 'P1')] }, {
    handoff: async () => true,
    complete: async (id, ok) => {
      calls.push([id, ok]);
      if (id === 1) throw new Error('database timeout');
      return 'sent';
    },
  });
  assert.deepEqual(await dispatchOnce(d), { sent: 2, failed: 0, builds: 0 });
  assert.deepEqual(calls, [[1, true], [2, true]]);
  assert.ok(logs.includes('completion_failed'));
});

test('D-12 an unavailable deploy hook does not delay transactional email', async () => {
  const { d, completed } = deps({
    build: [{ ...row(8, 'P1', null, 'site_build'), channel: 'build' }], email: [row(1, 'P1')]
  }, { triggerBuild: async () => { throw new Error('hook unavailable'); } });
  assert.deepEqual(await dispatchOnce(d), { sent: 1, failed: 1, builds: 0 });
  assert.deepEqual(completed, [[8, false, 'build request failed'], [1, true, undefined]]);
});

test('a build hook without a durable completion receipt is a failed job', async () => {
  const {d,logs} = deps({build:[{id:99, channel:'build', priority:'P1', recipient:null, template:'site_build',payload:{}}]},
    { complete: async () => { throw new Error('receipt unavailable'); } });
  assert.deepEqual(await dispatchOnce(d), {sent:0,failed:1,builds:0});
  assert.ok(logs.includes('completion_failed'));
});
