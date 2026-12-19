import { listingBoundary, reviewExpiry, type PublicDoc } from '../../../../packages/catalogue/src/index.ts';

// One timer per view. Dormant tabs may throttle timers, so check on resume too.
// Use the absolute time rather than counting ticks. Long waits exceed the browser's
// 32-bit timeout limit and are re-armed without re-rendering the page.
export function deadlineTimer(root: Element, refresh: () => void) {
  let due = Infinity;
  let timer: number | undefined;
  function schedule(at: number) {
    window.clearTimeout(timer);
    due = at;
    if (Number.isFinite(at)) timer = window.setTimeout(check, Math.min(2_000_000_000, Math.max(0, at - Date.now())));
  }
  function check() {
    if (!root.isConnected) return;
    if (Date.now() < due) return schedule(due);
    schedule(Infinity);
    refresh();
  }
  function resume() {
    if (!document.hidden && Date.now() >= due) check();
  }
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('focus', resume);
  return schedule;
}

export function nextMidnightWAT(now: number) {
  const day = 86_400_000;
  return now + day - (now + 3_600_000) % day;
}

export function watchListings(root: Element, docs: PublicDoc[], refresh: () => void, week = false) {
  const boundaries = docs.map(d => Date.parse(listingBoundary(d) ?? reviewExpiry(d) ?? ''));
  const schedule = deadlineTimer(root, () => { refresh(); arm(); });
  function arm() {
    const now = Date.now();
    let due = Infinity;
    for (const expiry of boundaries) {
      if (expiry > now) due = Math.min(due, expiry);
      const start = expiry - 7 * 86_400_000;
      if (week && start > now) due = Math.min(due, start);
    }
    schedule(due);
  }
  arm();
}
