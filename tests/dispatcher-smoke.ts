// Offline Deno smoke test. Run after scripts/bundle-dispatcher.sh with --allow-env only.
import assert from "node:assert/strict";
const root = "https://gucafmihsysrqftdeico.supabase.co";
Deno.env.set("SUPABASE_URL", root);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test");
Deno.env.set("GITHUB_DISPATCH_TOKEN", "not-real");
Deno.env.set("GITHUB_REPO", "do/not-send");
Deno.env.delete("STAGING_ENABLE_EMAIL");
Deno.env.delete("STAGING_PAGES_HOOK");
const hook =
  "https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/test-abc";
const paths: string[] = [];
let serveHandler: (r: Request) => Promise<Response>;
Object.defineProperty(Deno, "serve", {
  value: (fn: typeof serveHandler) => {
    serveHandler = fn;
  },
});
let buildStatus = 200;
globalThis.fetch = async (input, options) => {
  const r = new Request(input, options);
  paths.push(r.url);
  if (r.url === hook) {
    assert.equal(r.method, "POST");
    return new Response("", { status: buildStatus });
  }
  assert.ok(r.url.startsWith(root + "/rest/v1/rpc/"));
  const data = await r.json();
  if (r.url.endsWith("/consume_dispatch_ticket")) return Response.json(true);
  if (r.url.endsWith("/outbox_claim")) {
    assert.equal(data.p_channel, "build");
    return Response.json([{
      id: 7,
      channel: "build",
      payload: { reason: "test" },
    }]);
  }
  if (r.url.endsWith("/outbox_complete")) {
    assert.equal(data.p_id, 7);
    assert.equal(data.p_ok, buildStatus === 200);
    return Response.json(data.p_ok ? "sent" : "pending");
  }
  throw Error(r.url);
};
await import("../supabase/functions/dispatcher/index.ts");
const call = () =>
  serveHandler(
    new Request("https://test.local", {
      method: "POST",
      headers: { Authorization: "Bearer " + "c".repeat(64) },
    }),
  );
const paused = await call();
assert.equal((await paused.json()).paused, true);
assert.equal(paths.length, 1);
Deno.env.set("STAGING_PAGES_HOOK", hook);
for (const code of [200, 503]) {
  buildStatus = code;
  paths.length = 0;
  const res = await call();
  const body = await res.json();
  assert.equal(body.builds, code === 200 ? 1 : 0);
  assert.equal(body.failed, code === 503 ? 1 : 0);
  assert.equal(body.emailEnabled, false);
  assert.equal(paths.length, 4);
  assert.equal(paths[2], hook);
}
console.log(
  "PASS: paused, accepted build, failed build, no email or GitHub calls",
);

// Run the actual Deno handler with an in-memory mail sink. No network permission.
Deno.env.delete("STAGING_PAGES_HOOK");
Deno.env.set("BREVO_API_KEY", "test-only");
Deno.env.set("MAIL_FROM", "sender@example.invalid");
Deno.env.set("UNSUBSCRIBE_SECRET", "test-only");
Deno.env.set("EMAIL_DAILY_CAP", "300");
const cycle = "b47f4109-da22-4a20-bac4-07690412fce1";
const deadline = new Date(Date.now() + 2 * 86400000).toISOString();
const recipient = "member@example.invalid";
let handoff = true, sent = 0, complete = 0;
globalThis.fetch = async (input, init) => {
  const r = new Request(input, init);
  if (r.url.startsWith(root + "/rest/v1/outbox?")) {
    assert.equal(r.method, "HEAD");
    return new Response(null, { headers: { "content-range": "*/0" } });
  }
  const body = await r.json();
  if (r.url === "https://api.brevo.com/v3/smtp/email") {
    const stage = "https://grantbase-staging.pages.dev";
    assert.deepEqual(body.to, [{ email: recipient }]);
    assert.equal(r.headers.get("api-key"), "test-only");
    for (const content of [body.htmlContent, body.textContent]) {
      assert.ok(content.includes(stage + "/go/" + cycle));
      assert.ok(content.includes(stage + "/p/example"));
      assert.ok(content.includes(stage + "/account#reminders"));
      assert.ok(!content.includes("grantbase.ng"));
    }
    sent++;
    return Response.json({ messageId: "test-only" }, { status: 201 });
  }
  assert.ok(r.url.startsWith(root + "/rest/v1/rpc/"));
  if (r.url.endsWith("/consume_dispatch_ticket")) return Response.json(true);
  if (r.url.endsWith("/outbox_claim")) {
    assert.equal(body.p_channel, "email");
    return Response.json([{
      id: 12,
      channel: "email",
      priority: "P1",
      recipient,
      template: "deadline_reminder",
      payload: { cycle_id: cycle, deadline_at: deadline },
    }]);
  }
  if (r.url.endsWith("/email_context")) {
    return Response.json({
      status: "published",
      deadline_at: deadline,
      programme_name: "Grantbase rehearsal",
      label: "2027",
      page_url: "https://grantbase.ng/p/example",
      go_url: "https://grantbase.ng/go/" + cycle,
    });
  }
  if (r.url.endsWith("/outbox_handoff")) return Response.json(handoff);
  if (r.url.endsWith("/outbox_complete")) {
    assert.equal(body.p_ok, true);
    complete++;
    return Response.json("sent");
  }
  throw Error("unexpected request");
};
assert.equal((await (await call()).json()).paused, true);
Deno.env.set("STAGING_ENABLE_EMAIL", "true");
for (const permitted of [false, true]) {
  handoff = permitted;
  const out = await (await call()).json();
  assert.equal(out.failed, 0);
  assert.equal(out.sent, permitted ? 1 : 0);
  assert.equal(sent, out.sent);
  assert.equal(complete, out.sent);
}
console.log(
  "PASS: off by default, cancellation before delivery, reminder links and one simulated send",
);
