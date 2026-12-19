// Progressive enhancement for deadline badges (GB-F-024 / LOG-04 / QA-20). The WAT date is rendered at build time;
// this refreshes the relative label ("Closes in 3 days", "Closed") from data attributes so a page built days ago is not
// stale, and marks cards whose deadline has passed so lists can hide them. Without JavaScript the build-time label stays
// (the daily rebuild keeps it close).
import { countdownLabel, countdownTone } from '../../../../packages/catalogue/src/index.ts';

import { deadlineTimer, nextMidnightWAT } from './deadline-updates';

const schedule = deadlineTimer(document.documentElement, () => refreshCountdowns());
export function refreshCountdowns(): void {
  const now = new Date().toISOString();
  const ms = Date.parse(now);
  let due = Infinity;
  for (const el of document.querySelectorAll<HTMLElement>('[data-countdown]')) {
    const deadline = el.dataset.countdown || null;
    const expiry = Date.parse(el.dataset.reviewExpires || deadline || '');
    if (expiry > ms) due = Math.min(due, expiry, nextMidnightWAT(ms));
    el.textContent = countdownLabel(deadline, now, el.dataset.rolling === 'true');
    el.dataset.tone = countdownTone(deadline, now);
    const card = el.closest<HTMLElement>('[data-cycle]');
    if (el.dataset.reviewExpires) {
      const expired = Date.parse(el.dataset.reviewExpires) <= Date.parse(now);
      el.textContent = expired ? 'Registration needs rechecking' : 'Deadline not listed';
      if (expired && card) card.dataset.closed = '';
    }
    if (card && deadline && Date.parse(deadline) <= Date.parse(now)) card.dataset.closed = '';
    if (card?.matches('.detail-head[data-closed]')) {
      card.querySelectorAll<HTMLElement>('.actions, .leave').forEach((item) => item.hidden = true);
      const status = card.querySelector('.availability');
      if (status) status.textContent = el.dataset.reviewExpires ? 'Check expired' : 'Closed';
    }
  }
  schedule(due);
}
