// Remember one public listing in the current tab. No profile data, saved
// records or arbitrary return URLs need to travel in links or referrers.
type Visit = { listing: string; view: string; scroll: number; time: number };
const key = () => 'gb.return.' + location.pathname;

export function rememberListing(link: HTMLAnchorElement, view: () => string = () => '') {
  link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const visit: Visit = { listing: link.pathname, view: view(), scroll: window.scrollY, time: Date.now() };
    try {
      sessionStorage.setItem(key(), JSON.stringify(visit));
      // Workspace reloads bfcache restores to refresh private data. This marker
      // survives that reload even when the original referrer is not the listing.
      history.replaceState({ ...history.state, gbVisit: visit.time }, '');
    } catch { /* ordinary links still work */ }
  });
}

export function returningVisit(): Visit | undefined {
  try {
    const visit = JSON.parse(sessionStorage.getItem(key()) ?? 'null') as Visit | null;
    sessionStorage.removeItem(key());
    if (!visit || typeof visit.view !== 'string' || !Number.isFinite(visit.scroll) ||
      !Number.isFinite(visit.time) || Date.now() - visit.time > 30 * 60 * 1000) return;
    const source = document.referrer && new URL(document.referrer);
    if (history.state?.gbVisit === visit.time ||
      (source && source.origin === location.origin && source.pathname === visit.listing)) return visit;
  } catch { /* a fresh workspace is safe */ }
}

export function restoreListing(root: HTMLElement, visit?: Visit) {
  if (!visit) return;
  const link = Array.from(root.querySelectorAll('a')).find(a => a.pathname === visit.listing);
  if (!link) return;
  requestAnimationFrame(() => {
    window.scrollTo({ top: visit.scroll, behavior: 'instant' });
    link.focus({ preventScroll: true });
    link.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  });
}
