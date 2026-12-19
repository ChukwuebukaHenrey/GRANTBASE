// Dispatcher core: claims outbox rows in Postgres (atomic, SKIP LOCKED), renders, sends, completes.
// No duplicates once the provider has the message: handoff() (outbox_handoff) marks a row as handed over right before
// the provider call; a handed row whose completion is lost is dead-lettered as "delivery unknown" by
// outbox_recover_stuck(), never re-sent. A claimed row that was never handed over is safely re-queued (docs/07 rule 6).
// Runs inside a Supabase Edge Function on a 5-minute pg_cron schedule (supabase/functions/dispatcher).
// All dependencies are injected so the loop is testable without network access.
import { render, marketingCompliant } from './index.ts';

export interface OutboxRow { id: number; channel: 'email' | 'telegram' | 'build'; priority: string; recipient: string | null;
  template: string; payload: Record<string, unknown> }
export interface Rendered { subject: string; html: string; text: string; headers: Record<string, string> }
export interface SendResult { ok: boolean; error?: string }
export interface DispatchDeps {
  dailyCap: number; reserve: number; batch: number;
  sentToday(): Promise<number>;
  claim(channel: string, remaining: number, reserve: number, limit: number): Promise<OutboxRow[]>;
  complete(id: number, ok: boolean, error?: string): Promise<string>;
  skip(id: number, reason: string): Promise<void>;
  /** outbox_handoff: called right before the provider call; false = the row was cancelled meanwhile (account deleted,
   *  consent withdrawn, unsubscribed), so it must not be sent. Without it, cancellations after the claim are not seen
   *  and a crash after sending re-sends (at-least-once); supabase/functions/dispatcher wires it. */
  handoff?(id: number): Promise<boolean>;
  renderEmail(row: OutboxRow): Promise<Rendered>;
  sendEmail(to: string, msg: Rendered): Promise<SendResult>;
  triggerBuild(reason: string): Promise<SendResult>;
  log(event: string, detail: Record<string, unknown>): void;
}

export async function dispatchOnce(d: DispatchDeps): Promise<{ sent: number; failed: number; builds: number }> {
  let sent = 0, failed = 0, builds = 0;
  // 1) site builds first: they are cheap and unblock publication verification
  for (const row of await d.claim('build', 1000, 0, 5)) {
    const r = await d.triggerBuild(String(row.payload.reason ?? 'unspecified'));
    await d.complete(row.id, r.ok, r.error); if (r.ok) builds++; else failed++;
  }
  // 2) email within the provider's daily quota, keeping the P0/P1 reserve
  const remaining = Math.max(0, d.dailyCap - (await d.sentToday()));
  if (remaining === 0) { d.log('quota_exhausted', { dailyCap: d.dailyCap }); return { sent, failed, builds }; }
  for (const row of await d.claim('email', remaining, d.reserve, d.batch)) {
    try {
      if (!row.recipient) throw new Error('no recipient');
      const msg = await d.renderEmail(row);
      if (row.priority === 'P3' || row.priority === 'P4') {
        const problems = marketingCompliant(msg.html, msg.headers);
        if (problems.length) throw new Error('compliance: ' + problems.join('; '));   // never send a non-compliant marketing email
      }
      if (d.handoff && !(await d.handoff(row.id))) { d.log('cancelled_before_send', { id: row.id }); continue; }
      const r = await d.sendEmail(row.recipient, msg);
      const state = await d.complete(row.id, r.ok, r.error);
      if (r.ok) sent++; else { failed++; d.log('send_failed', { id: row.id, error: r.error, state }); }
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.startsWith('skip:')) { await d.skip(row.id, msg); d.log('skipped', { id: row.id, reason: msg }); continue; }
      failed++; const state = await d.complete(row.id, false, (e as Error).message);
      d.log('render_or_send_error', { id: row.id, error: (e as Error).message, state });
    }
  }
  return { sent, failed, builds };
}

// ---------------------------------------------------------------- template rendering
export interface CycleContext { programme_name: string; label: string; deadline_at?: string; page_url: string; go_url?: string; status?: string }
export interface Templates { [name: string]: { subject: string; html: string; text: string } }

export function renderTemplate(t: Templates, name: string, vars: Record<string, string>): { subject: string; html: string; text: string } {
  const tpl = t[name];
  if (!tpl) throw new Error(`unknown template ${name}`);
  return { subject: render(tpl.subject, vars, false), html: render(tpl.html, vars, true), text: render(tpl.text, vars, false) };
}

// ---------------------------------------------------------------- provider adapter: Brevo transactional API
// Brevo rejects an empty headers object. Keep populated headers for digests and sandbox checks.
export function brevoSender(apiKey: string, from: { email: string; name: string }, fetcher: typeof fetch = fetch) {
  return async (to: string, msg: Rendered): Promise<SendResult> => {
    const res = await fetcher('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender: from, to: [{ email: to }], subject: msg.subject, htmlContent: msg.html, textContent: msg.text,
        headers: Object.keys(msg.headers).length ? msg.headers : undefined }),
    });
    return res.ok ? { ok: true } : { ok: false, error: `brevo ${res.status}` };
  };
}
