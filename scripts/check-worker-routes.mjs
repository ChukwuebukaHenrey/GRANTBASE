// Probe the actual router with inert dependencies. A missing path or method
// must produce its normal 404, even for operations with a documented 404.
import { readFileSync } from 'node:fs';
import { handle } from '../apps/worker/src/index.ts';

const spec = JSON.parse(readFileSync(0, 'utf8'));
const env = {
  SITE_ORIGIN: 'https://example.invalid',
  IP_HASH_SECRET: 'test', TURNSTILE_SECRET: 'test', UNSUBSCRIBE_SECRET: 'test',
  CONSENT_TEXT_VERSION: 'test', PAYSTACK_SECRET: 'test',
  RATE_LIMITER: { limit: async () => ({ success: true }) },
};
const deps = {
  log() {},
  db: { async rpc(fn) {
    if (fn === 'go_resolve') return { found: true, status: 'closed' };
    if (fn === 'calendar_feed') return [];
    if (fn === 'unsubscribe') return 'unsubscribed';
    throw new Error('unexpected RPC ' + fn);
  } },
  fetcher: async () => { throw new Error('unexpected network request'); },
};
for (const [template, item] of Object.entries(spec)) {
  const path = template.replace('{cycleId}', '00000000-0000-0000-0000-0000000000c1').replace('{token}', 'A'.repeat(22));
  for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    const response = await handle(new Request(new URL(path, env.SITE_ORIGIN), { method }), env, deps);
    const operation = item[method.toLowerCase()];
    if (operation ? response.status === 404 || !operation.responses[response.status] : response.status !== 404) {
      console.error(`${method} ${template}: expected ${operation ? 'documented handler' : 'no handler'}, got ${response.status}`);
      process.exitCode = 1;
    }
  }
}
