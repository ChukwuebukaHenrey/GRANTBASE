// Staging only. Production uses the Worker with its click ledger and risk interstitials.
import { safeTarget } from '../../packages/platform/src/index.ts';

interface Context {
  request: Request;
  params: { cycle: string };
  env: { PUBLIC_SUPABASE_URL: string; PUBLIC_SUPABASE_ANON_KEY: string };
}

export async function onRequest({ request, params, env }: Context) {
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
  const fail = (status: number, reason = 'unavailable') => new Response('Official link unavailable. Please return to the listing.', { status, headers: { ...headers, 'X-Grantbase-Link': reason } });
  if (new URL(request.url).hostname !== 'grantbase-staging.pages.dev' ||
      !/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(params.cycle)) return fail(404);
  if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405);
  const project = 'https://gucafmihsysrqftdeico.supabase.co';
  if (env.PUBLIC_SUPABASE_URL?.replace(/\/$/, '') !== project || !env.PUBLIC_SUPABASE_ANON_KEY) return fail(503, 'configuration');
  try {
    const result = await fetch(project + '/rest/v1/rpc/staging_destination', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000),
      headers: { apikey: env.PUBLIC_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_cycle: params.cycle }),
    });
    if (!result.ok) return fail(503, 'upstream-' + result.status);
    const data = await result.json() as { url: string; domain: string } | null;
    if (!data?.domain) return fail(410);
    const target = safeTarget(data.url, { orgDomain: data.domain });
    if (!target.ok) return fail(410);
    return new Response(null, { status: 302, headers: { ...headers, Location: target.href } });
  } catch {
    return fail(503, 'connection');
  }
}
