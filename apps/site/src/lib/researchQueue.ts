import { safeTarget } from '../../../../packages/platform/src/index.ts';
import { supabase } from './supabase';

const providers = new Map([['chatgpt','ChatGPT'], ['deepseek','DeepSeek Flash'], ['gemini','Gemini Flash-Lite']]);
const foundDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric' });

function runSummary(value: unknown) {
  if (!value || typeof value !== 'object') return null;
  const { day, provider, attempts, held, recovered_at } = value as Record<string, unknown>;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      typeof held !== 'boolean' || typeof attempts !== 'number' || !Number.isInteger(attempts) || attempts < 0 || attempts > 3) return null;
  const date = new Date(day + 'T12:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return null;
  const prefix = foundDate.format(date) + ' · ';
  if (recovered_at !== undefined) {
    if (provider !== 'chatgpt' || held || typeof recovered_at !== 'string' ||
        !Number.isFinite(Date.parse(recovered_at))) return null;
    return prefix + 'ChatGPT recovered the missed run. Review the new leads below.';
  }
  if (held) {
    if (provider !== null) return null;
    return prefix + (attempts === 3 ? 'Research is on hold after 3 unsuccessful attempts.' :
      'Research is on hold. The daily window closed before the search finished.');
  }
  if (provider === null) return prefix + 'No completed research run yet.';
  if (provider === 'search') return prefix + 'Search completed with no matching results.';
  const name = typeof provider === 'string' && providers.get(provider);
  return name ? prefix + name + ' completed the research run.' : null;
}

function sourceUrl(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 2000 || /[\s#]|%[01][0-9a-f]|%7f/i.test(raw)) return null;
  const host = /^https:\/\/([a-z0-9.-]+)(?:[/?]|$)/.exec(raw)?.[1];
  if (!host || !/\.[a-z]{2,63}$/.test(host) ||
      /(?:^|\.)(?:devpost\.com|local|localhost|internal|invalid|test|example|onion|arpa|home|lan)$/.test(host)) return null;
  const target = safeTarget(raw, { allowedHosts: [host] });
  return target.ok ? target : null;
}

function readLead(row: unknown) {
  if (!row || typeof row !== 'object') throw Error('Invalid lead');
  const { id, title, url, evidence, provider, created_at } = row as Record<string, unknown>;
  const credit = typeof provider === 'string' && providers.get(provider);
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || !credit ||
      typeof title !== 'string' || !title.trim() || [...title].length > 200 || typeof evidence !== 'string' ||
      !evidence.trim() || [...evidence].length > 600 || typeof created_at !== 'string' || !Number.isFinite(Date.parse(created_at))) {
    throw Error('Invalid lead');
  }
  return { id, title, target: sourceUrl(url), evidence, credit, created_at };
}

export async function showResearchQueue(
  box: HTMLElement, intro: HTMLTemplateElement, item: HTMLTemplateElement,
  actions: { active: () => boolean; reload: () => void; draft: (title: string, url: string) => Promise<void> },
) {
  box.replaceChildren(intro.content.cloneNode(true));
  const status = box.querySelector<HTMLElement>('[role=status]')!;
  const refresh = box.querySelector<HTMLButtonElement>('button')!;
  const list = box.querySelector('ul')!;
  const active = () => actions.active() && box.isConnected && !box.hidden;
  refresh.onclick = () => { if (active()) actions.reload(); };
  const run = box.querySelector<HTMLElement>('[data-research-run]')!;
  async function loadRun() {
    let summary: string | null = null;
    try {
      const { data, error } = await supabase.rpc('staging_research_status').abortSignal(AbortSignal.timeout(15000));
      if (!error) summary = runSummary(data);
    } catch { /* Keep the review list available when its status cannot be read. */ }
    if (active()) run.textContent = summary ?? 'Today’s research run status is unavailable.';
  }
  void loadRun();
  let unreadable = 0;
  const count = () => {
    const n = list.childElementCount;
    if (unreadable) return n + ' ready for review. ' + unreadable + ' could not be displayed.';
    return n ? n + (n === 1 ? ' lead for manual review.' : ' leads for manual review.') : 'No research leads await review.';
  };
  try {
    const { data, error } = await supabase.rpc('staging_research_leads').abortSignal(AbortSignal.timeout(15000));
    if (!active()) return;
    if (error || !Array.isArray(data)) throw Error('Research unavailable');
    for (const row of data) {
      let lead: ReturnType<typeof readLead>;
      try { lead = readLead(row); } catch { unreadable++; continue; }
      const card = item.content.firstElementChild!.cloneNode(true) as HTMLElement;
      card.querySelector('h3')!.textContent = lead.title;
      card.querySelector('blockquote')!.textContent = lead.evidence;
      card.querySelector('span')!.textContent = lead.credit;
      const time = card.querySelector('time')!;
      time.dateTime = lead.created_at;
      time.textContent = foundDate.format(Date.parse(lead.created_at));
      const link = card.querySelector('a')!;
      const draft = card.querySelector<HTMLButtonElement>('[data-action=draft]')!;
      const dismiss = card.querySelector<HTMLButtonElement>('[data-action=dismiss]')!;
      const notice = card.querySelector<HTMLElement>('[role=alert]')!;
      const target = lead.target;
      if (target) {
        link.href = target.href;
        link.textContent = 'Review source on ' + target.host;
        draft.onclick = () => { if (active()) void actions.draft(lead.title, target.href); };
      } else {
        link.replaceWith('Source link unavailable.');
        draft.hidden = true;
      }
      dismiss.onclick = async () => {
        if (!active() || dismiss.disabled || !confirm('Dismiss this lead from the research queue?')) return;
        dismiss.disabled = draft.disabled = true;
        notice.textContent = '';
        try {
          const { data, error } = await supabase.rpc('dismiss_research_lead', { p_id: lead.id }).abortSignal(AbortSignal.timeout(15000));
          if (!active()) return;
          if (error || data !== true) throw Error('Dismissal unconfirmed');
          card.remove();
          status.textContent = 'Lead dismissed. ' + count();
          status.focus();
        } catch {
          if (active()) {
            notice.textContent = 'Could not confirm dismissal. Refresh to check this lead.';
            dismiss.disabled = draft.disabled = false;
          }
        }
      };
      list.append(card);
    }
    status.textContent = count();
  } catch {
    if (!active()) return;
    list.replaceChildren();
    status.textContent = 'Could not load research leads. Check your connection and try again.';
    refresh.textContent = 'Try again';
  }
  refresh.hidden = false;
}
