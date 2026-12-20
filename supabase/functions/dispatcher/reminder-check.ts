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
    consume(digest: string): Promise<boolean>;
    loadCycle(id: string): Promise<CycleCtx | null>;
  },
) {
  const mode = params.get("reminder"), cycle = params.get("cycle");
  const { sender, key } = deps;
  const deny = () => Response.json({ check: "refused" }, { status: 403 });
  if (
    (mode !== "live" && mode !== "sandbox") || !cycle ||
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
    const ctx = await deps.loadCycle(cycle);
    if (
      !ctx || ctx.status !== "published" || !ctx.deadline_at ||
      !Number.isFinite(Date.parse(ctx.deadline_at)) ||
      Date.parse(ctx.deadline_at) <= Date.now() ||
      !stagingCheckLinks(ctx, cycle)
    ) {
      return Response.json({ check: "ineligible" }, { status: 409 });
    }
    const recipient = mode === "sandbox" ? "sandbox@example.invalid" : sender;
    const msg = await buildEmail({
      id: 0,
      channel: "email",
      priority: "P1",
      template: "deadline_reminder",
      recipient,
      payload: { cycle_id: cycle, deadline_at: ctx.deadline_at },
    }, {
      origin: STAGING_ORIGIN,
      unsubscribeSecret: "",
      reminderCheck: true,
      loadCycle: async () => ctx,
    });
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
