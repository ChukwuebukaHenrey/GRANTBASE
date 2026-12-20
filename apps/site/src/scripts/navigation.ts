export function setupNavigation() {
  const root = document.documentElement;
  const menu = document.querySelector<HTMLDetailsElement>('.nav-mobile')!;
  const toggle = menu.querySelector('summary')!;
  const desktop = matchMedia('(min-width: 900px)');
  const picker = document.querySelector<HTMLElement>('.theme-picker')!;

  // Keep one native selector, its persisted choice and its tab order in sync.
  function positionPicker() {
    menu.open = false;
    const target = desktop.matches ? menu.parentElement! : menu.querySelector('nav')!;
    target.append(picker);
  }
  positionPicker();
  desktop.addEventListener('change', positionPicker);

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
