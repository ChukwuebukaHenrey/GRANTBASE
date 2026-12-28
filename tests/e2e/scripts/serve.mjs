// Tiny static server for the isolated fixture build (mimics Cloudflare Pages: extensionless URLs map to .html,
// unknown paths return 404.html with status 404, headers come from the site's own public/_headers).
// Usage: node tests/e2e/scripts/serve.mjs [port] [dist dir relative to the repo root]
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(fileURLToPath(import.meta.url), '../../../..');
const dist = path.resolve(root, process.argv[3] ?? 'tests/e2e/.site-dist');
const port = Number(process.argv[2] ?? process.env.E2E_PORT ?? 4321);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.pf_index': 'application/octet-stream', '.pf_meta': 'application/octet-stream', '.pf_fragment': 'application/octet-stream', '.pf_filter': 'application/octet-stream', '.pagefind': 'application/octet-stream', '.wasm': 'application/wasm', '.txt': 'text/plain' };

TYPES['.xml'] = 'application/xml; charset=utf-8';
// Parse the global "/*" block of public/_headers so CSP violations show up in the tests.
const headers = {};
try {
  const raw = readFileSync(path.join(dist, '_headers'), 'utf8');
  let inGlobal = false;
  for (const line of raw.split('\n')) {
    if (/^\S/.test(line)) { inGlobal = line.trim() === '/*'; continue; }
    if (inGlobal && line.includes(':')) { const i = line.indexOf(':'); headers[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  }
} catch { /* no _headers */ }

// Honour apps/site/public/_redirects (the file Cloudflare Pages reads): "/from /to 301". The query string is carried
// over, as Pages does. Only plain (non-wildcard) rules are supported, which is all the file uses.
const redirects = new Map();
try {
  const raw = readFileSync(path.join(root, 'apps/site/public/_redirects'), 'utf8');
  for (const line of raw.split('\n')) {
    const t = line.trim(); if (!t || t.startsWith('#')) continue;
    const [from, to, code] = t.split(/\s+/);
    if (from && to && !from.includes('*')) redirects.set(from, { to, code: Number(code ?? 301) });
  }
} catch { /* no _redirects */ }

function resolve(urlPath) {
  const p = decodeURIComponent(urlPath).replace(/\/+$/, '') || '/index';
  for (const c of [p, p + '.html', p + '/index.html']) {
    const f = path.join(dist, c);
    if (f.startsWith(dist) && existsSync(f) && statSync(f).isFile()) return f;
  }
  return null;
}

createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === "/api/usage" && req.method === "POST") { res.writeHead(204); res.end(); return; }
  // Worker routes are not part of the static build: answer with a stub so link targets can be asserted.
  if (url.pathname.startsWith('/go/')) { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>go stub</title><p>/go stub (Worker not part of the static build)</p>'); return; }
  const rule = redirects.get(url.pathname) ?? redirects.get(url.pathname.replace(/\/+$/, ''));
  if (rule) { res.writeHead(rule.code, { location: rule.to + url.search, 'content-length': 0 }); res.end(); return; }
  let file = resolve(url.pathname), status = 200;
  if (!file) { file = path.join(dist, '404.html'); status = 404; }
  const ext = path.extname(file);
  let body = readFileSync(file);
  const h = { ...headers, 'content-type': TYPES[ext] ?? 'application/octet-stream' };
  // gzip text assets like Cloudflare does, so "transferred" size is realistic
  if (/(html|javascript|css|json|svg)/.test(h['content-type']) && /gzip/.test(req.headers['accept-encoding'] ?? '')) { body = zlib.gzipSync(body); h['content-encoding'] = 'gzip'; }
  h['content-length'] = body.length;
  res.writeHead(status, h); res.end(body);
}).listen(port, '127.0.0.1', () => console.log(`serving ${dist} on http://127.0.0.1:${port}`));
