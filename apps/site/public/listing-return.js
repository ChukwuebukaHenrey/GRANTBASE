// Resolve the breadcrumb as soon as it is parsed, independent of the account
// and form modules. Keep the static Discover destination for unknown sources.
(() => {
  if (!document.referrer) return;
  const source = new URL(document.referrer);
  if (source.origin !== location.origin) return;
  const back = document.querySelector('.crumbs a');
  if (!back) return;
  if (source.pathname === '/discover') {
    back.href = '/discover' + source.search;
    return;
  }
  const name = new Map([
    ['/saved', 'Saved'], ['/calendar', 'Calendar'], ['/tracker', 'Applications'], ['/preferences', 'Preferences'],
  ]).get(source.pathname);
  if (name) {
    back.href = source.pathname;
    back.textContent = name;
  }
})();
