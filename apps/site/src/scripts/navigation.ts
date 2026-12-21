function setupDockMotion() {
  const dock = document.querySelector<HTMLElement>('.mobile-dock');
  const selection = dock?.querySelector<HTMLElement>('.dock-selection');
  if (!dock || !selection) return;

  const motion = matchMedia('(max-width: 899px) and (prefers-reduced-motion: no-preference)');
  const links = Array.from(dock.querySelectorAll<HTMLAnchorElement>('a'));
  const current = links.findIndex(link => link.hasAttribute('aria-current'));
  const key = 'gb.dock-transition';

  // Carry only the previous tab position across the normal document navigation.
  try {
    const stored = sessionStorage.getItem(key);
    if (stored) {
      sessionStorage.removeItem(key);
      const { from, fromPath, toPath, expires } = JSON.parse(stored);
      const referrer = new URL(document.referrer);
      const sameRoutes = referrer.origin === location.origin && referrer.pathname === fromPath && location.pathname === toPath;
      if (motion.matches && sameRoutes && Date.now() < expires && links[from] && from !== current) {
        selection.animate([
          { transform: `translateX(${(from - current) * 100}%)` },
          { transform: 'translateX(0)' },
        ], { duration: 300, easing: 'cubic-bezier(.22, 1, .36, 1)' });
      }
    }
  } catch { /* Unavailable storage or motion leaves the server-rendered selection in place. */ }

  dock.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !motion.matches) return;
    const link = (event.target as Element).closest('a');
    if (!link || link === links[current] || link.origin !== location.origin || link.target || link.hasAttribute('download')) return;

    try {
      sessionStorage.setItem(key, JSON.stringify({ from: current, fromPath: location.pathname, toPath: link.pathname, expires: Date.now() + 10_000 }));
    } catch { /* The link still navigates when storage is unavailable. */ }
  });
}

export function setupNavigation() {
  setupDockMotion();
  const root = document.documentElement;
  const menu = document.querySelector<HTMLDetailsElement>('.nav-mobile')!;
  const toggle = menu.querySelector('summary')!;
  const desktop = matchMedia('(min-width: 900px)');
  const picker = document.querySelector<HTMLElement>('.theme-picker')!;

  // Keep one native selector, its persisted choice and its tab order in sync.
  function positionPicker() {
    const target = desktop.matches ? menu.parentElement! : menu.querySelector('nav')!;
    target.append(picker);
  }
  positionPicker();
  desktop.addEventListener('change', () => {
    menu.open = false;
    positionPicker();
  });

  function closeMenu() {
    if (!menu.open) return;
    const hadFocus = menu.contains(document.activeElement);
    menu.open = false;
    if (hadFocus) toggle.focus({preventScroll: true});
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeMenu();
  });
  const closeOutside = (event: Event) => {
    if (menu.open && !event.composedPath().includes(menu)) menu.open = false;
  };
  document.addEventListener('click', closeOutside);
  document.addEventListener('focusin', closeOutside);
  window.addEventListener('pageshow', event => {
    if (event.persisted) closeMenu();
  });

  // Ignore small reversals and elastic overscroll at either end of the page.
  let anchor = 0;
  function updateDirection() {
    const y = Math.max(0, Math.min(scrollY, root.scrollHeight - innerHeight));
    if (y > 0 && Math.abs(y - anchor) < 10) return;
    const direction = y < 24 ? 'top' : y > anchor ? 'down' : 'up';
    anchor = y;
    if (root.dataset.scroll !== direction) root.dataset.scroll = direction;
  }
  window.addEventListener('scroll', updateDirection, {passive:true});
  updateDirection();

  // Offer a shortcut only when the real query is above the viewport.
  // Returning to the existing field preserves the search and filter state.
  const input = document.querySelector<HTMLInputElement>('#filters #q');
  if (!input) return;
  const jumps = document.querySelectorAll<HTMLButtonElement>('.search-jump');
  for (const button of jumps) {
    button.addEventListener('click', () => {
      input.scrollIntoView({block:'center'});
      input.focus({preventScroll:true});
    });
  }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      for (const button of jumps) button.hidden = entry.boundingClientRect.bottom > 0;
    }).observe(input);
  }
  input.form?.addEventListener('submit', () => {
    if (!desktop.matches) input.blur();
  });
}
