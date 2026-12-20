import { brevoSender } from './lib/distribution/src/dispatch.ts';
import { buildEmail, type CycleCtx } from './lib/distribution/src/emails.ts';
import { marketingCompliant } from './lib/distribution/src/index.ts';
import { randomToken } from './lib/platform/src/index.ts';
import { consumeTicket, stagingCheckLinks, STAGING_ORIGIN } from './staging.ts';

// The owner issues an isolated sandbox ticket. There is deliberately no live
// variant, request-provided recipient, outbox access or subscription change.
export async function checkDigest(req: Request, deps: {
  key?: string; sender?: string; secret?: string;
  consume(digest: string): Promise<boolean>;
  loadCycle(id: string): Promise<CycleCtx | null>;
}) {
  const cycle = new URL(req.url).searchParams.get('cycle');
  const deny = () => Response.json({ check: 'refused' }, { status: 403 });
  if (!cycle || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(cycle)) return deny();
  try {
    if (!(await consumeTicket(req.headers.get('Authorization'),
      hash => deps.consume('digest-sandbox:' + cycle + ':' + hash)))) return deny();
    const { key, sender, secret } = deps;
    if (!key?.trim() || !sender || !secret?.trim()) return Response.json({ check: 'unconfigured' }, { status: 503 });
    const ctx = await deps.loadCycle(cycle);
    if (!ctx || ctx.status !== 'published' || !ctx.deadline_at || !(Date.parse(ctx.deadline_at) > Date.now()) ||
        !stagingCheckLinks(ctx, cycle)) return Response.json({ check: 'ineligible' }, { status: 409 });
    const recipient = 'digest-sandbox@example.invalid';
    const depsMail = { origin: STAGING_ORIGIN, unsubscribeSecret: secret, loadCycle: async () => ctx };
    const common = { id: 0, channel: 'email' as const, recipient };
    const confirmation = await buildEmail({ ...common, priority: 'P0', template: 'subscribe_confirm',
      payload: { token: randomToken() } }, depsMail);
    const digest = await buildEmail({ ...common, priority: 'P3', template: 'weekly_digest',
      payload: { new: [cycle], closing: [], week: 'Staging check' } }, depsMail);
    const daily = await buildEmail({ ...common, priority: 'P3', template: 'daily_digest',
      payload: { new: [cycle], closing: [], day: new Date().toISOString().slice(0,10) } }, depsMail);
    const dailyOptIn = await buildEmail({ ...common, priority: 'P0', template: 'subscribe_confirm',
      payload: { frequency: 'daily', token: randomToken() } }, depsMail);
    if (marketingCompliant(daily.html,daily.headers).length || !daily.text.includes(ctx.go_url ?? ctx.page_url) ||
        !dailyOptIn.text.includes('/confirm?token=') || !dailyOptIn.text.toLowerCase().includes('daily'))
      throw new Error('invalid daily links');
    if (marketingCompliant(digest.html, digest.headers).length || !digest.text.includes(ctx.go_url ?? ctx.page_url) ||
        !confirmation.text.includes(STAGING_ORIGIN + '/confirm?token=')) throw new Error('invalid sandbox links');
    const send = brevoSender(key, { email: sender, name: 'Grantbase' });
    for (const msg of [confirmation, digest, dailyOptIn, daily]) {
      msg.headers['X-Sib-Sandbox'] = 'drop';
      const result = await send(recipient, msg);
      if (!result.ok) return Response.json({ check: 'sandbox', accepted: false, error: result.error }, { status: 502 });
    }
    return Response.json({ check: 'sandbox', accepted: true, messages: 4 });
  } catch {
    return Response.json({ check: 'unconfirmed' }, { status: 503 });
  }
}
