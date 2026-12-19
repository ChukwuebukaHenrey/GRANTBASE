// Staging-only daily discovery with on-demand fallback. No service credential, database writes or publication.
import { fetchHackClub, reviewHackClub } from '../../apps/worker/src/hack-club.ts';

const origin = 'https://grantbase-staging.pages.dev';
const project = 'https://gucafmihsysrqftdeico.supabase.co';
const cacheKey = origin + '/api/hackathons?cache=upcoming-v1';
const noStore = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };

interface Context {
  request: Request;
  env: { PUBLIC_SUPABASE_URL: string; PUBLIC_SUPABASE_ANON_KEY: string };
}

const fail = (status: number, error: string) => Response.json({ error }, { status, headers: noStore });

async function checkStaff({ request, env }: Context): Promise<Response | null> {
  const authorization = request.headers.get('Authorization') ?? '';
  if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/i.test(authorization)) return fail(401, 'Sign in required.');
  if (env.PUBLIC_SUPABASE_URL?.replace(/\/$/, '') !== project || !env.PUBLIC_SUPABASE_ANON_KEY) {
    return fail(503, 'Staff check unavailable.');
  }
  // Resolve the actual subject through Auth before applying the self-or-admin RLS policy.
  const get = (path: string) => fetch(project + path, {
    headers: { apikey: env.PUBLIC_SUPABASE_ANON_KEY, Authorization: authorization, 'Cache-Control': 'no-store' },
    redirect: 'manual', signal: AbortSignal.timeout(5000),
  });
  const user = await get('/auth/v1/user');
  if ([400, 401, 403].includes(user.status)) return fail(401, 'Sign in required.');
  if (!user.ok) return fail(503, 'Staff check unavailable.');
  const { id } = await user.json() as { id?: unknown };
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return fail(401, 'Sign in required.');
  const staff = await get('/rest/v1/staff?select=user_id,role&user_id=eq.' + id + '&limit=1');
  if (!staff.ok) return fail(staff.status === 403 ? 403 : 503, 'Staff check unavailable.');
  const rows = await staff.json();
  if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.user_id !== id || !['admin', 'editor'].includes(rows[0].role)) {
    return fail(403, 'Staff access required.');
  }
  return null;
}

export async function onRequest(ctx: Context) {
  const url = new URL(ctx.request.url);
  if (url.origin !== origin || url.pathname !== '/api/hackathons') return fail(404, 'Not found.');
  if (ctx.request.method !== 'GET') return fail(405, 'GET required.');
  try {
    const refused = await checkStaff(ctx);
    if (refused) return refused;
  } catch { return fail(503, 'Staff check unavailable.'); }

  // Only share the public fields of the provider feed. Auth responses and private requests never enter this cache.
  // This read also checks staff rights in the database. Never put an authenticated response into shared cache.
  try {
    const snapshot = await fetch(project + '/rest/v1/rpc/latest_hack_club', {
      method:'POST', body:'{}', redirect:'manual', signal:AbortSignal.timeout(3000),
      headers: { apikey:ctx.env.PUBLIC_SUPABASE_ANON_KEY, Authorization:ctx.request.headers.get('Authorization')!,
        'Content-Type':'application/json', 'Cache-Control':'no-store' },
    });
    if (snapshot.ok) {
      const data = await snapshot.json() as {checked_at: string; leads: unknown[]}|null;
      const age = data && Date.now() - Date.parse(data.checked_at);
      if (data && age !== null && age >= -60000 && age < 26*3600000 && Array.isArray(data.leads)) {
        return Response.json({ ...reviewHackClub([]), checked_at: data.checked_at, leads: data.leads },
          { headers:noStore });
      }
    }
  } catch { /* Use the existing on-demand API when scheduled checks are unavailable. */ }
  const cache = (globalThis.caches as (CacheStorage & { default?: Cache }) | undefined)?.default;
  const cached = await cache?.match(cacheKey).catch(() => undefined);
  if (cached?.ok) return new Response(cached.body, { headers: { ...noStore, 'Content-Type': 'application/json' } });
  try {
    const batch = await fetchHackClub();
    if (cache) {
      await cache.put(cacheKey, Response.json(batch, { headers: { 'Cache-Control': 'public, max-age=21600' } }))
        .catch(() => undefined);
    }
    return Response.json(batch, { headers: noStore });
  } catch { return fail(503, 'Hackathon listings unavailable.'); }
}
