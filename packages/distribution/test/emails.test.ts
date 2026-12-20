import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEmail, type CycleCtx } from '../src/emails.ts';
import { marketingCompliant } from '../src/index.ts';
import { TEMPLATES } from '../src/templates.ts';
import { unsubscribeToken } from '../../platform/src/index.ts';
import type { OutboxRow } from '../src/dispatch.ts';

const cyc: Record<string, CycleCtx> = {
  a: { programme_name: 'Example <Undergrad> Scholarship', label: '2027 intake', deadline_at: '2027-02-12T22:59:00Z', page_url: 'https://grantbase.ng/p/example', go_url: 'https://grantbase.ng/go/a', status: 'published' },
  b: { programme_name: 'Rolling Fellowship', label: 'Rolling', deadline_at: null, rolling: true, page_url: 'https://grantbase.ng/p/rolling', status: 'published' },
  w: { programme_name: 'Gone Grant', label: '2026', page_url: 'https://grantbase.ng/p/gone', status: 'withdrawn' },
};
// "now" is fixed two days before cycle a's deadline (Wed 10 Feb 2027, 10:00 WAT): reminder copy is computed at send time
const deps = { origin: 'https://grantbase.ng', unsubscribeSecret: 'us', loadCycle: async (id: string) => cyc[id] ?? null, now: new Date('2027-02-10T09:00:00Z') };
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

// ------------------------------------------------------------------ R2 (0008): truthful reminder and correction copy
test('E-09 a reminder planned as "7 days" but sent 5 hours before the deadline says "Closes today" (LOG-11)', async () => {
  const m = await buildEmail(row('deadline_reminder', 'P1', { cycle_id: 'a', days: 7 }), { ...deps, now: new Date('2027-02-12T17:59:00Z') });
  assert.equal(m.subject, 'Closes today: Example <Undergrad> Scholarship (2027 intake)');
  assert.doesNotMatch(m.text, /7 days/);
});
test('E-10 the phrase uses Lagos calendar days: 23:30 UTC on 11 Feb is already 12 Feb in Lagos', async () => {
  const m = await buildEmail(row('deadline_reminder', 'P1', { cycle_id: 'a', days: 2 }), { ...deps, now: new Date('2027-02-11T22:30:00Z') });
  assert.match(m.subject, /^Closes tomorrow:/);
  const m2 = await buildEmail(row('deadline_reminder', 'P1', { cycle_id: 'a', days: 2 }), { ...deps, now: new Date('2027-02-11T23:30:00Z') });
  assert.match(m2.subject, /^Closes today:/);
});
test('E-11 a reminder planned for a deadline that was corrected since, or that has passed, is skipped (LOG-12)', async () => {
  await assert.rejects(buildEmail(row('deadline_reminder', 'P1', { cycle_id: 'a', days: 7, deadline_at: '2027-01-12T22:59:00+00:00' }), deps), /skip: deadline changed/);
  const same = await buildEmail(row('deadline_reminder', 'P1', { cycle_id: 'a', days: 2, deadline_at: '2027-02-12T22:59:00+00:00' }), deps);
  assert.match(same.subject, /^Closes in 2 days/);
  await assert.rejects(buildEmail(row('deadline_reminder', 'P1', { cycle_id: 'a', days: 1 }), { ...deps, now: new Date('2027-02-13T00:00:00Z') }), /skip: deadline has passed/);
  await assert.rejects(buildEmail(row('deadline_reminder', 'P1', { cycle_id: 'b', days: 1 }), deps), /skip: listing has no deadline/);
});
test('E-12 a correction for a cycle withdrawn before sending is skipped and never says "Rolling" (LOG-20)', async () => {
  await assert.rejects(buildEmail(row('cycle_corrected', 'P1', { cycle_id: 'w' }), deps), /skip: cycle is withdrawn/);
  const dated = { ...cyc.a, deadline_at: null, rolling: false };   // a context without a date that is not rolling
  const m = await buildEmail(row('cycle_corrected', 'P1', { cycle_id: 'x' }), { ...deps, loadCycle: async () => dated });
  assert.doesNotMatch(m.text, /Rolling/); assert.match(m.text, /Deadline now: See the official page/);
  const rollingFinal = await buildEmail(row('cycle_corrected', 'P1', { cycle_id: 'x' }), { ...deps, loadCycle: async () => ({ ...cyc.a, rolling: true }) });
  assert.match(rollingFinal.text, /final date; applications reviewed as they arrive/);
});

test('E-13 a delayed digest drops expired listings even before the database expiry job runs', async () => {
  const records: Record<string, CycleCtx> = {
    timed: { ...cyc.a, deadline_at: deps.now.toISOString() },
    dated: { ...cyc.a, deadline_at: null, deadline_on: '2027-02-09' },
    stale: { ...cyc.a, deadline_at: null, open_when_checked: true, last_checked_at: '2027-02-03T09:00:00Z' },
    recent: { ...cyc.a, deadline_at: null, open_when_checked: true, last_checked_at: '2027-02-09T09:00:00Z' },
    today: { ...cyc.a, deadline_at: null, deadline_on: '2027-02-10' },
  };
  const env = { ...deps, loadCycle: async (id: string) => records[id] };
  const stale = ['timed', 'dated', 'stale'];
  await assert.rejects(buildEmail(row('weekly_digest', 'P3', { new: stale }), env), /skip: digest has no live items/);
  const m = await buildEmail(row('weekly_digest', 'P3', { new: [...stale, 'recent', 'today'] }), env);
  assert.equal(m.subject, '2 new opportunities, 0 closing this week');
  assert.match(m.text, /Deadline not listed/);
  assert.match(m.text, /2027-02-10 \(time not stated\)/);
});

test('E-14 a delayed removal notice cannot announce a listing that has since been restored', async () => {
  await assert.rejects(buildEmail(row('cycle_withdrawn', 'P1', { cycle_id: 'a' }), deps), /skip: listing is public again/);
});

test('E-15 staging uses matching one-click and body links and keeps confirmation tokens in the staging URL', async () => {
  const origin = 'https://grantbase-staging.pages.dev';
  const staging = { ...deps, origin: `${origin}/`, loadCycle: async () => ({
    ...cyc.a, page_url: `${origin}/p/example`, go_url: `${origin}/go/a`,
  }) };
  const digest = await buildEmail(row('weekly_digest', 'P3', { new: ['a'] }), staging);
  const unsubscribe = `${origin}/u/${await unsubscribeToken('reader@example.com', staging.unsubscribeSecret)}`;
  assert.equal(digest.headers['List-Unsubscribe'], `<${unsubscribe}>`);
  assert.equal(digest.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.ok(digest.html.includes(`href="${unsubscribe}"`));
  assert.ok(digest.text.includes(unsubscribe));
  assert.ok(digest.html.includes(`${origin}/go/a`));
  assert.doesNotMatch(digest.html + digest.text, /grantbase\.ng|reader@example\.com/);

  const token = 'AAAAAAAAAAAAAAAAAAAAAA';
  const confirmation = await buildEmail(row('subscribe_confirm', 'P0', { token }), staging);
  const confirm = `${origin}/confirm?token=${token}`;
  assert.ok(confirmation.html.includes(`href="${confirm}"`));
  assert.ok(confirmation.text.includes(confirm));
  assert.ok(!(confirmation.html + confirmation.text).replaceAll(confirm, '').includes(token));
  assert.deepEqual(confirmation.headers, {});
});

test('E-16 token-bearing mail rejects unrelated hosts, paths and insecure origins', async () => {
  const digest = row('weekly_digest', 'P3', { new: ['a'] });
  const confirmation = row('subscribe_confirm', 'P0', { token: 'AAAAAAAAAAAAAAAAAAAAAA' });
  for (const origin of ['https://grantbase.ng.evil.example', 'https://grantbase.ng/redirect',
    'https://grantbase.ng@elsewhere.example', 'http://grantbase-staging.pages.dev']) {
    await assert.rejects(buildEmail(digest, { ...deps, origin }), /Unrecognized email site origin/);
    await assert.rejects(buildEmail(confirmation, { ...deps, origin }), /Unrecognized email site origin/);
  }
  await assert.rejects(buildEmail(digest, { ...deps, unsubscribeSecret: '' }), /missing unsubscribe configuration/);
});

test('E-17 digest omits unsafe sponsor and listing links and falls back to a safe listing page', async () => {
  const payload = { new: ['fallback', 'broken', 42], closing: 'broken payload',
    sponsor: { name: 'Unsafe sponsor', line: 'Suspicious ad', url: 'javascript:doSomething()' } };
  const msg = await buildEmail(row('weekly_digest', 'P3', payload), {
    ...deps, loadCycle: async id => id === 'fallback'
      ? { ...cyc.a, go_url: 'javascript:doSomething()' }
      : { ...cyc.a, programme_name: 'Broken listing', go_url: 'http://example.invalid', page_url: 'data:text/html,example' },
  });
  assert.equal(msg.subject, '1 new opportunities, 0 closing this week');
  assert.match(msg.html, /href="https:\/\/grantbase\.ng\/p\/example"/);
  assert.doesNotMatch(msg.html + msg.text, /javascript:|data:|Unsafe sponsor|Broken listing/);
});

test('E-18 campaign report links remain on the email site origin', async () => {
  const report = row('sponsor_report', 'P2', { report_url: 'https://grantbase.ng/partners/r/example' });
  assert.match((await buildEmail(report, deps)).html, /href="https:\/\/grantbase\.ng\/partners\/r\/example"/);
  await assert.rejects(buildEmail({ ...report, payload: { report_url: 'https://elsewhere.example/partners/r/example' } }, deps),
    /Unavailable campaign report link/);
});
