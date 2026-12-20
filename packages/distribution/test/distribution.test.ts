import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, reserveFor, render, marketingCompliant, type QueuedMessage } from '../src/index.ts';

const st = () => ({ sentKeys: new Set<string>(), suppressed: new Set<string>(), unsubscribedMarketing: new Set<string>() });
let t = 0;
const msg = (id: string, priority: QueuedMessage['priority'], member = 'm' + id, key = 'k' + id): QueuedMessage => ({ id, priority, member, dedupeKey: key, createdAt: t++ });

test('N-01 matches the SQL outbox_claim scenario (T11a/T11b): 3 urgent + 257 digests', () => {
  const q = [...Array.from({ length: 500 }, (_, i) => msg('d' + i, 'P3')), msg('r1', 'P1'), msg('r2', 'P1'), msg('a1', 'P0')];
  const out = allocate(q, { remainingToday: 300, reservedForP0P1: reserveFor(300) }, st());
  assert.equal(out.send.filter((m) => m.priority !== 'P3').length, 3);
  assert.equal(out.send.filter((m) => m.priority === 'P3').length, 252);   // 300 - 3 - 45
});
test('N-03 duplicates dropped; N-04 suppression and unsubscribe honoured', () => {
  const s = st(); s.sentKeys.add('x'); s.suppressed.add('bounced'); s.unsubscribedMarketing.add('unsub');
  const out = allocate([msg('1', 'P1', 'a', 'x'), msg('2', 'P0', 'bounced'), msg('3', 'P1', 'bounced'), msg('4', 'P3', 'unsub')],
    { remainingToday: 10, reservedForP0P1: 0 }, s);
  assert.deepEqual(out.send.map((m) => m.id), ['2']);
});
test('reserve sizing', () => { assert.equal(reserveFor(300), 45); assert.equal(reserveFor(100), 40); assert.equal(reserveFor(20), 20); });
test('render escapes HTML and refuses missing variables', () => {
  assert.equal(render('<b>{{title}}</b>', { title: '<script>' }), '<b>&lt;script&gt;</b>');
  assert.equal(render('{{{block}}}', { block: '<p>ok</p>' }), '<p>ok</p>');
  assert.throws(() => render('{{unsubscribe_url}}', {}), /missing: unsubscribe_url/);
});
test('marketing compliance gate', () => {
  const href = 'https://grantbase.ng/u/AAAAAAAAAAAAAAAAAAAAAA';
  const headers = { 'List-Unsubscribe': `<${href}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
  const html = `<a href="${href}">Unsubscribe</a> Grantbase will never charge you.`;
  assert.deepEqual(marketingCompliant(html, headers), []);
  assert.match(marketingCompliant(html.replace(' href=', ' data-href='), headers)[0], /matching unsubscribe link/);
  assert.match(marketingCompliant(html.replace('/u/A', '/u/B'), headers)[0], /matching unsubscribe link/);
  assert.ok(marketingCompliant(html.replaceAll('grantbase.ng', 'elsewhere.example'), {
    ...headers, 'List-Unsubscribe': `<${href.replace('grantbase.ng', 'elsewhere.example')}>`,
  }).includes('invalid List-Unsubscribe header'));
  assert.equal(marketingCompliant('hello', {}).length, 4);
});
