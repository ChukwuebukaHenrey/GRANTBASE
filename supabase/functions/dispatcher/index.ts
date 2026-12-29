// Supabase Edge Function (Deno). Thin wrapper: all logic lives in packages/distribution and is tested in Node.
// Invoked every 5 minutes by pg_cron + pg_net (db/cron.sql) using one-use staging tickets or a production shared secret.
// Bundle with scripts/bundle-dispatcher.sh, then `supabase functions deploy dispatcher`.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { deliveryCap, freeCredits } from './budget.ts';
import { dispatchOnce, brevoSender, type OutboxRow } from './lib/distribution/src/dispatch.ts';
import { buildEmail, type CycleCtx } from './lib/distribution/src/emails.ts';
import { reserveFor } from './lib/distribution/src/index.ts';
import { consumeTicket, pagesHook, stagingCycleLinks, STAGING_ORIGIN, STAGING_URL } from './staging.ts';
import { authorise } from './auth.ts';
import { runOpportunitySources } from './lib/platform/src/opportunity-sources.ts';
import { fetchHackClub } from './lib/platform/src/hack-club.ts';
import { checkReminder } from './reminder-check.ts';
import { dailyPreview } from './daily-preview.ts';
import { checkDigest } from './digest-check.ts';
import { sha256Hex } from './lib/platform/src/index.ts';

import { checkRelease } from './release.ts';
import { operation, uptime } from './operations.ts';
import { stagingAlert } from './alert.ts';

async function stagingBuild(hook:string) {
  try {
    const response = await fetch(hook, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000) });
    return response.ok ? { ok: true } : { ok: false, error: 'pages ' + response.status };
  } catch {
    return { ok: false, error: 'pages request failed' };
  }
}

Deno.serve(async (req) => {
  const url = Deno.env.get('SUPABASE_URL')!;
  const staging = url.replace(/\/$/, '') === STAGING_URL;
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const params = new URL(req.url).searchParams;
  // Staging Pages can decline redirects which the production Worker handles.
  // Never retry with the unrestricted context if this RPC is unavailable.
  const emailContext = staging ? 'staging_email_context' : 'email_context';
  if (params.has('uptime')) {
    if (!staging || params.size !== 1 || params.get('uptime') !== '1') return new Response('not found', { status: 404 });
    if (req.method !== 'GET') return new Response('method not allowed', { status: 405 });
    return uptime(db);
  }
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const dailyCap = deliveryCap(Deno.env.get('EMAIL_DAILY_CAP'), 275);
  const digestCap = deliveryCap(Deno.env.get('DIGEST_DAILY_CAP'), 200);
  const reserveDirect = async () => {
    const credits = await freeCredits(Deno.env.get('BREVO_API_KEY'));
    if (credits === null || credits <= 25) return false;
    const { data, error } = await db.rpc('reserve_direct_email', { p_daily_cap: dailyCap, p_credits: credits });
    return !error && data === true;
  };
  if (params.has('release')) {
    const build = params.get('release') === 'build';
    if (!staging || params.size !== 1 || (!build && params.get('release') !== 'check')) return new Response('not found', {status:404});
    const valid = await consumeTicket(req.headers.get('Authorization'), async digest => {
      const { data, error } = await db.rpc('consume_dispatch_ticket', { p_digest: (build ? 'intake-build:' : 'release:') + digest });
      return !error && data === true;
    });
    if (!valid) return new Response('forbidden', { status: 403 });
    if (!build) return checkRelease(db);
    // No email configuration, quota lookup, general claim, or production dispatch.
    const hook = pagesHook(Deno.env.get('STAGING_PAGES_HOOK'));
    const failed = () => Response.json({builds:0,failed:1},{status:503});
    if (!hook) return failed();
    try {
      const {data:id,error} = await db.rpc('claim_telegram_build');
      if (error) return failed();
      if (id === null) return Response.json({builds:0,failed:0});
      if (!Number.isSafeInteger(id) || id<=0) return failed();
      const result = await stagingBuild(hook);
      const receipt = await db.rpc('outbox_complete',{p_id:id,p_ok:result.ok,p_error:result.error ?? null});
      if (receipt.error || !result.ok || receipt.data!=='sent') return failed();
      return Response.json({builds:1,failed:0});
    } catch { return failed(); }
  }
  if (params.has('alert')) {
    if (!staging || params.size !== 1 || params.get('alert') !== 'watchdog') return new Response('not found', {status:404});
    return stagingAlert(req,db,reserveDirect,Deno.env.get('MAIL_FROM')?.trim().toLowerCase(),Deno.env.get('BREVO_API_KEY'));
  }
  if (params.has('operations')) {
    if (!staging || params.size !== 1) return new Response('not found', { status: 404 });
    return operation(req, db, params.get('operations'));
  }
  if (params.get('digest') === 'daily-preview') {
    if (!staging) return new Response('not found', { status: 404 });
    return dailyPreview(req, {
      sender: Deno.env.get('MAIL_FROM')?.trim().toLowerCase(),
      key: Deno.env.get('BREVO_API_KEY'),
      reserveDirect,
      liveEnabled: Deno.env.get('STAGING_ENABLE_EMAIL') === 'true',
      take: async (p_hash, p_actor, p_sender) => {
        const { data, error } = await db.rpc('take_staging_daily_preview', { p_hash, p_actor, p_sender });
        if (error) throw new Error('preview unavailable');
        return data;
      },
    });
  }
  if (params.has('digest')) {
    if (!staging || params.get('digest') !== 'sandbox' || params.has('source') || params.has('reminder')) {
      return new Response('not found', { status: 404 });
    }
    return checkDigest(req, {
      sender: Deno.env.get('MAIL_FROM')?.trim(),
      key: Deno.env.get('BREVO_API_KEY'),
      secret: Deno.env.get('UNSUBSCRIBE_SECRET'),
      consume: async p_digest => {
        const { data, error } = await db.rpc('consume_dispatch_ticket', { p_digest });
        return !error && data === true;
      },
      loadCycle: async p_cycle => {
        const { data, error } = await db.rpc(emailContext, { p_cycle });
        return !error && data ? stagingCycleLinks(data as CycleCtx) : null;
      },
    });
  }
  // The editorial source check has its own purpose-bound ticket. Never drain
  // the outbox or forward staff or database credentials to the public API.
  if (params.has('source')) {
    const source = params.get('source');
    if (!staging || params.size !== 1 || (source !== 'hack-club' && source !== 'opportunities')) return new Response('not found', {status:404});
    const valid = await consumeTicket(req.headers.get('Authorization'), async digest => {
      const { data, error } = await db.rpc('consume_dispatch_ticket', {p_digest: source + ':' + digest});
      return !error && data === true;
    });
    if (!valid) return new Response('forbidden', { status: 403 });
    try {
      if (source === 'opportunities') {
        const summary = await runOpportunitySources(async (fn, args) => {
          const {data,error} = await db.rpc(fn,args);
          if (error) throw new Error('Source database request failed');
          return data;
        });
        return Response.json(summary, {status: summary.failed ? 503 : 200});
      }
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
      reserveDirect,
      liveEnabled: Deno.env.get('STAGING_ENABLE_EMAIL') === 'true',
      consume: async p_digest => {
        const {data, error} = await db.rpc('consume_dispatch_ticket', {p_digest});
        return !error && data === true;
      },
      loadCycle: async p_cycle => {
        const {data, error} = await db.rpc(emailContext, {p_cycle});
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
  const origin = staging ? STAGING_ORIGIN : Deno.env.get('SITE_ORIGIN')?.trim();
  const hook = pagesHook(Deno.env.get('STAGING_PAGES_HOOK'));
  const buildsEnabled = staging ? !!hook : !!(Deno.env.get('GITHUB_REPO') && Deno.env.get('GITHUB_DISPATCH_TOKEN'));
  // Only the authenticated staging scheduler sees these booleans. Never log
  // secrets, addresses or provider response bodies in the pg_net history.
  const readiness = {
    provider: !!Deno.env.get('BREVO_API_KEY')?.trim(),
    sender: !!Deno.env.get('MAIL_FROM')?.trim(),
    unsubscribe: !!Deno.env.get('UNSUBSCRIBE_SECRET')?.trim(),
    delivery: staging ? Deno.env.get('STAGING_ENABLE_EMAIL') === 'true' : !!origin,
  };
  // Scope staging delivery independently. A missing switch must only pause its own channel.
  const scopeEnabled = async (name: string) => {
    try {
      const { data, error } = await db.rpc(name);
      if (!error) return data === true;
    } catch { /* fail closed without logging connection details */ }
    console.warn(name + ' unavailable');
    return false;
  };
  const scoped = staging && !readiness.delivery && readiness.provider && readiness.sender && readiness.unsubscribe;
  const [reminders, digest] = scoped
    ? await Promise.all([scopeEnabled('staging_reminders_enabled'), scopeEnabled('staging_digest_enabled')])
    : [false, false];
  const emailEnabled = Object.values(readiness).every(Boolean) || reminders || digest;
  const emailMode = reminders && digest ? 'reminders+digest' : reminders ? 'reminders' : digest ? 'digest' : emailEnabled ? 'all' : 'off';
  const channels = { buildsEnabled, emailEnabled, ...(staging ? { readiness, emailMode } : {}) };
  // Leave rows pending until their channel is configured. Never spend retries on missing credentials.
  if (!buildsEnabled && !emailEnabled) return Response.json({ ...channels, paused: true });
  let budgetUnavailable = false;
  const cache = new Map<string, CycleCtx | null>();
  const loadCycle = async (id: string) => {
    if (!cache.has(id)) {
      const { data, error } = await db.rpc(emailContext, { p_cycle: id });
      if (error) throw new Error('email context unavailable');
      const cycle = data as CycleCtx | null;
      cache.set(id, staging && cycle ? stagingCycleLinks(cycle) : cycle);
    }
    return cache.get(id)!;
  };
  const rpc = async (fn: string, args: Record<string, unknown>) => { const { data, error } = await db.rpc(fn, args); if (error) throw error; return data; };

  const result = await dispatchOnce({
    dailyCap, reserve: reserveFor(dailyCap), batch: 100,
    claim: async (channel, ceiling, reserve, limit) => {
      if (channel === 'build') {
        if (!buildsEnabled) return [];
        return (await rpc('outbox_claim', { p_channel: channel, p_remaining: ceiling, p_reserve: reserve, p_limit: limit }) ?? []) as OutboxRow[];
      }
      if (!emailEnabled) return [];
      const credits = await freeCredits(Deno.env.get('BREVO_API_KEY'));
      if (credits === null) { budgetUnavailable = true; return []; }
      const claimMail = async (scope: string, size: number) =>
        (await rpc('claim_budgeted_email', {
          p_scope: scope, p_daily_cap: ceiling, p_digest_cap: digestCap, p_credits: credits, p_reserve: reserve, p_limit: size,
        }) ?? []) as OutboxRow[];
      if (scoped) {
        const rows = reminders ? await claimMail('reminders', limit) : [];
        if (rows.some(row => row.channel !== 'email' || row.priority !== 'P1' || row.template !== 'deadline_reminder')) {
          throw new Error('unexpected staging reminder batch');
        }
        if (!digest || rows.length >= limit || rows.length >= ceiling) return rows;
        // The database subtracts in-flight reservations, including the reminder batch above.
        try {
          const mail = await claimMail('digest', limit - rows.length);
          if (mail.length + rows.length > Math.min(limit, ceiling) || mail.some(row => row.channel !== 'email' ||
              !(row.priority === 'P0' && row.template === 'subscribe_confirm' || row.priority === 'P3' && (row.template === 'weekly_digest' || row.template === 'daily_digest')))) {
            throw new Error('unexpected staging digest batch');
          }
          return rows.concat(mail);
        } catch {
          if (!rows.length) throw new Error('staging digest claim failed');
          console.warn('staging digest claim unavailable, processing reminders only');
          return rows;
        }
      }
      return claimMail('all', limit);
    },
    complete: async (id, ok, err) => (await rpc('outbox_complete', { p_id: id, p_ok: ok, p_error: err ?? null })) as string,
    skip: async (id, reason) => { await rpc('outbox_skip', { p_id: id, p_reason: reason }); },
    handoff: async (id) => (await rpc('outbox_handoff', { p_id: id })) === true,
    renderEmail: async (row) => {
      if (!origin) throw new Error('SITE_ORIGIN is required for email');
      const msg = await buildEmail(row, { origin, paidPlacementsEnabled: Deno.env.get('PAID_PLACEMENTS_ENABLED') === 'true', unsubscribeSecret: Deno.env.get('UNSUBSCRIBE_SECRET')!, loadCycle });
      if (staging && (row.template === 'weekly_digest' || row.template === 'daily_digest')) {
        const header = msg.headers['List-Unsubscribe'];
        const token = header?.slice(('<' + origin + '/u/').length, -1);
        if (!token || !/^[A-Za-z0-9_-]{22}$/.test(token) || header !== '<' + origin + '/u/' + token + '>' ||
            await rpc('staging_digest_link_matches', { p_id: row.id, p_hash: await sha256Hex(token) }) !== true) {
          throw new Error('unsubscribe link does not match active subscription');
        }
      }
      return msg;
    },
    sendEmail: brevoSender(Deno.env.get('BREVO_API_KEY')!, { email: Deno.env.get('MAIL_FROM') ?? 'hello@mail.grantbase.ng', name: 'Grantbase' }),
    triggerBuild: async (reason) => {
      if (staging) {
        if (!hook) throw new Error('staging hook unavailable');
        return stagingBuild(hook);
      }
      const r = await fetch(`https://api.github.com/repos/${Deno.env.get('GITHUB_REPO')}/dispatches`, {
        method: 'POST', redirect:'error', signal: AbortSignal.timeout(10000), headers: { Authorization: `Bearer ${Deno.env.get('GITHUB_DISPATCH_TOKEN')}`, Accept: 'application/vnd.github+json' },
        body: JSON.stringify({ event_type: 'site_build', client_payload: { reason } }) });
      return r.ok ? { ok: true } : { ok: false, error: `github ${r.status}` };
    },
    log: (event, detail) => console.log(JSON.stringify({ event, ...detail })),
  });
  if (budgetUnavailable) return Response.json({ ...result, ...channels, error: 'mail budget unavailable' }, { status: 503 });
  return Response.json({ ...result, ...channels }, { status: result.failed ? 503 : 200 });
});
