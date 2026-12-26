// Staging only. Production uses the Worker with its click ledger and risk interstitials.
import { safeTarget } from '../../packages/platform/src/index.ts';

interface Context {
  request: Request;
  params: { cycle: string };
  env: { PUBLIC_SUPABASE_URL: string; PUBLIC_SUPABASE_ANON_KEY: string };
}

export async function onRequest({ request, params, env }: Context) {
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
  const fail = (status: number, reason = 'unavailable') => {
    const temporary = status === 503;
    let back = '/discover';
    try {
      const previous = new URL(request.headers.get('Referer') || '');
      const route = /^\/p\/[a-z0-9-]{1,190}(?:\/([a-f0-9-]{36}))?\/?$/.exec(previous.pathname);
      if (previous.origin === 'https://grantbase-staging.pages.dev' && route && (!route[1] || route[1] === params.cycle)) {
        back = previous.pathname;
      }
    } catch { /* A missing referrer leaves the safe Discover link. */ }
    const body = `<!doctype html><html lang="en"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Official link unavailable · Grantbase</title>
      <style>body{font:1.1rem/1.5 system-ui;margin:12vh auto;padding:0 1rem;max-width:31rem;color:#142c25;background:#faf9f3}
        h1{line-height:1.1}a{display:inline-block;padding:.75rem 1rem;border-radius:2rem;color:inherit}
        .retry{background:#c9f36b;color:#142c25;font-weight:bold}@media(prefers-color-scheme:dark){body{background:#142c25;color:#faf9f3}}</style></head>
      <body><main>Grantbase<h1>Official link unavailable</h1>
      <p>${temporary ? 'We couldn’t check the organiser’s application link. Try again in a moment.' : 'This link is no longer available. Check the latest opportunities on Grantbase.'}</p>
      ${temporary ? '<a class="retry" href="/go/' + params.cycle + '?s=web">Try again</a>' : ''}
      <a href="${back}">${back === '/discover' ? 'Browse opportunities' : 'Back to the listing'}</a></main></body></html>`;
    return new Response(request.method === 'HEAD' ? null : body, {
      status, headers: { ...headers, 'X-Grantbase-Link': reason, 'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
        'X-Robots-Tag': 'noindex' },
    });
  };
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
