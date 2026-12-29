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
  assert.equal(res.status, code);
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
Deno.env.set("EMAIL_DAILY_CAP", "300");  // clamped to the 275 hard ceiling
Deno.env.set("DIGEST_DAILY_CAP", "200");
const account = "https://api.brevo.com/v3/account";
let planType = "free", grantDirect = true;
const balance = () => Response.json({plan: [{type: planType, creditsType: "sendLimit", credits: 298}]});
const cycle = "b47f4109-da22-4a20-bac4-07690412fce1";
const deadline = new Date(Date.now() + 2 * 86400000).toISOString();
const recipient = "member@example.invalid";
let handoff = true, sent = 0, complete = 0;
let reminderSwitch: unknown = false, scopedClaims = 0, generalClaims = 0;
let scopedTemplate = 'deadline_reminder';
globalThis.fetch = async (input, init) => {
  const r = new Request(input, init);
  if (r.url === account) {
    assert.equal(r.method, "GET");
    assert.equal(r.headers.get("api-key"), "test-only");
    return balance();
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
  if (r.url.endsWith("/staging_digest_enabled")) return Response.json(false);
  if (r.url.endsWith("/staging_reminders_enabled")) {
    if (reminderSwitch === null) return new Response("unavailable", { status: 503 });
    return Response.json(reminderSwitch);
  }
  const scoped = body.p_scope === "reminders";
  if (r.url.endsWith("/claim_budgeted_email")) {
    if (scoped) {
      scopedClaims++;
      assert.deepEqual(body, {p_scope:"reminders",p_daily_cap:275,p_digest_cap:200,p_credits:298,p_reserve:42,p_limit:100});
    } else {
      generalClaims++;
      assert.equal(body.p_scope, "all");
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
  if (r.url.endsWith("/staging_email_context")) {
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
planType = "paid";
assert.equal((await call()).status, 503);
assert.equal(scopedClaims + generalClaims, 0);
planType = "free";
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
let checkGo: string | undefined = "https://grantbase.ng/go/" + cycle;
globalThis.fetch = async (input, init) => {
  const r = new Request(input, init);
  if (r.url === account) return balance();
  const body = await r.json();
  if (r.url === root + "/rest/v1/rpc/reserve_direct_email") {
    assert.deepEqual(body, {p_daily_cap:275,p_credits:298});
    return Response.json(grantDirect);
  }
  if (r.url === root + "/rest/v1/rpc/consume_dispatch_ticket") {
    return Response.json(tickets.delete(body.p_digest));
  }
  if (r.url === root + "/rest/v1/rpc/staging_email_context") {
    return Response.json({
      programme_name: "Test listing",
      label: "2027",
      status: "published",
      deadline_at: deadline,
      page_url: "https://grantbase.ng/p/example",
      go_url: checkGo,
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
  for (const content of [body.htmlContent, body.textContent]) {
    assert.equal(content.includes("/go/"), !!checkGo);
    if (!checkGo) assert.ok(content.includes("View the listing"));
  }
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
grantDirect = false;
await issue("9".repeat(64), "live");
assert.equal((await check("9".repeat(64), "live")).status, 503);
assert.deepEqual(deliveries, ["sandbox", "live"]);
grantDirect = true;
checkGo = undefined;
await issue("5".repeat(64), "sandbox");
assert.equal((await check("5".repeat(64), "sandbox")).status, 200);
checkGo = "https://grantbase.ng/go/" + "0".repeat(36);
await issue("6".repeat(64), "sandbox");
assert.equal((await check("6".repeat(64), "sandbox")).status, 409);
assert.deepEqual(deliveries, ["sandbox", "live", "sandbox"]);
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

// Digest rehearsal has its own ticket, rejects a live-mode request, and
// cannot use a supplied address or consume normal work.
const digestTicket = "4".repeat(64);
const sandboxCall = (mode: string) => serveHandler(new Request(
  root + "/functions/v1/dispatcher?digest=" + mode + "&cycle=" + cycle, {
    method: "POST", headers: { Authorization: "Bearer " + digestTicket },
    body: JSON.stringify({ recipient: "unrelated@example.invalid" }),
  }));
tickets.add("digest-sandbox:" + cycle + ":" + await hash(digestTicket));
const digestRequests: string[] = [];
let digestLive = false, validHash = false, digestReceipt = false, testReminder = false;
let invalidTemplate = false, failClaim = false, noRedirect = false;
const handed: number[] = [];
globalThis.fetch = async (input, init) => {
  const r = new Request(input, init);
  if (r.url === account) return balance();
  const b = await r.json();
  const fn = r.url.split("/").pop();
  if (fn === "consume_dispatch_ticket") return Response.json(tickets.delete(b.p_digest) ||
    (digestLive && b.p_digest === await hash("c".repeat(64))));
  if (fn === "staging_email_context") return Response.json({
    programme_name: "Test listing", label: "2027", status: "published", deadline_at: deadline,
    page_url: "https://grantbase.ng/p/example", go_url: noRedirect ? undefined : "https://grantbase.ng/go/" + cycle,
    fee_required: noRedirect, fee_note: noRedirect ? "Test fee" : null,
  });
  if (r.url === "https://api.brevo.com/v3/smtp/email") {
    assert.deepEqual(b.to, [{email: digestLive ? recipient : "digest-sandbox@example.invalid"}]);
    assert.equal(b.headers?.["X-Sib-Sandbox"], digestLive ? undefined : "drop");
    assert.ok(!b.textContent.includes("grantbase.ng"));
    if (!b.textContent.includes("/confirm?token=")) {
      for (const content of [b.htmlContent, b.textContent]) {
        assert.ok(content.includes("https://grantbase-staging.pages.dev/p/example"));
        assert.equal(content.includes("/go/"), !noRedirect);
        if (noRedirect) {
          assert.ok(content.includes("Test fee"));
          assert.doesNotMatch(content, /Official page|Open the official page/);
        }
      }
    }
    if (b.headers?.["List-Unsubscribe"]) {
      assert.equal(b.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
      assert.ok(b.htmlContent.includes(b.headers["List-Unsubscribe"].slice(1, -1)));
      digestRequests.push("digest");
    } else if (b.textContent.includes("/confirm?token=")) {
      digestRequests.push("confirm");
    } else {
      assert.ok(b.textContent.includes("/account#reminders"));
      digestRequests.push("reminder");
    }
    return Response.json({messageId:"test-only"}, {status:201});
  }
  assert.ok(digestLive, "sandbox cannot claim any queued email");
  if (fn === "staging_digest_enabled") return Response.json(true);
  if (fn === "staging_reminders_enabled") return Response.json(testReminder);
  if (fn === "claim_budgeted_email" && b.p_scope === "reminders") return Response.json([{
    id: 23, channel: "email", priority:"P1", template:"deadline_reminder", recipient,
    payload: {cycle_id: cycle, deadline_at: deadline},
  }]);
  if (fn === "claim_budgeted_email" && b.p_scope === "digest") {
    assert.deepEqual(b, {p_scope:"digest",p_daily_cap:275,p_digest_cap:200,p_credits:298,p_limit:testReminder ? 99 : 100,p_reserve:42});
    if (failClaim) return new Response("not available", {status:400});
    return Response.json([
      { id: 21, channel:"email", priority:"P0", template:"subscribe_confirm", recipient, payload:{token:"k".repeat(22)} },
      { id: 22, channel:"email", priority:"P3", template:invalidTemplate ? "sponsor_report" : "weekly_digest", recipient,
        payload: {new: [cycle], closing: [], week:"2027-W02"} },
    ]);
  }
  if (fn === "staging_digest_link_matches") {
    assert.match(b.p_hash,/^[a-f0-9]{64}$/);
    assert.equal(b.p_id,22);
    digestReceipt = true;
    return Response.json(validHash);
  }
  if (fn === "outbox_handoff") {
    if (b.p_id === 22) assert.ok(validHash && digestReceipt);
    handed.push(b.p_id);
    return Response.json(true);
  }
  if (fn === "outbox_complete") return Response.json(b.p_ok ? "sent" : "retry");
  throw Error("unexpected digest RPC");
};
assert.equal((await sandboxCall("live")).status,404);
assert.deepEqual(await (await sandboxCall("sandbox")).json(),{check:"sandbox",accepted:true,messages:4});
assert.equal((await sandboxCall("sandbox")).status,403);
assert.deepEqual(digestRequests,["confirm","digest","confirm","digest"]);
noRedirect = true;
tickets.add("digest-sandbox:" + cycle + ":" + await hash(digestTicket));
digestRequests.length = 0;
assert.deepEqual(await (await sandboxCall("sandbox")).json(),{check:"sandbox",accepted:true,messages:4});
assert.deepEqual(digestRequests,["confirm","digest","confirm","digest"]);
digestLive = true;
digestRequests.length = 0;
const unmatched = await (await call()).json();
assert.equal(unmatched.emailMode,"digest");
assert.equal(unmatched.failed,1);
assert.deepEqual(handed,[21]);
assert.deepEqual(digestRequests,["confirm"]);
validHash = testReminder = true;
digestReceipt = false;
const matched = await (await call()).json();
assert.equal(matched.emailMode,"reminders+digest");
assert.equal(matched.sent,3);
assert.deepEqual(handed,[21,23,21,22]);
invalidTemplate = true;
testReminder = false;
await assert.rejects(call(), /staging digest claim failed/);
testReminder = failClaim = true;
assert.equal((await (await call()).json()).sent,1);
assert.deepEqual(digestRequests,["confirm","reminder","confirm","digest","reminder"]);
console.log("PASS: sandbox isolation, digest priority, mismatched unsubscribe, unrelated mail, independent reminder delivery");

// Operations use single-purpose tickets. A public heartbeat cannot run any task.
Deno.env.set('SUPABASE_URL', root);
const opPaths: string[] = [];
let allowedOp = 'links', healthy = true, privateBucket = true, verified = true;
const fileId = 'f3f92469-8428-41a3-b4c3-0d96509a85d1';
const filePath = 'v1/2026-12-20/' + fileId + '.pgp';
const offsiteHash = 'af2bdbe1aa9b6ec1e2ade1d694f41fc71a831d0268e9891562113d8a62add1bf';
let localSkipped = false, offsiteComplete = false, offsiteGood = false;
let recoveryReads = 0, recoveryWrites = 0, recoveryPosts = 0;
globalThis.fetch = async (input, init) => {
  const r = new Request(input, init);
  const path = new URL(r.url).pathname;
  opPaths.push(path);
  if (path.endsWith('/ops_heartbeat')) return Response.json(healthy);
  if (path.endsWith('/consume_dispatch_ticket')) {
    const {p_digest} = await r.json();
    assert.match(p_digest, /^operations:(links|backup):[a-f0-9]{64}$/);
    if (p_digest.split(':')[1] !== allowedOp) return Response.json(false);
    allowedOp = '';
    return Response.json(true);
  }
  if (path.endsWith('/claim_link_checks')) return Response.json([]);
  if (path.endsWith('/bucket/grantbase-staging-recovery')) return Response.json({ public: !privateBucket });
  if (path.endsWith('/prepare_staging_snapshot')) return Response.json(localSkipped
    ? {skipped:true} : { id:fileId, path:filePath, cipher:btoa('sample') });
  if (path.endsWith('/prepare_staging_offsite')) {
    assert.deepEqual(await r.json(), {p_id:localSkipped ? null : fileId});
    return Response.json(offsiteComplete ? {skipped:true} : {
      id:fileId, path:filePath, bytes:6, sha256:offsiteHash, created:1797724800, issued:1797724810,
      signature:'f'.repeat(64),
    });
  }
  if (path === '/recovery') {
    assert.equal(r.url,'https://grantbase-staging-watchdog.chukwuebukahlove.workers.dev/recovery');
    assert.equal(r.method,'POST');
    assert.equal(r.redirect,'error');
    assert.equal(r.headers.get('Authorization'),'Bearer ' + 'f'.repeat(64));
    assert.equal(r.headers.get('X-Recovery-Path'),filePath);
    assert.equal(r.headers.get('X-Recovery-SHA256'),offsiteHash);
    assert.equal(r.headers.has('apikey'),false);
    assert.equal(await r.text(),'sample');
    recoveryPosts++;
    return Response.json({ok:true,bytes:6,sha256:offsiteGood ? offsiteHash : '0'.repeat(64),receipt:'e'.repeat(64)});
  }
  if (path.endsWith('/confirm_staging_offsite')) {
    assert.deepEqual(await r.json(), {p_id:fileId,p_issued:1797724810,p_receipt:'e'.repeat(64)});
    return Response.json(true);
  }
  if (path.endsWith('/' + filePath)) {
    if (r.method === 'POST') {
      assert.equal(await r.text(),'sample');
      assert.equal(r.headers.get('x-upsert'),'false');
      recoveryWrites++;
      return Response.json({Key:filePath});
    }
    recoveryReads++;
    return new Response('sample');
  }
  if (path.endsWith('/verify_staging_snapshot')) {
    assert.deepEqual(await r.json(), {p_id:fileId,p_cipher:btoa('sample')});
    return Response.json({verified, relations:2, records:5, bytes:6});
  }
  if (path.endsWith('/expired_staging_snapshots')) return Response.json([]);
  throw new Error('Unexpected operation request');
};
const operationCall = (query:string, method='POST') => serveHandler(new Request('https://test.local/?'+query,
  { method, headers: { Authorization: 'Bearer ' + 'b'.repeat(64) } }));
assert.equal((await operationCall('operations=links&digest=sandbox')).status,404);
assert.equal((await operationCall('operations=backup','GET')).status,405);
assert.equal((await operationCall('uptime=1')).status,405);
assert.equal((await operationCall('operations=other')).status,404);
assert.equal(opPaths.length,0);
assert.deepEqual(await (await operationCall('uptime=1','GET')).json(),{ok:true});
healthy=false;
assert.equal((await operationCall('uptime=1','GET')).status,503);
assert.equal((await operationCall('operations=backup')).status,403);
assert.equal((await operationCall('operations=links')).status,200);
assert.equal((await operationCall('operations=links')).status,403);
allowedOp='backup';
privateBucket=false;
assert.equal((await operationCall('operations=backup')).status,503);
assert.ok(!opPaths.some(p => p.endsWith('/prepare_staging_snapshot')));
allowedOp='backup';
privateBucket=true;
verified=false;
assert.equal((await operationCall('operations=backup')).status,503);
assert.ok(!opPaths.some(p => p.endsWith('/expired_staging_snapshots')));
assert.equal(recoveryPosts,0);
allowedOp='backup';
verified=true;
assert.deepEqual(await (await operationCall('operations=backup')).json(),{ok:false,stage:'Offsite readback failed'});
assert.ok(!opPaths.some(p => p.endsWith('/confirm_staging_offsite')));
assert.ok(opPaths.some(p => p.endsWith('/expired_staging_snapshots')));
allowedOp='backup';
localSkipped=offsiteGood=true;
assert.deepEqual(await (await operationCall('operations=backup')).json(),{ok:true,skipped:true});
assert.equal(recoveryPosts,2);
assert.equal(recoveryReads,3);
assert.equal(recoveryWrites,2);
allowedOp='backup';
offsiteComplete=true;
assert.deepEqual(await (await operationCall('operations=backup')).json(),{ok:true,skipped:true});
assert.equal(recoveryPosts,2);
assert.equal(recoveryReads,3);
allowedOp='backup';
localSkipped=offsiteComplete=false;
assert.deepEqual(await (await operationCall('operations=backup')).json(),
  {ok:true,skipped:false,verified:true,relations:2,records:5,bytes:6});
assert.equal(recoveryReads,4);
assert.equal(recoveryPosts,3);
Deno.env.set('SUPABASE_URL','https://example.invalid');
assert.equal((await operationCall('operations=links')).status,404);
assert.equal((await operationCall('uptime=1','GET')).status,404);
console.log("PASS staging-only operations, private readback, failed drill, purpose and replay, public read-only uptime");

// Dedicated staff self-checks must not touch real listings, subscribers or the outbox.
Deno.env.set("SUPABASE_URL", root);
const exampleCycle = "00000000-0000-4000-8000-000000000000";
let noticeCount = 0;
globalThis.fetch = async (input, init) => {
  const req = new Request(input, init);
  if (req.url === account) return balance();
  const body = await req.json();
  if (req.url === root + "/rest/v1/rpc/reserve_direct_email") return Response.json(grantDirect);
  if (req.url === root + "/rest/v1/rpc/consume_dispatch_ticket") return Response.json(tickets.delete(body.p_digest));
  assert.equal(req.url, "https://api.brevo.com/v3/smtp/email");
  assert.deepEqual(body.to, [{email:sender}]);
  assert.ok(body.subject.startsWith("[Grantbase staging test] "));
  for (const part of [body.htmlContent, body.textContent]) {
    assert.ok(part.includes("This award is fictional"));
    assert.ok(part.includes("one-time staging check"));
    assert.ok(!part.includes("grantbase.ng"));
  }
  noticeCount++;
  return Response.json({messageId:"test-only"}, {status:201});
};
const sendNotice = (value:string, mode:string) => serveHandler(new Request(
  root + "/functions/v1/dispatcher?reminder=" + mode + "&cycle=" + exampleCycle,
  {method:"POST",headers:{Authorization:"Bearer " + value},body:JSON.stringify({recipient:"unrelated@example.invalid"})}
));
for (const mode of ["cycle_corrected","cycle_withdrawn"]) {
  const value = (mode === "cycle_corrected" ? "b" : "c").repeat(64);
  tickets.add("reminder:" + await hash([await hash(value), mode, exampleCycle, sender].join(":")));
  assert.equal((await sendNotice(value,"live")).status,403);
  assert.equal((await check(value,mode)).status,403);
  assert.equal((await sendNotice(value,mode)).status,200);
  assert.equal((await sendNotice(value,mode)).status,403);
}
assert.equal(noticeCount,2);
console.log("PASS: isolated correction and withdrawal previews, template binding, real-cycle rejection and replay");

// The signed relay replaces the watchdog's direct provider call. SQL tests
// exercise signature validation. This sink checks the relay's send boundary.
const alert = {
  source: "grantbase-staging-watchdog", id: "grantbase-staging-watchdog-test-fixture1",
  event: "test", checkedAt: new Date().toISOString(), checks: {},
};
const relay = () => serveHandler(new Request(root + "/functions/v1/dispatcher?alert=watchdog", {
  method: "POST", body: JSON.stringify(alert), headers: {
    "X-Watchdog-Timestamp": String(Math.floor(Date.now()/1000)), "X-Watchdog-Signature": "0".repeat(64),
  },
}));
let relayState = "denied", charges = 0, mailed = 0;
globalThis.fetch = async (input, init) => {
  const req = new Request(input, init);
  if (req.url === account) return balance();
  const body = await req.json();
  if (req.url.endsWith("/reserve_staging_alert")) return Response.json(relayState);
  if (req.url.endsWith("/reserve_direct_email")) {
    charges++;
    assert.deepEqual(body, { p_daily_cap: 275, p_credits: 298 });
    return Response.json(grantDirect);
  }
  if (req.url.endsWith("/complete_staging_alert")) {
    assert.deepEqual(body, { p_id: alert.id });
    relayState = "accepted";
    return Response.json(true);
  }
  mailed++;
  assert.equal(req.url, "https://api.brevo.com/v3/smtp/email");
  assert.deepEqual(body.to, [{email:sender}]);
  assert.equal(body.subject, "[GrantBase] Watchdog delivery test");
  assert.ok(body.htmlContent.includes("https://grantbase-staging.pages.dev/email/grantbase.png"));
  assert.match(body.headers.idempotencyKey, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  return Response.json({code:"duplicate_parameter"}, {status:400});
};
assert.equal((await relay()).status,403);
assert.equal(charges,0);
relayState = "send";
grantDirect = false;
assert.equal((await relay()).status,503);
assert.equal(mailed,0);
grantDirect = true;
assert.equal((await relay()).status,200);
assert.equal(relayState,"accepted");
assert.equal((await relay()).status,200);
assert.equal(charges,2);
assert.equal(mailed,1);
console.log("PASS: signed relay rejects unauthorized mail, reserves quota, handles provider dedupe and replay");

let proof = false, checked = 0, purpose = "", backlog = 0;
const inspected: string[] = [];
globalThis.fetch = async(input, init) => {
  const req = new Request(input, init);
  if (req.url.endsWith("/consume_dispatch_ticket")) {
    purpose = (await req.json()).p_digest;
    return Response.json(proof);
  }
  if (req.url.endsWith("/pending_versions")) {
    checked++;
    if (backlog) return Response.json(Array.from({length:backlog},(_,i)=>({
      version_id:i+1, programme_slug:"queued/"+(i+1), snapshot_hash:"a".repeat(64)
    })));
    return Response.json([{ version_id:7, programme_slug:"test/123", snapshot_hash:"a".repeat(64) }]);
  }
  if (req.url.startsWith("https://grantbase-staging.pages.dev/p/queued/")) {
    inspected.push(new URL(req.url).pathname);
    return new Response("stale build");
  }
  if (req.url.startsWith("https://grantbase-staging.pages.dev/p/test/123?")) return new Response("stale build");
  throw Error("unexpected request");
};
const verify = () => serveHandler(new Request("https://test.local/?release=check", {
  method:"POST", headers:{ Authorization:"Bearer " + "c".repeat(64) }
}));
assert.equal((await verify()).status,403);
assert.match(purpose,/^release:[0-9a-f]{64}$/);
assert.equal(checked,0);
proof = true;
const failed = await verify();
assert.equal(failed.status,503);
assert.deepEqual(await failed.json(), {checked:1,code:3});
assert.equal(checked,1);
backlog=12;
assert.equal((await verify()).status,503);
assert.equal(new Set(inspected).size,5);
assert.equal(inspected[0],"/p/queued/12");
// A 300-second gap used to advance 80 positions, leaving the same four
// older pages unobserved for a stable nine-version queue.
backlog=9;
const realNow = Date.now;
try {
  for (const interval of [15000,300000]) {
    inspected.length=0;
    for (const elapsed of [0,interval]) {
      Date.now=()=>120000+elapsed;
      assert.equal((await verify()).status,503);
      assert.equal(inspected.at(-5),"/p/queued/9");
    }
    assert.equal(inspected.length,10);
    assert.equal(new Set(inspected).size,9,"backlog starvation at "+interval+" ms");
  }
} finally { Date.now=realNow; }
console.log("PASS: scoped release probes reject stale HTML and rotate at both polling intervals");

Deno.env.set("STAGING_PAGES_HOOK",hook);
Deno.env.set("STAGING_ENABLE_EMAIL","true");
let fastClaim:number|null=null, fastCalls=0, fastProof=false;
const fastRequests:string[]=[];
globalThis.fetch = async(input,init)=>{
  const request = new Request(input,init);
  fastRequests.push(request.url);
  if (request.url.endsWith("/consume_dispatch_ticket")) {
    assert.match((await request.json()).p_digest,/^intake-build:[0-9a-f]{64}$/);
    const accepted=fastProof;fastProof=false;
    return Response.json(accepted);
  }
  if (request.url.endsWith("/claim_telegram_build")) return Response.json(fastClaim);
  if (request.url===hook) {
    assert.equal(request.method,"POST");
    assert.equal(request.redirect,"error");
    fastCalls++;
    return new Response("",{status:buildStatus});
  }
  if (request.url.endsWith("/outbox_complete")) {
    const body=await request.json();
    assert.deepEqual(body,{p_id:fastClaim,p_ok:buildStatus===200,p_error:buildStatus===200?null:"pages 503"});
    return Response.json(body.p_ok?"sent":"retry");
  }
  throw Error("unexpected call during scoped build");
};
const fast = (suffix="")=>serveHandler(new Request("https://test.local/?release=build"+suffix,{
  method:"POST",headers:{Authorization:"Bearer "+"a".repeat(64)}
}));
assert.equal((await fast("&digest=sandbox")).status,404);
assert.equal((await fast()).status,403);
fastProof=true;
assert.deepEqual(await (await fast()).json(),{builds:0,failed:0});
assert.equal(fastCalls,0);
fastClaim=11;
for(const code of [200,503]) {
  fastProof=true;buildStatus=code;fastRequests.length=0;
  assert.equal((await fast()).status,code);
  assert.deepEqual(fastRequests,["consume_dispatch_ticket","claim_telegram_build",hook,"outbox_complete"]
    .map(path=>path===hook?hook:root+"/rest/v1/rpc/"+path));
  assert.equal((await fast()).status,403);
}
assert.equal(fastCalls,2);
Deno.env.set("SUPABASE_URL","https://production.example.org");
assert.equal((await fast()).status,404);
Deno.env.set("SUPABASE_URL",root);
console.log("PASS: isolated staging builds require scoped tickets and a pending claim, without email or production traffic");
