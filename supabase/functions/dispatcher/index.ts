// Supabase Edge Function (Deno). Thin wrapper: all logic lives in packages/distribution and is tested in Node.
// Invoked every 5 minutes by pg_cron + pg_net (db/cron.sql) using one-use staging tickets or a production shared secret.
// Not executed in this repository's CI. Bundle with scripts/bundle-dispatcher.sh, then `supabase functions deploy dispatcher`.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { dispatchOnce, brevoSender, type OutboxRow } from './lib/distribution/src/dispatch.ts';
import { buildEmail, type CycleCtx } from './lib/distribution/src/emails.ts';
import { reserveFor } from './lib/distribution/src/index.ts';
import { consumeTicket, pagesHook, stagingCycleLinks, STAGING_ORIGIN, STAGING_URL } from './staging.ts';
import { authorise } from './auth.ts';
import { fetchHackClub } from './lib/platform/src/hack-club.ts';
import { checkReminder } from './reminder-check.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const url = Deno.env.get('SUPABASE_URL')!;
  const staging = url.replace(/\/$/, '') === STAGING_URL;
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const params = new URL(req.url).searchParams;
  // The editorial source check has its own purpose-bound ticket. Never drain
  // the outbox or forward staff or database credentials to the public API.
  if (params.has('source')) {
    if (!staging || params.get('source') !== 'hack-club') return new Response('not found', {status:404});
    const valid = await consumeTicket(req.headers.get('Authorization'), async digest => {
      const { data, error } = await db.rpc('consume_dispatch_ticket', {p_digest: 'hack-club:' + digest});
      return !error && data === true;
    });
    if (!valid) return new Response('forbidden', { status: 403 });
    try {
      const {leads} = await fetchHackClub();
      const {data, error} = await db.rpc('store_hack_club', {p_leads: leads});
      if (error || !data) return Response.json({saved:false}, {status:503});
      return Response.json({saved:true, count:leads.length});
    } catch { return Response.json({saved:false}, {status:502}); }
  }
  if (params.has('reminder')) {
    if (!staging) return new Response('not found', {status:404});
    return checkReminder(req, params, {
      sender: Deno.env.get('MAIL_FROM')?.trim().toLowerCase(),
      key: Deno.env.get('BREVO_API_KEY'),
      liveEnabled: Deno.env.get('STAGING_ENABLE_EMAIL') === 'true',
      consume: async p_digest => {
        const {data, error} = await db.rpc('consume_dispatch_ticket', {p_digest});
        return !error && data === true;
      },
      loadCycle: async p_cycle => {
        const {data, error} = await db.rpc('email_context', {p_cycle});
        return !error && data ? stagingCycleLinks(data as CycleCtx) : null;
      },
    });
  }
  if (staging) {
    const valid = await consumeTicket(req.headers.get('Authorization'), async p_digest => {
      const { data, error } = await db.rpc('consume_dispatch_ticket', { p_digest });
      if (error) throw new Error('ticket verification unavailable');
      return data === true;
    });
    if (!valid) return new Response('forbidden', { status: 403 });
  } else {
    const auth = authorise(req.headers.get('Authorization'), Deno.env.get('DISPATCH_SECRET'));
    if (!auth.ok) return new Response(auth.message, { status: auth.status });
  }
  const origin = staging ? STAGING_ORIGIN : Deno.env.get('SITE_ORIGIN') ?? 'https://grantbase.ng';
  const hook = pagesHook(Deno.env.get('STAGING_PAGES_HOOK'));
  const buildsEnabled = staging ? !!hook : !!(Deno.env.get('GITHUB_REPO') && Deno.env.get('GITHUB_DISPATCH_TOKEN'));
  // Only the authenticated staging scheduler sees these booleans. Never log
  // secrets, addresses or provider response bodies in the pg_net history.
  const readiness = {
    provider: !!Deno.env.get('BREVO_API_KEY')?.trim(),
    sender: !!Deno.env.get('MAIL_FROM')?.trim(),
    unsubscribe: !!Deno.env.get('UNSUBSCRIBE_SECRET')?.trim(),
    delivery: !staging || Deno.env.get('STAGING_ENABLE_EMAIL') === 'true',
  };
  // The owner can release deadline reminders separately from all other mail.
  // A missing migration, timeout or malformed response leaves mail paused.
  let remindersOnly = false;
  if (staging && !readiness.delivery && readiness.provider && readiness.sender && readiness.unsubscribe) {
    try {
      const { data, error } = await db.rpc('staging_reminders_enabled');
      remindersOnly = !error && data === true;
      if (error) console.warn('staging reminder switch unavailable');
    } catch { console.warn('staging reminder switch unavailable'); }
  }
  const emailEnabled = Object.values(readiness).every(Boolean) || remindersOnly;
  const emailMode = remindersOnly ? 'reminders' : emailEnabled ? 'all' : 'off';
  const channels = { buildsEnabled, emailEnabled, ...(staging ? { readiness, emailMode } : {}) };
  // Leave rows pending until their channel is configured. Never spend retries on missing credentials.
  if (!buildsEnabled && !emailEnabled) return Response.json({ ...channels, paused: true });
  const dailyCap = Number(Deno.env.get('EMAIL_DAILY_CAP') ?? '300');
  const cache = new Map<string, CycleCtx | null>();
  const loadCycle = async (id: string) => {
    if (!cache.has(id)) {
      const { data, error } = await db.rpc('email_context', { p_cycle: id });
      if (error) throw new Error('email context unavailable');
      const cycle = data as CycleCtx | null;
      cache.set(id, staging && cycle ? stagingCycleLinks(cycle) : cycle);
    }
    return cache.get(id)!;
  };
  const rpc = async (fn: string, args: Record<string, unknown>) => { const { data, error } = await db.rpc(fn, args); if (error) throw error; return data; };

  const result = await dispatchOnce({
    dailyCap, reserve: reserveFor(dailyCap), batch: 100,
    sentToday: async () => {
      const lagosMidnight = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }) + 'T00:00:00+01:00').toISOString();
      if (!emailEnabled) return 0;
      const { count, error } = await db.from('outbox').select('id', { count: 'exact', head: true })
        .eq('channel', 'email').eq('status', 'sent').gte('sent_at', lagosMidnight);
      if (error || count === null) throw new Error('email quota unavailable');
      return count;
    },
    claim: async (channel, remaining, reserve, limit) => {
      if (channel === 'build' ? !buildsEnabled : !emailEnabled) return [];
      if (channel === 'email' && remindersOnly) {
        const rows = (await rpc('claim_staging_reminders', { p_remaining: remaining, p_limit: limit }) ?? []) as OutboxRow[];
        if (rows.some(row => row.channel !== 'email' || row.priority !== 'P1' || row.template !== 'deadline_reminder')) {
          throw new Error('unexpected staging reminder batch');
        }
        return rows;
      }
      return (await rpc('outbox_claim', { p_channel: channel, p_remaining: remaining, p_reserve: reserve, p_limit: limit }) ?? []) as OutboxRow[];
    },
    complete: async (id, ok, err) => (await rpc('outbox_complete', { p_id: id, p_ok: ok, p_error: err ?? null })) as string,
    skip: async (id, reason) => { await rpc('outbox_skip', { p_id: id, p_reason: reason }); },
    handoff: async (id) => (await rpc('outbox_handoff', { p_id: id })) === true,
    renderEmail: (row) => buildEmail(row, { origin, unsubscribeSecret: Deno.env.get('UNSUBSCRIBE_SECRET')!, loadCycle }),
    sendEmail: brevoSender(Deno.env.get('BREVO_API_KEY')!, { email: Deno.env.get('MAIL_FROM') ?? 'hello@mail.grantbase.ng', name: 'Grantbase' }),
    triggerBuild: async (reason) => {
      if (staging) {
        if (!hook) throw new Error('staging hook unavailable');
        try {
          const response = await fetch(hook, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000) });
          return response.ok ? { ok: true } : { ok: false, error: 'pages ' + response.status };
        } catch {
          return { ok: false, error: 'pages request failed' };
        }
      }
      const r = await fetch(`https://api.github.com/repos/${Deno.env.get('GITHUB_REPO')}/dispatches`, {
        method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('GITHUB_DISPATCH_TOKEN')}`, Accept: 'application/vnd.github+json' },
        body: JSON.stringify({ event_type: 'site_build', client_payload: { reason } }) });
      return r.ok ? { ok: true } : { ok: false, error: `github ${r.status}` };
    },
    log: (event, detail) => console.log(JSON.stringify({ event, ...detail })),
  });
  return Response.json({ ...result, ...channels });
});
