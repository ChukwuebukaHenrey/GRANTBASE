// The database makes the reservation. A provider snapshot can tighten its
// ceiling (for example after Supabase Auth SMTP use), never raise it.
export function deliveryCap(value: string | undefined, maximum: number): number {
  if (value === undefined) return maximum;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(maximum, n) : 0;
}

export async function freeCredits(key?: string): Promise<number | null> {
  if (!key) return null;
  try {
    const r = await fetch('https://api.brevo.com/v3/account', {
      headers: { 'api-key': key, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(3000),
    });
    if (!r.ok) return null;
    const { plan } = await r.json();
    const matching = plan.filter((p: Record<string, unknown>) => p.creditsType === 'sendLimit');
    const p = matching[0];
    return matching.length === 1 && p.type === 'free' && Number.isSafeInteger(p.credits) &&
      p.credits >= 0 && p.credits <= 300 ? p.credits : null;
  } catch {
    return null;
  }
}
