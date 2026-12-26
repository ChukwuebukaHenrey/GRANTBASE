import { brevoSender } from "./lib/distribution/src/dispatch.ts";
import { buildEmail, type CycleCtx } from "./lib/distribution/src/emails.ts";
import { consumeTicket, stagingCheckLinks, STAGING_ORIGIN } from "./staging.ts";

// This path never accepts a recipient from the caller or reads the normal queue.
// Only a dedicated database-issued ticket can send one copy to MAIL_FROM itself.
export async function checkReminder(
  req: Request,
  params: URLSearchParams,
  deps: {
    sender?: string;
    key?: string;
    liveEnabled: boolean;
    reserveDirect(): Promise<boolean>;
    consume(digest: string): Promise<boolean>;
    loadCycle(id: string): Promise<CycleCtx | null>;
  },
) {
  const mode = params.get("reminder"), cycle = params.get("cycle");
  const { sender, key } = deps;
  // These database-issued test tickets use a fixed fictional example. They
  // cannot override a real cycle, claim its outbox messages or edit the listing.
  const notice = mode === 'cycle_corrected' || mode === 'cycle_withdrawn';
  const deny = () => Response.json({ check: "refused" }, { status: 403 });
  if (
    params.size !== 2 || (mode !== "live" && mode !== "sandbox" && !notice) || !cycle ||
    (notice && cycle !== '00000000-0000-4000-8000-000000000000') ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      cycle,
    ) ||
    !sender || !key?.trim() || deps.liveEnabled
  ) return deny();
  try {
    const ok = await consumeTicket(
      req.headers.get("Authorization"),
      async (digest) => {
        const purpose = [digest, mode, cycle, sender].join(":");
        const bytes = await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(purpose),
        );
        return deps.consume(
          "reminder:" +
            Array.from(
              new Uint8Array(bytes),
              (b) => b.toString(16).padStart(2, "0"),
            ).join(""),
        );
      },
    );
    if (!ok) return deny();
    const ctx: CycleCtx | null = notice ? {
      programme_name: 'Sample award (fictional)', label: 'Delivery test only',
      page_url: STAGING_ORIGIN + '/discover', rolling: true,
      status: mode === 'cycle_corrected' ? 'published' : 'withdrawn',
    } : await deps.loadCycle(cycle);
    if (
      !ctx || (!notice && (ctx.status !== "published" || !ctx.deadline_at ||
      !Number.isFinite(Date.parse(ctx.deadline_at)) ||
      Date.parse(ctx.deadline_at) <= Date.now() ||
      !stagingCheckLinks(ctx, cycle)))
    ) {
      return Response.json({ check: "ineligible" }, { status: 409 });
    }
    const recipient = mode === "sandbox" ? "sandbox@example.invalid" : sender;
    const msg = await buildEmail({
      id: 0,
      channel: "email",
      priority: "P1",
      template: notice ? mode : "deadline_reminder",
      recipient,
      payload: { cycle_id: cycle, deadline_at: ctx.deadline_at },
    }, {
      origin: STAGING_ORIGIN,
      unsubscribeSecret: "",
      reminderCheck: true,
      loadCycle: async () => ctx,
    });
    if (notice) {
      const note = 'Staging delivery test. This award is fictional. No saved listing has changed.';
      msg.subject = '[Grantbase staging test] ' + msg.subject;
      msg.html = msg.html.replace(/<body[^>]*>/i, body => body + '<p style="padding:16px;background:#cbf565;color:#132a22">' + note + '</p>');
      msg.text = note + '\n\n' + msg.text;
      if (!msg.html.includes(note)) return deny();
    }
    if (mode === "sandbox") msg.headers["X-Sib-Sandbox"] = "drop";
    const send = brevoSender(
      key,
      { email: sender, name: "Grantbase" },
      (url, init) =>
        fetch(url, {
          ...init,
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        }),
    );
    if (mode !== 'sandbox' && !await deps.reserveDirect()) return Response.json({ check: 'budget unavailable' }, { status: 503 });
    const result = await send(recipient, msg);
    return Response.json({
      check: mode,
      accepted: result.ok,
      error: result.error,
    }, { status: result.ok ? 200 : 502 });
  } catch {
    // Do not retry or expose provider data if the delivery result is ambiguous.
    return Response.json({ check: "unconfirmed" }, { status: 503 });
  }
}
