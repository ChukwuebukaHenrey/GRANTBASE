// The staging Pages domain has no custom Worker routes. Only these paths may
// reach the existing staging Worker via the STAGING_EDGE service binding.
import { pages } from './pages.ts';

type Context = { request: Request; env: { STAGING_EDGE?: { fetch(request: Request): Promise<Response> } } };
const html = (status: number, body: string) => new Response(body, { status, headers: {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
} });

// The database can serve more than one environment. Only the staging Pages
// response changes here, leaving the canonical source and event IDs intact.
// Unfold before matching because the host or slug may cross an ICS line break.
function stageCalendar(body: string, origin: string) {
  const encoder = new TextEncoder();
  function refold(line: string) {
    let out = '', size = 0;
    for (const ch of line) {
      const n = encoder.encode(ch).length;
      if (size + n > 75) { out += '\r\n '; size = 1; }
      size += n;
      out += ch;
    }
    return out;
  }
  return body.replace(/\r\n[ \t]/g, '').split('\r\n').map(line => {
    if (line.startsWith('URL:') || line.startsWith('DESCRIPTION:')) {
      line = line.replace(/https:\/\/grantbase\.ng(\/p\/[a-z0-9-]+\/?$)/, origin + '$1');
    }
    return refold(line);
  }).join('\r\n');
}

export async function onRequest({ request, env }: Context) {
  const { origin, pathname, searchParams } = new URL(request.url);
  const form = /^\/api\/(report|enquiry|submit|subscribe)$/.test(pathname);
  const webhook = pathname === '/webhooks/email';
  const confirm = pathname === '/confirm';
  const unsubscribe = /^\/u\/[A-Za-z0-9_-]{22}$/.test(pathname);
  const calendar = /^\/cal\/[A-Za-z0-9_-]{22}\.ics$/.test(pathname);
  if (origin !== 'https://grantbase-staging.pages.dev' || !(form || webhook || confirm || unsubscribe || calendar)) {
    return html(404, pages.notFound());
  }
  if (unsubscribe && request.method === 'GET') return html(200, pages.unsubscribeConfirm(pathname));
  if (request.method !== (form || webhook || unsubscribe ? 'POST' : 'GET')) return new Response(null, {status:405});
  // Do not forward secrets in query strings. The Worker checks the actual secret.
  if (webhook && (searchParams.size || !(request.headers.get('X-Webhook-Key') ||
      /^Bearer [^ ]+$/.test(request.headers.get('Authorization') ?? '')))) {
    return Response.json({error: {code:'bad_key'}}, {status:401});
  }
  if (confirm && !/^[A-Za-z0-9_-]{22}$/.test(searchParams.get('token') ?? '')) {
    return html(400, pages.message('That link is not valid.', 'Request a new confirmation email from the subscribe form.'));
  }
  const unavailable = () => webhook ? Response.json({error:{code:'unavailable'}}, {status:503}) : form
    ? Response.json({ error: { code: 'unavailable', message: 'Submissions are temporarily unavailable.' } }, { status: 503 })
    : html(503, pages.message('Temporarily unavailable', 'The staging service is unavailable. Please try again later.'));
  if (!env.STAGING_EDGE) return unavailable();
  try {
    const response = await env.STAGING_EDGE.fetch(request);
    if (response.status >= 500 || (response.status >= 300 && response.status < 400)) return unavailable();
    if (webhook && response.ok && (response.status !== 200 || !response.headers.get('Content-Type')?.includes('application/json'))) return unavailable();
    if (form || webhook) return response;
    if (calendar) {
      if (response.status !== 200 || !/^text\/calendar(?:;|$)/i.test(response.headers.get('Content-Type') ?? '')) return unavailable();
      const body = await response.text();
      if (!body.startsWith('BEGIN:VCALENDAR\r\n') || !body.trimEnd().endsWith('END:VCALENDAR')) return unavailable();
      return new Response(stageCalendar(body, origin), { headers: {
        'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff',
      } });
    }
    if (confirm && response.status === 410) return html(410, pages.message('This link has already been used or has expired.', 'If you are not receiving emails, subscribe again.'));
    if (response.status !== 200) return unavailable();
    return confirm
      ? html(200, pages.message('You are subscribed.', 'The weekly digest arrives on Thursdays. Grantbase never charges you.'))
      : html(200, pages.message('You have been unsubscribed.', 'You will not receive the digest any more.'));
  } catch {
    return unavailable();
  }
}
