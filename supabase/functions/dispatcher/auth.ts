// Dispatcher request authorisation. Pure (no Deno APIs) so it is unit-tested in Node: scripts/test/dispatcher-auth.test.ts.
// Deploy with `supabase functions deploy dispatcher --no-verify-jwt`: the cron call carries our own bearer secret, not a Supabase JWT,
// so JWT verification must stay off and THIS check is the only gate.

export const MIN_SECRET_LENGTH = 32;

/** Constant-time string comparison (length is not hidden, content is). */
export function constantTimeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i % (x.length || 1)] ?? 0) ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0;
}

export type AuthResult = { ok: true } | { ok: false; status: 403 | 500; message: string };

/** Refuses when the secret is unset or weak (misconfiguration: 500, never "Bearer undefined"), otherwise compares in constant time (wrong caller: 403). */
export function authorise(authHeader: string | null, secret: string | undefined | null): AuthResult {
  if (!secret || secret.length < MIN_SECRET_LENGTH) return { ok: false, status: 500, message: 'dispatcher is not configured' };
  const m = /^Bearer (.+)$/.exec(authHeader ?? '');
  if (!m || !constantTimeEqual(m[1], secret)) return { ok: false, status: 403, message: 'forbidden' };
  return { ok: true };
}
