const pages = new Map([
  ['/', 'home'],
  ['/discover', 'discover'],
  ['/saved', 'saved'],
  ['/tracker', 'tracker'],
  ['/calendar', 'calendar'],
  ['/notifications', 'notifications'],
  ['/preferences', 'preferences'],
  ['/submit', 'submit'],
  ['/subscribe', 'subscribe'],
  ['/advertise', 'advertise'],
  ['/about/verification', 'verification'],
  ['/about/advertising-policy', 'advertising_policy'],
  ['/privacy', 'privacy'],
  ['/terms', 'terms'],
]);

export function pageForUsage(path: string, cycle?: string) {
  if (/^\/discover\/[1-9]\d*$/.test(path)) return 'discover';
  if (path.startsWith('/p/') && cycle && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(cycle)) return 'listing';
  return pages.get(path);
}

function usagePage() {
  const { usagePage: page, usageCycle: cycle, usageOrigin: origin } = document.body.dataset;
  if (origin !== location.origin && !(origin === '127.0.0.1' && location.hostname === origin)) return;
  if (page) return cycle ? { page, cycle } : { page };
}

type ViewEvent = 'view' | 'wa_drop_view' | 'wa_deadline_view' | 'wa_roundup_view';

function listingViewEvent(search: string): ViewEvent {
  const params = new URLSearchParams(search);
  const single = (name: string) => {
    const values = params.getAll(name);
    return values.length === 1 ? values[0] : undefined;
  };
  const content = single('utm_content');
  if (single('utm_source') !== 'whatsapp' || single('utm_medium') !== 'channel' ||
      content?.length !== 10 || !/^[0-9a-f]{10}$/.test(content)) return 'view';
  const campaign = single('utm_campaign');
  switch (campaign) {
    case 'drop': return 'wa_drop_view';
    case 'deadline': return 'wa_deadline_view';
    case 'roundup': return 'wa_roundup_view';
    default: return 'view';
  }
}

function sendUsage(event: ViewEvent | 'apply' | 'search' | 'empty_search', page: { page: string; cycle?: string }) {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  const dnt = [nav.doNotTrack, nav.msDoNotTrack, (window as Window & { doNotTrack?: string }).doNotTrack];
  if (document.visibilityState !== 'visible' || nav.globalPrivacyControl || dnt.some(flag => flag === '1' || flag === 'yes')) return false;
  try {
    void fetch('/api/usage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, ...page }),
      mode: 'same-origin',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      keepalive: true,
    }).catch(() => {});
  } catch { /* Analytics never interrupts browsing. */ }
  return true;
}

export function setupUsage() {
  const page = usagePage();
  if (!page) return;
  const viewEvent = page.page === 'listing' ? listingViewEvent(location.search) : 'view';
  const view = () => {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', view);
    sendUsage(viewEvent, page);
  };
  document.addEventListener('visibilitychange', view);
  view();

  if (page.page === 'listing' && page.cycle) {
    const apply = (event: MouseEvent) => {
      if (!event.isTrusted || event.defaultPrevented || event.button !== (event.type === 'click' ? 0 : 1)) return;
      const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[data-apply-outbound]');
      if (link && link.origin === location.origin && link.pathname === '/go/' + page.cycle) sendUsage('apply', page);
    };
    document.addEventListener('click', apply);
    document.addEventListener('auxclick', apply);
  }
}

export function recordDiscoverSearch(hasResults: boolean) {
  const page = usagePage();
  return page?.page === 'discover' && sendUsage(hasResults ? 'search' : 'empty_search', page);
}
