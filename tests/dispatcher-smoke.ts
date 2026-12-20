// Offline Deno smoke test. Run after scripts/bundle-dispatcher.sh with --allow-env only.
import assert from "node:assert/strict";
const root = "https://gucafmihsysrqftdeico.supabase.co";
Deno.env.set("SUPABASE_URL", root);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test");
Deno.env.set("GITHUB_DISPATCH_TOKEN", "not-real");
Deno.env.set("GITHUB_REPO", "do/not-send");
Deno.env.delete("STAGING_ENABLE_EMAIL");
for (const key of ["BREVO_API_KEY", "MAIL_FROM", "UNSUBSCRIBE_SECRET"]) {
  Deno.env.delete(key);
}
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
const pausedBody = await paused.json();
assert.equal(pausedBody.paused, true);
assert.deepEqual(pausedBody.readiness, {
  provider: false,
  sender: false,
  unsubscribe: false,
  delivery: false,
});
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
let reminderSwitch: unknown = false, scopedClaims = 0, generalClaims = 0;
let scopedTemplate = 'deadline_reminder';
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
  if (r.url.endsWith("/staging_reminders_enabled")) {
    if (reminderSwitch === null) return new Response("unavailable", { status: 503 });
    return Response.json(reminderSwitch);
  }
  const scoped = r.url.endsWith("/claim_staging_reminders");
  if (scoped || r.url.endsWith("/outbox_claim")) {
    if (scoped) {
      scopedClaims++;
      assert.deepEqual(body, {p_remaining: 300, p_limit: 100});
    } else {
      generalClaims++;
      assert.equal(body.p_channel, "email");
    }
    return Response.json([{
      id: 12,
      channel: "email",
      priority: "P1",
      recipient,
      template: scoped ? scopedTemplate : "deadline_reminder",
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
const preflight = await (await call()).json();
assert.equal(preflight.paused, true);
assert.deepEqual(preflight.readiness, {
  provider: true,
  sender: true,
  unsubscribe: true,
  delivery: false,
});
assert.doesNotMatch(JSON.stringify(preflight), /test-only|example.invalid/);
assert.equal(preflight.emailMode, "off");
for (reminderSwitch of [null, "true", false]) {
  const body = await (await call()).json();
  assert.equal(body.paused, true);
  assert.equal(body.emailEnabled, false);
}
assert.equal(scopedClaims + generalClaims, 0);
reminderSwitch = true;
for (const permitted of [false, true]) {
  handoff = permitted;
  const body = await (await call()).json();
  assert.equal(body.emailMode, "reminders");
  assert.equal(body.emailEnabled, true);
  assert.equal(body.readiness.delivery, false);
  assert.equal(body.sent, permitted ? 1 : 0);
  assert.equal(sent, body.sent);
  assert.equal(complete, body.sent);
}
assert.equal(scopedClaims, 2);
assert.equal(generalClaims, 0);
scopedTemplate = "weekly_digest";
await assert.rejects(call(), /unexpected staging reminder batch/);
assert.equal(sent, 1);
reminderSwitch = false;
assert.equal((await (await call()).json()).emailMode, "off");
console.log("PASS: scoped claims, fail closed, consent handoff, unrelated mail blocked, switch off");
sent = complete = 0;
Deno.env.set("STAGING_ENABLE_EMAIL", "true");
for (const permitted of [false, true]) {
  handoff = permitted;
  const out = await (await call()).json();
  assert.equal(out.emailMode, "all");
  assert.equal(out.failed, 0);
  assert.equal(out.sent, permitted ? 1 : 0);
  assert.equal(sent, out.sent);
  assert.equal(complete, out.sent);
}
assert.equal(generalClaims, 2);
console.log(
  "PASS: off by default, cancellation before delivery, reminder links and one simulated send",
);

// The test path cannot claim queued work, send to another inbox, switch a
// sandbox ticket to live mode, or replay a consumed request.
Deno.env.delete("STAGING_ENABLE_EMAIL");
const sender = "sender@example.invalid";
const hash = async (v: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
const tickets = new Set<string>();
const issue = async (token: string, mode: string, addr = sender) =>
  tickets.add(
    "reminder:" + await hash([await hash(token), mode, cycle, addr].join(":")),
  );
const check = async (token: string, mode: string) =>
  serveHandler(
    new Request(
      root + "/functions/v1/dispatcher?reminder=" + mode + "&cycle=" + cycle,
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: JSON.stringify({ recipient: "unrelated@example.invalid" }),
      },
    ),
  );
const deliveries: string[] = [];
globalThis.fetch = async (input, init) => {
  const r = new Request(input, init);
  const body = await r.json();
  if (r.url === root + "/rest/v1/rpc/consume_dispatch_ticket") {
    return Response.json(tickets.delete(body.p_digest));
  }
  if (r.url === root + "/rest/v1/rpc/email_context") {
    return Response.json({
      programme_name: "Test listing",
      label: "2027",
      status: "published",
      deadline_at: deadline,
      page_url: "https://grantbase.ng/p/example",
      go_url: "https://grantbase.ng/go/" + cycle,
    });
  }
  assert.equal(r.url, "https://api.brevo.com/v3/smtp/email");
  const sandbox = body.headers?.["X-Sib-Sandbox"] === "drop";
  assert.deepEqual(body.to, [{
    email: sandbox ? "sandbox@example.invalid" : sender,
  }]);
  assert.equal(body.sender.email, sender);
  assert.ok(body.subject.startsWith("[Grantbase staging test] "));
  assert.ok(body.htmlContent.includes("one-time staging check"));
  assert.ok(!body.htmlContent.includes("you saved this opportunity"));
  assert.ok(
    body.textContent.includes("https://grantbase-staging.pages.dev/p/example"),
  );
  deliveries.push(sandbox ? "sandbox" : "live");
  return Response.json({ messageId: "test" }, { status: 201 });
};
const sandboxToken = "1".repeat(64),
  liveToken = "2".repeat(64),
  mismatchToken = "3".repeat(64);
await issue(sandboxToken, "sandbox");
await issue(liveToken, "live");
await issue(mismatchToken, "live", "unrelated@example.invalid");
assert.equal((await check(mismatchToken, "live")).status, 403);
assert.equal((await check(sandboxToken, "live")).status, 403);
assert.equal((await check(sandboxToken, "sandbox")).status, 200);
assert.equal((await check(sandboxToken, "sandbox")).status, 403);
assert.equal((await check(liveToken, "live")).status, 200);
assert.equal((await check(liveToken, "live")).status, 403);
assert.deepEqual(deliveries, ["sandbox", "live"]);
console.log(
  "PASS: isolated reminder check, sandbox, sender binding and replay prevention",
);

// No network permissions. A source ticket can update a review snapshot only.
let used = false, providerCalls=0, stores=0;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.url === root + '/rest/v1/rpc/consume_dispatch_ticket') {
    const {p_digest} = await request.json();
    assert.match(p_digest,/^hack-club:[a-f0-9]{64}$/);
    if (used) return Response.json(false);
    used = true;
    return Response.json(true);
  }
  if (request.url === 'https://hackathons.hackclub.com/api/events/upcoming/') {
    providerCalls++;
    assert.equal(request.headers.get('authorization'),null);
    assert.equal(request.headers.get('apikey'),null);
    return Response.json([{id:'nic1',name:'Workshop',virtual:true,start:'2099-01-01T00:00:00Z',
      end:'2099-01-02T00:00:00Z',website:'https://example.org',contact:'secret@example.org'}]);
  }
  if (request.url === root + '/rest/v1/rpc/store_hack_club') {
    stores++;
    const {p_leads} = await request.json();
    assert.equal(p_leads.length,1);
    assert.equal(p_leads[0].title,'Workshop');
    assert.equal(p_leads[0].contact,undefined);
    return Response.json(true);
  }
  throw Error('unexpected target');
};
const refresh = () => serveHandler(new Request('https://test.local?source=hack-club',
  {method:'POST',headers:{Authorization:'Bearer '+'d'.repeat(64)}}));
assert.deepEqual(await (await refresh()).json(),{saved:true,count:1});
assert.equal((await refresh()).status,403);
assert.deepEqual([providerCalls,stores],[1,1]);
console.log('PASS daily Hack Club review and replay checks');
