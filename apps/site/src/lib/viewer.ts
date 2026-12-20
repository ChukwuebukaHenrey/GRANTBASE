import { supabase } from './supabase';

// A tab can stay open while another tab changes the browser's active account.
// Retire its private view immediately, including on browsers without BroadcastChannel.
export function watchViewer(owner: string, end: (switched: boolean) => void) {
  let active = true;
  const key = 'sb-' + new URL(import.meta.env.PUBLIC_SUPABASE_URL).hostname.split('.')[0] + '-auth-token';

  function check(id?: string) {
    if (!active || id === owner) return;
    active = false;
    window.removeEventListener('storage', storage);
    subscription.unsubscribe();
    document.querySelectorAll('[data-auth-link]').forEach(a => { a.textContent = id ? 'Account' : 'Sign in'; });
    end(!!id);
  }
  function storage(event: StorageEvent) {
    if (event.key !== key && event.key !== null) return;
    let id;
    try { id = JSON.parse(event.newValue ?? 'null')?.user?.id; } catch { /* invalidated session */ }
    check(id);
  }
  window.addEventListener('storage', storage);
  const {data:{subscription}} = supabase.auth.onAuthStateChange((event, session) => {
    check(event === 'SIGNED_OUT' ? undefined : session?.user?.id);
  });
  return () => active;
}

export function protectView(owner: string, returnPath = () => location.pathname) {
  const main = document.getElementById('main')!;
  return watchViewer(owner, switched => {
    // A late response can still belong to the old account. Detach the whole
    // view so callbacks holding references cannot repaint private controls.
    const replacement = main.cloneNode(false) as HTMLElement;
    const notice = document.createElement('div');
    notice.className = 'service-head';
    notice.id = 'session-ended';
    const heading = document.createElement('h1');
    heading.textContent = switched ? 'This browser switched accounts.' : 'You’ve signed out.';
    heading.tabIndex = -1;
    const link = document.createElement('a');
    link.className = 'btn';
    const path = returnPath();
    link.href = switched || location.pathname === '/account'
      ? path : '/account?next=' + encodeURIComponent(path);
    link.textContent = switched ? 'Reload for this account' : 'Sign in';
    notice.append(heading, link);
    replacement.append(notice);
    main.replaceWith(replacement);
    heading.focus();
  });
}
