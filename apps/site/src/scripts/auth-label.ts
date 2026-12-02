// Header "Sign in" → "Account" without loading supabase-js on every page (A1 I17): supabase-js keeps the session in
// localStorage under sb-<project-ref>-auth-token. Only the label changes; /account checks the real session.
export function markSignedIn(): void {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      if (/^sb-.+-auth-token$/.test(localStorage.key(i) ?? '')) {
        document.querySelectorAll('[data-auth-link]').forEach((a) => { a.textContent = 'Account'; });
        return;
      }
    }
  } catch { /* storage blocked: keep "Sign in" */ }
}
