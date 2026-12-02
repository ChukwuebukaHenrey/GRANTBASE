// NOTE (G1d, cycle 2): the SQL side of this script re-implements the PRE-0007 regex in JavaScript and never queries the
// database, so its SEC-02/SEC-20 "VULNERABLE" lines describe 0002/0006, not the live functions. After 0007 use
// sec40_host_live.mjs, which runs the same hostile inputs (and more) against app.canonical_host, valid_https_url,
// host_allowed, the GB042 trigger and the GB037 guard in the database. The SEC-05 lines in sec02 are still valid.
// SEC-02 (browser side) + SEC-05: how a WHATWG-compliant URL parser (Node's URL, same algorithm as browsers)
// resolves the strings that the SQL allowlist and the /auth/callback `next` check accept.
// Run: node audit/repro/security/sec02_host_parse.mjs   (no network, no dependencies)
const sqlUrlHost = (u) => { const m = /^https:\/\/([^/:?#]+)/.exec(u); return m ? m[1].toLowerCase() : null; };   // 0002_security.sql:14-15
const sqlHostAllowed = (u, org) => { const h = sqlUrlHost(u); return h !== null && (h === org || h.endsWith('.' + org)); };
const verdict = (vuln, id, what) => console.log(`${vuln ? 'VULNERABLE ' : 'secure     '} ${id} : ${what}`);

// ---- SEC-02: /go allowlist parser differential
for (const u of ['https://evil.example\\.example.org/pay-fee', 'https://example.org:x@evil.example/pay-fee',
                 'https://EVIL.example%2E.example.org/', 'https://example.org@evil.example/', 'https://evil.example\t.example.org/',
                 'https://evil.example.example.org./', 'https://xn--exmple-cua.org/']) {
  let browserHost; try { browserHost = new URL(u).hostname; } catch { browserHost = '(invalid URL)'; }
  const allowed = sqlHostAllowed(u, 'example.org');
  const reallyOk = browserHost === 'example.org' || browserHost.endsWith('.example.org');
  verdict(allowed && !reallyOk, 'SEC-02', `${JSON.stringify(u)} sqlAllowed=${allowed} browserHost=${browserHost}`);
}

// ---- SEC-05: /auth/callback `next` filter (apps/site/src/pages/auth/callback.astro:14-15)
const filter = (raw) => (raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\') ? raw : '/saved');
for (const q of ['next=/%09/evil.example/login', 'next=/%0A/evil.example/', 'next=/%0D/evil.example/', 'next=//evil.example', 'next=/\\evil.example', 'next=/saved']) {
  const raw = new URLSearchParams(q).get('next') ?? '/saved';
  const next = filter(raw);
  const dest = new URL(next, 'https://grantbase.ng/auth/callback');   // what location.replace(next) navigates to
  verdict(dest.origin !== 'https://grantbase.ng', 'SEC-05', `?${q} passes filter as ${JSON.stringify(next)} -> location.replace goes to ${dest.href}`);
}
