// Supabase Edge Function (Deno). Thin wrapper: all logic lives in packages/distribution and is tested in Node.
// Invoked every 5 minutes by pg_cron + pg_net (db/cron.sql) with a shared bearer secret.
// Not executed in this repository's CI. Bundle with scripts/bundle-dispatcher.sh, then `supabase functions deploy dispatcher`.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { dispatchOnce, brevoSender, type OutboxRow } from './lib/distribution/src/dispatch.ts';
import { buildEmail, type CycleCtx } from './lib/distribution/src/emails.ts';
import { reserveFor } from './lib/distribution/src/index.ts';
import { authorise } from './auth.ts';

Deno.serve(async (req) => {
  const auth = authorise(req.headers.get('Authorization'), Deno.env.get('DISPATCH_SECRET'));
  if (!auth.ok) {
    if (auth.status === 500) console.error(JSON.stringify({ event: 'misconfigured', detail: 'DISPATCH_SECRET unset or shorter than 32 characters' }));
    return new Response(auth.message, { status: auth.status });
  }
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const origin = Deno.env.get('SITE_ORIGIN') ?? 'https://grantbase.ng';
  const dailyCap = Number(Deno.env.get('EMAIL_DAILY_CAP') ?? '300');
  const cache = new Map<string, CycleCtx | null>();
  const loadCycle = async (id: string) => {
    if (!cache.has(id)) { const { data } = await db.rpc('email_context', { p_cycle: id }); cache.set(id, (data as CycleCtx) ?? null); }
    return cache.get(id)!;
  };
  const rpc = async (fn: string, args: Record<string, unknown>) => { const { data, error } = await db.rpc(fn, args); if (error) throw error; return data; };

  const result = await dispatchOnce({
    dailyCap, reserve: reserveFor(dailyCap), batch: 100,
    sentToday: async () => {
      const lagosMidnight = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }) + 'T00:00:00+01:00').toISOString();
      const { count } = await db.from('outbox').select('id', { count: 'exact', head: true })
        .eq('channel', 'email').eq('status', 'sent').gte('sent_at', lagosMidnight);
      return count ?? 0;
    },
    claim: async (channel, remaining, reserve, limit) =>
      ((await rpc('outbox_claim', { p_channel: channel, p_remaining: remaining, p_reserve: reserve, p_limit: limit })) ?? []) as OutboxRow[],
    complete: async (id, ok, err) => (await rpc('outbox_complete', { p_id: id, p_ok: ok, p_error: err ?? null })) as string,
    skip: async (id, reason) => { await rpc('outbox_skip', { p_id: id, p_reason: reason }); },
    handoff: async (id) => (await rpc('outbox_handoff', { p_id: id })) === true,
    renderEmail: (row) => buildEmail(row, { origin, unsubscribeSecret: Deno.env.get('UNSUBSCRIBE_SECRET')!, loadCycle }),
    sendEmail: brevoSender(Deno.env.get('BREVO_API_KEY')!, { email: Deno.env.get('MAIL_FROM') ?? 'hello@mail.grantbase.ng', name: 'Grantbase' }),
    triggerBuild: async (reason) => {
      const r = await fetch(`https://api.github.com/repos/${Deno.env.get('GITHUB_REPO')}/dispatches`, {
        method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('GITHUB_DISPATCH_TOKEN')}`, Accept: 'application/vnd.github+json' },
        body: JSON.stringify({ event_type: 'site_build', client_payload: { reason } }) });
      return r.ok ? { ok: true } : { ok: false, error: `github ${r.status}` };
    },
    log: (event, detail) => console.log(JSON.stringify({ event, ...detail })),
  });
  return Response.json(result);
});
