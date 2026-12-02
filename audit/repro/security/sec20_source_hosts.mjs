// NOTE (G1d, cycle 2): the SQL side of this script re-implements the PRE-0007 regex in JavaScript and never queries the
// database, so its SEC-02/SEC-20 "VULNERABLE" lines describe 0002/0006, not the live functions. After 0007 use
// sec40_host_live.mjs, which runs the same hostile inputs (and more) against app.canonical_host, valid_https_url,
// host_allowed, the GB042 trigger and the GB037 guard in the database. The SEC-05 lines in sec02 are still valid.
// SEC-20 (browser side): where evidence URLs that pass GB037 actually lead, per the WHATWG URL parser (same as browsers).
// Run: node audit/repro/security/sec20_source_hosts.mjs   (no network, no dependencies)
const registered = ['www.opportunitydesk.example', 'scholarsagg.example'];                 // aggregator source hosts
const sqlUrlHost = (u) => { const m = /^https:\/\/([^/:?#]+)/.exec(u); return m ? m[1].toLowerCase() : null; };   // app.url_host
const suffixes = (h) => { const p = h.split('.'); return p.slice(0, -1).map((_, i) => p.slice(i).join('.')); };   // app.host_suffixes
for (const u of ['https://opportunitydesk.example/x', 'https://scholarsagg.example./x', 'https://example.org:x@scholarsagg.example/x',
                 'https://scholarsagg.example\\.example.org/x', 'https://scholarsagg.example/x']) {
  const caught = registered.some((r) => suffixes(sqlUrlHost(u)).includes(r));
  const host = new URL(u).hostname.replace(/\.$/, '');
  const sameSite = registered.some((r) => host === r || host.endsWith('.' + r) || r === 'www.' + host);
  console.log(`${!caught && sameSite ? 'VULNERABLE ' : 'secure     '} SEC-20 : ${JSON.stringify(u)} GB037=${caught} browserHost=${new URL(u).hostname}`);
}
