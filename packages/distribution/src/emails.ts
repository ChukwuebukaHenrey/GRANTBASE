// Turns an outbox row into a ready-to-send email. Pure except for the injected loaders, so it is tested in Node
// and reused unchanged by the Deno dispatcher. Spec: docs/07-notifications.md.
import { emailSiteOrigin, EMAIL_TOKEN, escapeHtml, render } from './index.ts';
import { DAILY_PREVIEW, TEMPLATES, digestItem, digestSection, feeHtml, link, metricsHtml, sponsorHtml } from './templates.ts';
import { formatDeadline, daysLeft, freeToApply } from '../../catalogue/src/index.ts';
import { isOpen, shortDate } from '../../catalogue/src/display.ts';
import { safeTarget, unsubscribeToken } from '../../platform/src/index.ts';
import type { OutboxRow, Rendered } from './dispatch.ts';

export interface CycleCtx { programme_name: string; label: string; deadline_at?: string | null; deadline_on?: string | null; deadline_tz?: string;
  open_when_checked?: boolean; last_checked_at?: string | null; rolling?: boolean | null; page_url: string; go_url?: string; status?: string; organisation_name?: string | null; org_name?: string | null;
  fee_required?: boolean | null; fee_note?: string | null }
export interface EmailDeps { paidPlacementsEnabled?: boolean; origin: string; unsubscribeSecret: string; loadCycle(id: string): Promise<CycleCtx | null>; now?: Date; reminderCheck?: boolean }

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

function feeText(c: CycleCtx): string {
  if (c.fee_required) return 'Application fee required' + (c.fee_note ? ' · ' + c.fee_note : '');
  if (c.fee_note) return 'Fee information · ' + c.fee_note;
  return freeToApply(c) === true ? 'Free to apply' : '';
}

function item(c: CycleCtx) {
  const page = httpsHref(c.page_url);
  const official = httpsHref(c.go_url);
  if (!page && !official) return;
  const label = [c.org_name ?? c.organisation_name, c.label].filter(Boolean).join(' · ');
  const deadline = (c.deadline_at || c.deadline_on ? 'Deadline · ' : '') + deadlineText(c);
  const fee = feeText(c);
  return {
    title: c.programme_name,
    html: digestItem({ title: c.programme_name, label, deadline, fee, required: !!c.fee_required, page, official }),
    text: [c.programme_name, label, deadline, fee, page && 'View details: ' + page, official && 'Official page: ' + official].filter(Boolean).join('\n'),
  };
}

function edition(payload: OutboxRow['payload'], daily: boolean): string {
  if (daily) {
    const day = String(payload.day ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) ||
        new Date(day).toISOString().slice(0, 10) !== day) throw new Error('invalid daily digest date');
    return shortDate(day);
  }
  return String(payload.week || 'Weekly edition').replace(/^(\d{4})-W(\d\d)$/, 'Week $2 · $1');
}

export async function buildEmail(row: OutboxRow, d: EmailDeps): Promise<Rendered> {
  return renderEmail(row, d, false);
}

export function buildDailyDigestPreview(payload: OutboxRow['payload'], deps: Pick<EmailDeps, 'origin' | 'loadCycle' | 'now'>) {
  return renderEmail({ id: 0, channel: 'email', template: 'daily_digest', priority: 'P3', recipient: null, payload },
    { ...deps, unsubscribeSecret: '' }, true);
}

async function renderEmail(row: OutboxRow, d: EmailDeps, preview: boolean): Promise<Rendered> {
  const tpl = preview ? DAILY_PREVIEW : TEMPLATES[row.template];
  if (!tpl) throw new Error(`unknown template ${row.template}`);
  if (tpl.priority !== row.priority) throw new Error('incorrect email priority');
  const origin = emailSiteOrigin(d.origin);
  const vars: Record<string, string> = { site_origin: origin, manage_url: `${origin}/account#reminders` };
  vars.service_reason = d.reminderCheck && ['deadline_reminder','cycle_corrected','cycle_withdrawn'].includes(row.template)
    ? 'You requested a one-time staging check. Your reminder preferences have not changed.'
    : row.template === 'deadline_reminder'
      ? 'You saved this opportunity on Grantbase and turned on deadline reminders.'
      : 'You received this notice because you saved this opportunity on Grantbase.';
  const headers: Record<string, string> = {};
  const marketing = row.priority === 'P3' || row.priority === 'P4';
  if (marketing && !preview) {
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
      vars.frequency = row.payload.frequency === 'daily' ? 'daily' : 'weekly';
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
      const official = httpsHref(c.go_url);
      const fee = feeText(c);
      Object.assign(vars, {
        title: c.programme_name, label: c.label, deadline: deadlineText(c), days_phrase: daysPhrase,
        fee_html: feeHtml(fee, !!c.fee_required), fee_text: fee ? '\n' + fee : '',
        page_url: page, go_url: official ?? page, action: official ? 'Open the official page' : 'View the listing',
        listing_html: official ? link(escapeHtml(page), 'View listing') + '&nbsp; &nbsp; ' : '',
        listing_text: official ? 'Grantbase listing: ' + page + '\n' : '',
      });
      break;
    }
    case 'daily_digest': case 'weekly_digest': {
      const daily = row.template === 'daily_digest';
      // Recheck the approved snapshot against the live catalogue's WAT cutoffs.
      // A delayed expiry job must never make a closed listing look available.
      const now = (d.now ?? new Date()).toISOString();
      const load = async (ids: unknown) => {
        const batch = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string').slice(0, 10) : [];
        const cycles = await Promise.all(batch.map(id => d.loadCycle(id)));
        return cycles.flatMap(c => {
          if (!c || c.status !== 'published' || !isOpen({ ...c, status: c.status, deadline_at: c.deadline_at ?? null }, now)) return [];
          const entry = item(c);
          return entry ? [entry] : [];
        });
      };
      const [fresh, closing] = await Promise.all([load(row.payload.new), load(row.payload.closing)]);
      const first = closing[0] ?? fresh[0];
      if (!first) throw new Error('skip: digest has no live items');
      const closingTitle = 'Closing soon';
      const freshTitle = daily ? 'Just added' : 'New this week';
      const sectionText = (title: string, items: typeof fresh) =>
        items.length ? '\n' + title.toUpperCase() + '\n\n' + items.map(i => i.text).join('\n\n') + '\n' : '';
      Object.assign(vars, {
        edition: edition(row.payload, daily), first_item: (closing.length ? closingTitle : freshTitle) + ' · ' + first.title,
        summary: daily ? `Daily digest: ${fresh.length} new, ${closing.length} closing soon`
          : `${fresh.length} new ${fresh.length === 1 ? 'opportunity' : 'opportunities'}, ${closing.length} closing this week`,
        new_html: digestSection(freshTitle, fresh.map(i => i.html), false),
        closing_html: digestSection(closingTitle, closing.map(i => i.html), true),
        new_text: sectionText(freshTitle, fresh), closing_text: sectionText(closingTitle, closing),
        sponsor_html: '', sponsor_text: '',
      });
      const sp = row.payload.sponsor as { name?: unknown; url?: unknown; line?: unknown } | undefined;
      const sponsorUrl = httpsHref(sp?.url);
      if (d.paidPlacementsEnabled && sponsorUrl && typeof sp?.name === 'string' && typeof sp.line === 'string') {
        // Digest slot placements are labelled and kept in a separate block (ADR-15).
        vars.sponsor_html = sponsorHtml(sp.name, sp.line, sponsorUrl);
        vars.sponsor_text = `\nSPONSORED: ${sp.name}: ${sp.line} ${sponsorUrl}\n`;
      }
      break;
    }
    case 'sponsor_report': {
      const m = row.payload as Record<string, unknown>;
      const rows = (m.rows as Array<[string, string]>) ?? [];
      const report = httpsHref(m.report_url);
      if (!report || new URL(report).origin !== origin) throw new Error('Unavailable campaign report link');
      Object.assign(vars, { campaign_name: String(m.campaign_name ?? ''), period: String(m.period ?? ''), report_url: report,
        metrics_html: metricsHtml(rows),
        metrics_text: rows.map(([k, v]) => `${k}: ${v}`).join('\n') });
      break;
    }
  }
  // Keep the full title in the body. Avoid a long or multiline inbox subject.
  const subject = render(tpl.subject, vars, false).replace(/\s+/g, ' ').trim();
  const chars = Array.from(subject);
  const short = chars.length <= 64 ? subject : chars.slice(0, 63).join('').trimEnd() + '…';
  return { subject: short, html: render(tpl.html, vars, true), text: render(tpl.text, vars, false), headers };
}
