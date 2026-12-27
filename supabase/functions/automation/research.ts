import { fallback } from './providers.ts';
import { sha, type Rpc } from './telegram.ts';

export type ResearchEnv = (key: string) => string;

// Reject malformed values instead of clamping a typo to the highest paid allowance.
export function monthlyMicros(usd: string): number {
  if (!/^[0-2](?:\.\d{1,6})?$/.test(usd)) return 0;
  const amount = Math.round(Number(usd) * 1_000_000);
  return amount <= 2_000_000 ? amount : 0;
}

// This endpoint accepts a database-issued one-time ticket only. Neither the
// provider nor the HTTP caller can choose the day, prompt, sites or budget.
export async function runResearch(req: Request, env: ResearchEnv, rpc: Rpc, fetcher: typeof fetch) {
  const match = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('Authorization') ?? '');
  if (!match || await rpc('consume_dispatch_ticket', { p_digest: 'research:' + sha(match[1]) }) !== true) {
    return new Response('Forbidden', { status: 403 });
  }
  const lease = await rpc('take_research_run', {});
  if (lease === null) return Response.json({ processed: 0 });
  if (typeof lease !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(lease)) {
    throw new Error('Invalid lease');
  }
  const budget = monthlyMicros(env('AI_MONTHLY_BUDGET_USD'));
  const result = await fallback(
    key => key === 'DEEPSEEK_API_KEY' && budget === 0 ? '' : env(key),
    fetcher,
    async (provider, units) => await rpc('reserve_research', {
      p_lease: lease, p_provider: provider, p_units: units, p_budget_micros: budget,
    }) === true,
  );
  const saved = await rpc('finish_research_run', {
    p_lease: lease, p_provider: result?.provider ?? null, p_leads: result?.leads ?? [],
  });
  if (saved !== true || !result) return new Response('Research pending', { status: 503 });
  return Response.json({ processed: 1, provider: result.provider, leads: result.leads.length });
}
