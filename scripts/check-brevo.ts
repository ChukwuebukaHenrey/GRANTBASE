// Validate a synthetic Grantbase message with Brevo, outside the real outbox.
// https://developers.brevo.com/docs/using-sandbox-mode
import { brevoSender } from '../packages/distribution/src/dispatch.ts';
import { buildEmail } from '../packages/distribution/src/emails.ts';

export async function checkBrevo(key: string, sender: string, fetcher: typeof fetch = fetch) {
  if (!key.trim() || !sender.trim()) throw new Error('Set BREVO_API_KEY and MAIL_FROM before testing.');
  const recipient = 'sandbox@example.invalid';
  const msg = await buildEmail({
    id: 0, channel: 'email', priority: 'P3', recipient, template: 'weekly_digest',
    payload: { new: ['sample'], closing: [], week: 'Sandbox' },
  }, {
    origin: 'https://grantbase-staging.pages.dev',
    unsubscribeSecret: 'fixture-only',
    loadCycle: async () => ({
      programme_name: 'Sample opportunity', status: 'published', rolling: true, label: 'Test only', page_url: 'https://example.invalid/test',
    }),
  });
  // Brevo expects this field inside the JSON payload. Never use a real recipient.
  msg.headers['X-Sib-Sandbox'] = 'drop';
  return brevoSender(key, { name: 'Grantbase', email: sender }, fetcher)(recipient, msg);
}

if (import.meta.main) {
  const result = await checkBrevo(process.env.BREVO_API_KEY ?? '', process.env.MAIL_FROM ?? '');
  if (!result.ok) throw new Error(result.error);
  console.log('Brevo accepted the sandbox request. No delivery requested.');
}
