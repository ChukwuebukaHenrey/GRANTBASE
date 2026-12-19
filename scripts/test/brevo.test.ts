import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brevoSender } from '../../packages/distribution/src/dispatch.ts';
import { checkBrevo } from '../check-brevo.ts';

test('Brevo sandbox uses a reserved recipient and keeps the digest unsubscribe headers', async () => {
  const result = await checkBrevo('fake-key', 'test@example.org', async (url, init) => {
    assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init?.headers).get('api-key'), 'fake-key');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.headers['X-Sib-Sandbox'], 'drop');
    assert.equal(body.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
    assert.match(body.headers['List-Unsubscribe'], /^<https:\/\/grantbase-staging\.pages\.dev\/u\//);
    assert.deepEqual(body.to, [{ email: 'sandbox@example.invalid' }]);
    assert.deepEqual(body.sender, { email: 'test@example.org', name: 'Grantbase' });
    assert.ok(body.subject && body.textContent && body.htmlContent);
    assert.ok(!init?.body?.toString().includes('fake-key'));
    return Response.json({ messageId: 'fixture' }, { status: 201 });
  });
  assert.equal(result.ok, true);
});

test('Brevo sandbox requires credentials and excludes provider error bodies from results', async () => {
  await assert.rejects(checkBrevo('', 'test@example.org', async () => assert.fail()), /BREVO_API_KEY/);
  const result = await checkBrevo('fake-key', 'test@example.org', async () => new Response('private', { status: 401 }));
  assert.deepEqual(result, { ok: false, error: 'brevo 401' });
});

test('Brevo omits the empty custom headers object on transactional messages', async () => {
  const send = brevoSender('fake-key', { email: 'sender@example.org', name: 'Grantbase' }, async (_, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(Object.hasOwn(body, 'headers'), false);
    assert.equal(body.textContent, 'Test');
    return Response.json({ messageId: 'fixture' }, { status: 201 });
  });
  const result = await send('test@example.invalid', { subject: 'Test', html: '<p>Test</p>', text: 'Test', headers: {} });
  assert.equal(result.ok, true);
});
