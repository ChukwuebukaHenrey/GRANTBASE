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
