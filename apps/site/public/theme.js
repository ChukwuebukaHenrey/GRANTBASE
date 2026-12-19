// Small blocking, same-origin script. Resolve the theme before paint, including on static pages.
// An unavailable or corrupt storage entry must never keep someone from browsing.
(() => {
  const root = document.documentElement;
  const key = 'gb.theme';
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  let choice = 'system';

  function apply(value) {
    choice = value === 'light' || value === 'dark' ? value : 'system';
    root.dataset.appearance = choice;
    root.dataset.theme = choice === 'system' ? (dark.matches ? 'dark' : 'light') : choice;
    const control = document.getElementById('theme-choice');
    if (control) control.value = choice;
  }
  function read() {
    try { apply(localStorage.getItem(key)); } catch { apply(choice); }
  }
  read();
  dark.addEventListener('change', () => apply(choice));
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) read();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) read(); });
  document.addEventListener('DOMContentLoaded', () => {
    const control = document.getElementById('theme-choice');
    if (!control) return;
    control.value = choice;
    control.addEventListener('change', () => {
      apply(control.value);
      try {
        if (choice === 'system') localStorage.removeItem(key);
        else localStorage.setItem(key, choice);
      } catch { /* The selection still works for this page. */ }
    });
  });
})();
