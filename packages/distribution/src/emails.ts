// Turns an outbox row into a ready-to-send email. Pure except for the injected loaders, so it is tested in Node
// and reused unchanged by the Deno dispatcher. Spec: docs/07-notifications.md.
import { emailSiteOrigin, EMAIL_TOKEN, escapeHtml, render } from './index.ts';
import { TEMPLATES, EMAIL_TOKENS } from './templates.ts';
import { formatDeadline, daysLeft } from '../../catalogue/src/index.ts';
import { isOpen } from '../../catalogue/src/display.ts';
import { safeTarget, unsubscribeToken } from '../../platform/src/index.ts';
import type { OutboxRow, Rendered } from './dispatch.ts';

export interface CycleCtx { programme_name: string; label: string; deadline_at?: string | null; deadline_on?: string | null; deadline_tz?: string;
  open_when_checked?: boolean; last_checked_at?: string | null; rolling?: boolean | null; page_url: string; go_url?: string; status?: string; organisation_name?: string }
export interface EmailDeps { origin: string; unsubscribeSecret: string; loadCycle(id: string): Promise<CycleCtx | null>; now?: Date; reminderCheck?: boolean }

/** Reminder headline from the REAL time left at send time (Lagos calendar days), never from the planned offset:
 *  a reminder planned late, or delayed in the queue, still tells the truth (LOG-11). */
export function reminderPhrase(deadlineIso: string, now: Date): string {
  const d = daysLeft(deadlineIso, now.toISOString());
  return d <= 0 ? 'Closes today' : d === 1 ? 'Closes tomorrow' : `Closes in ${d} days`;
}
/** Deadline line. A missing date is only "Rolling" when the approved snapshot says the cycle is rolling (LOG-20). */
export function deadlineText(c: CycleCtx): string {
  if (c.deadline_at) return c.rolling ? `${formatDeadline(c.deadline_at)} (final date; applications reviewed as they arrive)` : formatDeadline(c.deadline_at);
  if (c.deadline_on) return c.deadline_on + ' (time not stated)';
  if (c.open_when_checked) return 'Deadline not listed. Check with the organiser before applying.';
  return c.rolling ? 'Rolling (no fixed deadline)' : 'See the official page';
}

function httpsHref(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  try {
    const target = safeTarget(value, { allowedHosts: [new URL(value).hostname] });
    if (target.ok) return target.href;
  } catch { /* A malformed URL is unavailable. */ }
}

type DigestItem = { cycle: CycleCtx; href: string };

function itemHtml({ cycle: c, href }: DigestItem): string {
  return `<p style="margin:0 0 12px"><a href="${escapeHtml(href)}" style="color:${EMAIL_TOKENS.brand};font-weight:600">${escapeHtml(c.programme_name)}</a><br>` +
    `<span style="font-size:14px;color:${EMAIL_TOKENS.muted}">${escapeHtml(c.label)} · ${escapeHtml(deadlineText(c))}</span></p>`;
}
const itemText = ({ cycle: c, href }: DigestItem) => `- ${c.programme_name} (${c.label}) · ${deadlineText(c)}\n  ${href}`;

export async function buildEmail(row: OutboxRow, d: EmailDeps): Promise<Rendered> {
  const tpl = TEMPLATES[row.template];
  if (!tpl) throw new Error(`unknown template ${row.template}`);
  const origin = emailSiteOrigin(d.origin);
  const vars: Record<string, string> = { site_origin: origin, manage_url: `${origin}/account#reminders` };
  vars.service_reason = d.reminderCheck && row.template === 'deadline_reminder'
    ? 'You requested a one-time staging check. Your reminder preferences have not changed.'
    : 'You are getting this because you saved this opportunity on Grantbase and turned on reminders.';
  const headers: Record<string, string> = {};
  const marketing = row.priority === 'P3' || row.priority === 'P4';
  if (marketing) {
    if (!row.recipient) throw new Error('marketing email without recipient');
    if (!d.unsubscribeSecret?.trim()) throw new Error('missing unsubscribe configuration');
    const u = `${origin}/u/${await unsubscribeToken(row.recipient, d.unsubscribeSecret)}`;
    vars.unsubscribe_url = u;
    headers['List-Unsubscribe'] = `<${u}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }

  switch (row.template) {
    case 'subscribe_confirm': {
      const t = String(row.payload.token ?? '');
      if (!EMAIL_TOKEN.test(t)) throw new Error('confirmation token missing or already purged');
      vars.confirm_url = `${origin}/confirm?token=${t}`;
      break;
    }
    case 'deadline_reminder': case 'cycle_corrected': case 'cycle_withdrawn': {
      const c = await d.loadCycle(String(row.payload.cycle_id));
      if (!c) throw new Error('cycle not found');
      let daysPhrase = '';
      if (row.template === 'deadline_reminder') {
        if (c.status && c.status !== 'published') throw new Error(`skip: cycle is ${c.status}`);
        if (!c.deadline_at) throw new Error('skip: listing has no deadline');
        const planned = row.payload.deadline_at;   // the approved deadline the reminder was planned for (0008)
        if (typeof planned === 'string' && Date.parse(planned) !== Date.parse(c.deadline_at)) throw new Error('skip: deadline changed since planning');
        const now = d.now ?? new Date();
        if (Date.parse(c.deadline_at) <= now.getTime()) throw new Error('skip: deadline has passed');
        daysPhrase = (d.reminderCheck ? '[Grantbase staging test] ' : '') + reminderPhrase(c.deadline_at, now);
      }
      // a correction for a listing that is no longer public would describe a page nobody can open (LOG-20)
      if (row.template === 'cycle_corrected' && c.status && c.status !== 'published' && c.status !== 'closed') throw new Error(`skip: cycle is ${c.status}`);
      if (row.template === 'cycle_withdrawn' && (c.status === 'published' || c.status === 'closed')) {
        throw new Error('skip: listing is public again');
      }
      const page = httpsHref(c.page_url);
      if (!page) throw new Error('skip: listing has no safe page link');
      Object.assign(vars, { title: c.programme_name, label: c.label, deadline: deadlineText(c), page_url: page, go_url: httpsHref(c.go_url) ?? page,
        days_phrase: daysPhrase });
      break;
    }
    case 'weekly_digest': {
      // Status can lag the clock between runs of the expiry job. Use the
      // same WAT date and seven-day review cutoffs as the live catalogue.
      const now = (d.now ?? new Date()).toISOString();
      const load = async (ids: unknown): Promise<DigestItem[]> => {
        const batch = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string').slice(0, 10) : [];
        const cycles = await Promise.all(batch.map(id => d.loadCycle(id)));
        return cycles.flatMap(c => {
          if (!c || c.status !== 'published' || !isOpen({ ...c, status: c.status, deadline_at: c.deadline_at ?? null }, now)) return [];
          const href = httpsHref(c.go_url) ?? httpsHref(c.page_url);
          return href ? [{ cycle: c, href }] : [];
        });
      };
      const fresh = await load(row.payload.new), closing = await load(row.payload.closing);
      if (fresh.length + closing.length === 0) throw new Error('skip: digest has no live items');
      const none = `<p style="margin:0 0 12px;color:${EMAIL_TOKENS.muted}">Nothing this week.</p>`;
      Object.assign(vars, {
        week_label: String(row.payload.week ?? ''), new_count: String(fresh.length), closing_count: String(closing.length),
        new_html: fresh.map(itemHtml).join('') || none, closing_html: closing.map(itemHtml).join('') || none,
        new_text: fresh.map(itemText).join('\n') || 'Nothing this week.', closing_text: closing.map(itemText).join('\n') || 'Nothing this week.',
        sponsor_html: '', sponsor_text: '',
      });
      const sp = row.payload.sponsor as { name?: unknown; url?: unknown; line?: unknown } | undefined;
      const sponsorUrl = httpsHref(sp?.url);
      if (sponsorUrl && typeof sp?.name === 'string' && typeof sp.line === 'string') {
        // Digest slot placements are labelled and kept in a separate block (ADR-15).
        vars.sponsor_html = `<div style="border:1px solid #e5e5e5;border-radius:6px;padding:12px;margin-top:16px"><p style="margin:0;font-size:12px;text-transform:uppercase;color:${EMAIL_TOKENS.muted}">Sponsored</p>` +
          `<p style="margin:4px 0 0"><a href="${escapeHtml(sponsorUrl)}" style="color:${EMAIL_TOKENS.brand}">${escapeHtml(sp.name)}</a>: ${escapeHtml(sp.line)}</p></div>`;
        vars.sponsor_text = `\nSPONSORED: ${sp.name}: ${sp.line} ${sponsorUrl}\n`;
      }
      break;
    }
    case 'sponsor_report': {
      const m = row.payload as Record<string, unknown>;
      const rows = (m.rows as Array<[string, string]>) ?? [];
      const report = httpsHref(m.report_url ?? origin);
      if (!report || new URL(report).origin !== origin) throw new Error('Unavailable campaign report link');
      Object.assign(vars, { campaign_name: String(m.campaign_name ?? ''), period: String(m.period ?? ''), report_url: report,
        metrics_html: '<table role="presentation" style="border-collapse:collapse;margin:12px 0">' +
          rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0">${escapeHtml(k)}</td><td style="padding:4px 0;font-weight:600">${escapeHtml(v)}</td></tr>`).join('') + '</table>',
        metrics_text: rows.map(([k, v]) => `${k}: ${v}`).join('\n') });
      break;
    }
  }
  return { subject: render(tpl.subject, vars, false), html: render(tpl.html, vars, true), text: render(tpl.text, vars, false), headers };
}
