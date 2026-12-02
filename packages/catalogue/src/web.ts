// Web-safety helpers shared by the site pages. Pure functions; no I/O. Tested in test/web.test.ts.

/**
 * JSON for embedding inside an HTML `<script>` element (JSON-LD or a `type="application/json"` data block).
 * JSON.stringify leaves `<`, `>` and `&` alone, so a string containing `</script>` would close the element and
 * let stored text inject markup (SEC-08 / GB-F-015). U+2028/U+2029 are escaped too: they are valid JSON but
 * break older JavaScript parsers. The output is still valid JSON and parses back to the same value.
 */
export function safeJson(value: unknown): string {
  return (JSON.stringify(value) ?? 'null')
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/**
 * Where to send someone after sign-in (SEC-05 / GB-F-019). Only a same-origin path is accepted: it must start
 * with exactly one `/`, and after percent-decoding it may not contain a second leading slash, a backslash or any
 * control character (browsers strip TAB/LF/CR, so `/%09/evil.example` would otherwise become `//evil.example`).
 * Anything else falls back to `fallback`. The result is re-checked by resolving it against a dummy origin.
 */
export function safeNextPath(raw: string | null | undefined, fallback = '/saved'): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return fallback;
  let decoded = raw;
  try { for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(decoded); i++) decoded = decodeURIComponent(decoded); } catch { return fallback; }
  for (const s of [raw, decoded]) {
    if (!s.startsWith('/') || s.startsWith('//')) return fallback;
    if (s.includes('\\')) return fallback;
    if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(s)) return fallback;
  }
  try {
    const u = new URL(raw, 'https://same-origin.invalid');
    if (u.origin !== 'https://same-origin.invalid') return fallback;
    return u.pathname + u.search + u.hash;
  } catch { return fallback; }
}

/**
 * Public, extensionless path for a built page (GB-F-004). Astro's `build.format: 'file'` reports `/discover.html`
 * and `/index.html`; links and canonicals must use `/discover` and `/`.
 */
export function canonicalPath(pathname: string): string {
  let p = pathname.replace(/\/index(\.html)?$/, '/').replace(/\.html$/, '');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p || '/';
}
