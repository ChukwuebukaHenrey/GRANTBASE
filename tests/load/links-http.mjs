import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { onRequest } from '../../functions/go/[cycle].ts';

const [database, durationArg] = process.argv.slice(2);
const duration = Number(durationArg);
const { PATH, PGHOST, PGPORT = '5432', PGUSER, PGPASSFILE } = process.env;
assert.match(database ?? '', /^gb_links_[0-9]+_[0-9]+$/);
assert.ok(duration === 5 || duration === 300, 'Expected smoke (5 seconds) or full run (300 seconds)');
assert.ok(PGHOST?.startsWith('/') && existsSync(`${PGHOST}/.s.PGSQL.${PGPORT}`), 'Local Unix socket required');
assert.ok(PGPASSFILE?.startsWith('/') && !existsSync(PGPASSFILE), 'Unused local pgpass path required');

const published = '00000000-0000-0000-0000-0000000000c1';
const draft = '00000000-0000-0000-0000-0000000000c2';
const destination = 'https://example.org/scholarship';
const staging = 'https://grantbase-staging.pages.dev';
// The Pages handler checks the configured project string. Intercept every upstream fetch in this test process.
const project = 'https://gucafmihsysrqftdeico.supabase.co';
const env = { PUBLIC_SUPABASE_URL: project, PUBLIC_SUPABASE_ANON_KEY: 'local-load-fixture' };
const pool = Array.from({ length: 12 }, () => {
  const client = spawn('psql', ['-X', '-w', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', database], {
    env: { PATH, PGHOST, PGPORT, PGUSER, PGPASSFILE, LC_ALL: 'C' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: client.stdout });
  const rows = lines[Symbol.asyncIterator]();
  client.on('error', () => lines.close());
  client.stdin.on('error', () => lines.close());
  client.stdin.write("set role anon; set statement_timeout='4s';\n");
  return { client, rows };
});
let nextConnection = 0;
const loopbackFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  assert.equal(input, `${project}/rest/v1/rpc/staging_destination`);
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.apikey, env.PUBLIC_SUPABASE_ANON_KEY);
  const { p_cycle: cycle } = JSON.parse(init.body);
  assert.ok(cycle === published || cycle === draft);
  const { client, rows } = pool[nextConnection++ % pool.length];
  // Each query returns exactly one line. Concurrent consumers receive results in submission order.
  client.stdin.write(`select coalesce(public.staging_destination('${cycle}'), 'null'::jsonb);\n`);
  const row = await rows.next();
  if (row.done) throw new Error('Local PostgreSQL client stopped');
  return Response.json(JSON.parse(row.value));
};

const server = createServer(async (incoming, outgoing) => {
  try {
    const cycle = incoming.url?.match(/^\/go\/([a-f0-9-]+)$/)?.[1];
    assert.ok(cycle === published || cycle === draft);
    const request = new Request(`${staging}${incoming.url}`, { method: incoming.method });
    const response = await onRequest({ request, params: { cycle }, env });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    outgoing.writeHead(500).end();
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;

async function check(cycle, method) {
  const response = await loopbackFetch(`${origin}/go/${cycle}`, {
    method, redirect: 'manual', signal: AbortSignal.timeout(6_000),
  });
  const body = await response.text();
  assert.equal(response.status, cycle === published ? 302 : 410);
  assert.equal(response.headers.get('location'), cycle === published ? destination : null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  if (cycle === draft && method === 'GET') assert.match(body, /Official link unavailable/);
  else assert.equal(body, '');
}

const rate = 50;
const count = duration * rate;
const active = new Set();
const times = [];
const errors = [];
const statuses = { published: 0, draft: 0 };

try {
  for (const cycle of [published, draft]) {
    for (const method of ['GET', 'HEAD']) await check(cycle, method);
  }
  const start = performance.now();
  for (let i = 0; i < count; i++) {
    const due = start + (i * 1_000) / rate;
    const remaining = due - performance.now();
    if (remaining > 0) await delay(remaining);
    if (active.size >= 128) {
      errors.push('Load driver reached 128 in-flight requests');
      continue;
    }
    const cycle = i % 10 === 0 ? draft : published;
    const method = i % 11 === 0 ? 'HEAD' : 'GET';
    const request = check(cycle, method).then(() => {
      times.push(performance.now() - due);
      statuses[cycle === published ? 'published' : 'draft']++;
    }).catch(error => errors.push(error.message)).finally(() => active.delete(request));
    active.add(request);
  }
  await Promise.all(active);
  times.sort((a, b) => a - b);
  const percentile = fraction => times[Math.ceil(times.length * fraction) - 1]?.toFixed(2) ?? 'n/a';
  console.log(`${count} scheduled at ${rate} requests/s for ${duration} s; ${statuses.published} redirects, ${statuses.draft} unavailable drafts, ${errors.length} errors`);
  console.log(`Loopback response p95 ${percentile(0.95)} ms, p99 ${percentile(0.99)} ms (includes scheduling delay)`);
  assert.equal(errors.length, 0, [...new Set(errors)].slice(0, 5).join('\n'));
  assert.equal(times.length, count);
} finally {
  server.close();
  server.closeAllConnections();
  for (const { client } of pool) client.stdin.end();
}
