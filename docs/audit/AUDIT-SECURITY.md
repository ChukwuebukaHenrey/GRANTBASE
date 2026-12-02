# Security and privacy audit (G1)

Independent adversarial review of Grantbase at commit `d0acf2f` (branch `ccr-c76c623e-m374yp`). I did not trust the docs or the existing tests. Every CONFIRMED finding was reproduced against a throwaway Postgres 16 database (Supabase test shim plus `db/migrations/0001–0005`), with Node's WHATWG `URL` (the same parsing algorithm browsers use), or with a real `astro build`.

**Reproductions:** `audit/repro/security/`. They are not wired into CI.

```bash
npm ci
PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres bash audit/repro/security/run.sh   # SKIP_SITE_BUILD=1 to skip the Astro build
```

`run.sh` builds `gb_audit_g1_repro` and loads `00_fixtures.sql`: editor1, editor2 (not admin), admin, two members, and one published listing C1 that member 1 saved. It then runs each `secNN_*.sql` inside `BEGIN … ROLLBACK`, followed by `sec02_host_parse.mjs` and `sec08_jsonld_breakout.sh`. Every check prints `VULNERABLE SEC-nn : <what was observed>` or `secure SEC-nn : <the expected secure behaviour held>`. The header of each script states the expected-secure and the observed behaviour.

Severity reflects the real consequence for this product. The main threat is students being sent to scams or paying fees, so anything that gets around the controls on what reaches students, and on where `/go` sends them, ranks high. Editors are a semi-trusted role: docs/04 says "A compromised editor account can publish" and gives editors explicit limits. Findings that let an editor get past those limits are real findings.

## Summary

| ID | Severity | Status | Title |
|---|---|---|---|
| SEC-01 | High | CONFIRMED | An editor can lift a quarantine or a withdrawal and republish without an admin, using a direct `status` update |
| SEC-02 | High | CONFIRMED | The `/go` allowlist and the structural risk score can be bypassed through URL parser differences (`\` and `host:x@evil`), giving an open redirect to any site |
| SEC-03 | Medium | CONFIRMED (latent) | SECURITY DEFINER `app.set_status` / `notify_savers` / `enqueue_build` can be executed by PUBLIC (anon) |
| SEC-04 | Medium | CONFIRMED | One person can quarantine any listing: two reports of any kind, on two days or from two networks |
| SEC-05 | Medium | CONFIRMED | Open redirect after sign-in: the `/auth/callback?next=/%09/evil` filter is bypassed (and login CSRF through `token_hash`) |
| SEC-06 | Medium | CONFIRMED | Every editor can read all recipient emails and raw confirmation tokens in `outbox`, so double opt-in can be forged |
| SEC-07 | Medium | CONFIRMED | An editor can defeat the off-domain (GB031) and four-eyes (GB034) rules through unaudited organisation, evidence and programme edits |
| SEC-08 | Medium | CONFIRMED | Stored HTML injection on `/p/{slug}`: `set:html={JSON.stringify(…)}` lets text break out of `</script>` (meta-refresh redirect) |
| SEC-09 | Low | CONFIRMED | `delete_me` leaves the email address and `member_id` in outbox rows (sending, sent, dead), and a claimed email is still delivered |
| SEC-10 | Low | CONFIRMED | Paths that bypass the snapshot: the calendar feed serves unapproved edits; a save can be repointed to a draft; an editor can INSERT a cycle as `published` |
| SEC-12 | Medium | CONFIRMED | No per-address limit on subscribe: confirmation-email bombing and starvation of P1 (scam warnings, reminders) |
| SEC-16 | Low | CONFIRMED | `/go` writes unbounded, attacker-chosen click rows (any token length; click inflation for sponsors) |
| SEC-19 | Low | CONFIRMED | The consent ledger records `granted=true` before the address is verified, and nothing on confirmation |
| SEC-13 | Low | SUSPECTED | Secrets and bearer tokens sit in URLs (`?key=`, `/cal/{token}`, `/u/{token}`, `?token=`) while Worker observability logs 100 % of requests |
| SEC-14 | Low | SUSPECTED | Dispatcher auth fails open when `DISPATCH_SECRET` is unset (`Bearer undefined`) and is not a constant-time comparison |
| SEC-15 | Low | SUSPECTED | The Paystack webhook does not check currency, campaign id format or the transaction itself; unhandled errors cause 500s and retries |
| SEC-17 | Low | SUSPECTED | Turnstile result is not bound to hostname or action; the rate limiter fails open; a Turnstile outage gives an unhandled 500 |
| SEC-18 | Low | SUSPECTED | CI/CD and headers: actions pinned by tag, deploy not gated on CI, no HSTS |

(SEC-11 was merged into SEC-10. The gap in the numbering is deliberate.)

**Fix first:** SEC-02, SEC-01, SEC-08. These are the three ways a single editor account, whether careless, compromised or malicious, can put a scam in front of students without the admin review the product promises. SEC-04 and SEC-12 come next: they are the cheapest attacks open to the public.

---

## CONFIRMED findings

### SEC-01 · An editor can lift a quarantine or a withdrawal and republish without an admin, using a direct `status` update
- **Severity:** High
- **Requirement:** docs/02 §Core ideas 3 ("Status changes only through functions"); docs/02 publishing table (GB022, GB032: "admin via `reinstate_cycle`"); docs/04 role table (editors cannot "reinstate"); ADR-14 (blocklist for scams).
- **Evidence:**
  - `db/migrations/0002_security.sql:29-38`: `guard_cycle_status` raises GB010 only when `new.status in ('published','withdrawn','quarantined')`. The other states (`draft`, `in_review`, `closed`, `archived`) can be written directly by any staff member through `staff_rw` (`0002:167`).
  - `db/migrations/0003_functions.sql:52,72`: `publish_cycle` checks only the *current* status (`withdrawn`/`archived`, then `quarantined`).
  - `0003:83`: it deletes `edge_blocklist` rows with reason `reports:%`.
  - `0002:107-114`: `v_public_cycle` publishes `closed` cycles.
- **Reproduction:** `sec01_status_guard_bypass.sql`, run as editor2 (not an admin):
  - `update cycle set status='draft'` on a quarantined cycle is accepted. `publish_cycle` then succeeds, and `go_resolve` returns `blocklisted=false`.
  - A withdrawn ("suspected scam") cycle set to `closed` reappears in `v_public_cycle`.
  - A withdrawn cycle set to `draft` can be republished by the editor.
  - Every step printed `VULNERABLE`.
- **Root cause:** the trigger is a deny-list of target states, not a transition table. The publish function trusts a status that the caller can rewrite.
- **Impact:**
  - User: a listing that two people reported, or that staff withdrew as a scam, goes back live, and `/go` sends students to it.
  - Technical: the only admin-gated recovery path (`reinstate_cycle`) is pointless, and the audit shows a plain UPDATE with no reason.
  - Commercial: the trust promise ("verified") breaks on the incident path where it matters most.
- **Fixes:**
  1. **(Recommended)** Replace the trigger with an explicit transition matrix. Outside `app.via_rpc` the only allowed editor transitions are `draft↔in_review`. Everything else (`published→closed`, `quarantined→*`, `withdrawn→*`, `→archived`) only through functions. Also run the trigger on INSERT and require `status in ('draft','in_review')` (this closes SEC-10c).
  2. Remove `status` from the editor's column-level UPDATE grant (`grant update (…all other columns…) on cycle`), so status changes go only through definer functions.
  3. In addition: `publish_cycle` refuses while any open report or any `edge_blocklist` row exists, unless the caller is admin.
- **Acceptance test:** as an editor, every UPDATE of `cycle.status` from `quarantined`, `withdrawn` or `published` raises GB010. An INSERT with a status other than draft or in_review raises. `sec01` prints only `secure`.
- **Residual risk:** an admin can still republish. That is intended, and it is audited through `reinstate_cycle`.

### SEC-02 · `/go` allowlist and structural risk bypass through URL parser differences
- **Severity:** High
- **Requirement:** docs/01 "redirect without a database answer — never"; the GB031 off-domain rule; the structural floor (+25 off-domain, +20 shortener); `/go` only to the organisation's domain.
- **Evidence:**
  - `db/migrations/0002_security.sql:14-15`: `url_host = lower(substring(u from '^https://([^/:?#]+)'))`.
  - `0002:16-19`: `host_allowed`, called from `0002:52-57` (`structural_risk`), `0003:67-70` (GB031) and `0003:181` (go_resolve).
  - The DB check is only `apply_url ~ '^https://'` (`0001:79`).
  - The Worker copies the URL straight into `Location` (`apps/worker/src/index.ts:106`) and never re-parses it.
- **Observed** (`sec02_go_allowlist_bypass.sql`, `sec02_host_parse.mjs`):

  | Apply link | SQL host | `host_allowed` | Browser host |
  |---|---|---|---|
  | `https://evil.example\.example.org/pay-fee` | `evil.example\.example.org` | true | `evil.example` |
  | `https://example.org:x@evil.example/pay-fee` | `example.org` | true | `evil.example` |

  - editor2 published both without an admin.
  - `structural_risk` was 0 for a link that really points to `bit.ly` (expected at least 45).
  - `go_resolve` returned `allowed=true, status=published`, so the Worker answers 302 to `evil.example`.
  - The admin form (`type=url pattern="https://.*"`) accepts both strings.
- **Root cause:** a home-grown regex host extractor that disagrees with the WHATWG parser browsers use. Backslash is treated as `/` for special schemes; userinfo is ignored.
- **Impact:**
  - User: students are sent from a `grantbase.ng/go/…` link (in emails, WhatsApp and the site) to an attacker's page that asks for a "processing fee". This is the product's core harm.
  - Technical: it defeats GB031, the structural floor and the shortener detection all at once.
  - Commercial: reputational damage, and a probable takedown or blocklisting of the domain by email providers.
- **Fixes:**
  1. **(Recommended)** Validate links with a real URL parser at write time, and allow only canonical links:
     - reject `\`, `@`, any userinfo, any port, control or whitespace characters, `%` in the host, and a trailing dot;
     - store the result of the canonicalisation (`URL.href`) from the admin console, and in SQL add a strict check such as `^https://[a-z0-9.-]+(/[^\s\\]*)?$` on `official_url`, `apply_url`, `allowed_domains` and evidence `url`.
  2. In the Worker, re-parse `state.url` with `new URL()` before redirecting. Redirect only if `protocol==='https:'`, there is no username or password, the port is empty, and `hostname` matches the allowlist it gets back from the DB (return the domain list, not a boolean). Otherwise show the interstitial.
  3. Make `url_host` strict: `^https://([a-z0-9.-]+)(?:[/?#]|$)`, with a null result meaning "not allowed".
  - Do all three. Options 1 and 2 are defence in depth.
- **Acceptance test:** for each string in `sec02_host_parse.mjs`, `host_allowed` is false or the insert is rejected. A Worker unit test where go_resolve returns a URL with userinfo or a backslash produces the interstitial or blocked page, never a 302. `publish_cycle` raises GB031 for both repro URLs.
- **Residual risk:** IDN homographs inside `allowed_domains` that an admin sets. Show the punycode form in the console.

### SEC-03 · SECURITY DEFINER helpers in `app` can be executed by PUBLIC
- **Severity:** Medium. Latent today; Critical if it becomes reachable.
- **Requirement:** docs/02 "Internal (`app` schema)"; docs/01 "call service functions (they are not granted; T16)".
- **Evidence:**
  - `0002:127-129` revokes EXECUTE on `app` functions that exist at that point.
  - `0003:10-42` then creates `app.site_origin`, `app.sha256_hex`, `app.enqueue_build`, `app.notify_savers` and `app.set_status`, which get Postgres' default `EXECUTE TO PUBLIC`.
  - `0003:494` revokes only in schema `public`. `0002:128` grants USAGE on `app` to anon and authenticated.
  - `pg_proc.proacl` shows `=X/postgres` for all five.
- **Reproduction:** `sec03_app_function_grants.sql`, as `anon`:
  - `app.set_status(<draft>, 'published')` succeeds. A draft with no evidence and an off-domain link becomes `published`, because the function sets `app.via_rpc` and the guard passes.
  - `app.notify_savers(C1, 'withdrawn', …)` queues a forged "Removed: … do not pay anyone" P1 email to savers.
- **Reachability:** PostgREST serves only the exposed schemas (by default `public`; `app` is not listed). There is no remote exploit today. The defect becomes exploitable if `app` is ever added to the exposed schemas, through any future public function using dynamic SQL, or by a direct-connection role. The existing test T16 only checks schema `public`. The shim also does not model Supabase's `ALTER DEFAULT PRIVILEGES … GRANT ALL ON FUNCTIONS TO anon, authenticated` on `public`, so a future migration that forgets a revoke would pass CI but expose the function on Supabase.
- **Fixes:**
  1. **(Recommended)** Add a migration with `revoke execute on all functions in schema app from public, anon, authenticated;`, then re-grant only `is_staff`, `is_admin`, `cycle_is_public`, `all_iso2`, `url_host` and `host_allowed`. Also run `alter default privileges in schema app revoke execute on functions from public;`.
  2. Add a CI test that lists every function in `public` and `app` executable by anon or authenticated and compares it with an allowlist.
  3. Extend the shim to apply Supabase's default privileges, so tests see what production sees.
- **Acceptance test:** `has_function_privilege('anon', 'app.set_status(uuid,text)', 'execute')` is false. The allowlist test fails if a new function is exposed.
- **Residual risk:** none once the grant allowlist test exists.

### SEC-04 · One actor can quarantine any listing
- **Severity:** Medium
- **Requirement:** `0003:71` comment and docs/02 GB032 ("two independent scam reports"); docs/03 ("The database enforces the real limits").
- **Evidence:**
  - `0003:195-196` counts `distinct reporter_hash` over all open reports of **any** field (`deadline`, `link`, `other` …).
  - `reporter_hash = ipHash(ip, IP_HASH_SECRET, today())` (`apps/worker/src/index.ts:126`, `packages/platform/src/index.ts:24-26`) rotates every day, so the same person on day 2, or on Wi-Fi and then mobile data, counts as a second reporter.
- **Reproduction:** `sec04_report_quarantine_dos.sql`. A "deadline" report on day 1 and an "other" report on day 2 put C1 in `quarantined`; it is blocked at `/go` and gone from `v_public_cycle`.
- **Impact:**
  - User: real opportunities disappear before their deadlines.
  - Commercial: competitors or trolls can take listings down cheaply (two Turnstile solves); sponsored placements disappear (`v_active_placement` requires `cycle_is_public`); admin workload goes up.
- **Fixes:**
  1. **(Recommended)** Quarantine automatically only on `field='scam'` reports from at least two reporters within a short window (`reporter_hash` per day is fine inside one day). Route other report types to the queue. Quarantine immediately only for listings below a trust threshold (new or medium risk).
  2. Use a longer-lived reporter key (for example a weekly salt, or HMAC of the IP and the cycle) so the same IP on consecutive days is not "independent".
  3. Notify the duty editor immediately; on admin dismissal, auto-restore. Note that SEC-01's fix must keep this path admin-only.
- **Acceptance test:** two `deadline` reports do not quarantine. Two `scam` reports from the same IP on two consecutive days do not quarantine. Two `scam` reports from different IPs on the same day do.
- **Residual risk:** an attacker with many IPs can still trigger quarantine. That is acceptable as a fail-safe if admins are alerted.

### SEC-05 · Open redirect after sign-in (`/auth/callback` `next`), plus login CSRF
- **Severity:** Medium
- **Requirement:** docs/04 flow "redirect to ?next (same-origin paths only)".
- **Evidence:** `apps/site/src/pages/auth/callback.astro:14-15`. The filter is `raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\')`, followed by `location.replace(next)` at `:26`. Browsers strip TAB, LF and CR from URLs, so `"/\t/evil.example"` becomes `//evil.example`.
- **Reproduction:** `sec02_host_parse.mjs` (SEC-05 lines). `?next=/%09/evil.example/login`, `/%0A/…` and `/%0D/…` pass the filter, and `new URL(next, origin)` resolves to `https://evil.example/…`.
- **Attack:**
  - The magic-link template hard-codes `next=/saved` (`emails/supabase-magic-link.html`). The practical vector is therefore a crafted callback link: `https://grantbase.ng/auth/callback?token_hash=<attacker's own valid token_hash>&type=email&next=/%09/evil.example`.
  - The victim sees a genuine Grantbase page and taps "Sign me in". They are signed into the *attacker's* account (login CSRF; anything they save is visible to the attacker), then bounced to a look-alike "confirm your email or BVN" page.
  - The login-CSRF half is reasoned, not run against Supabase (SUSPECTED); the redirect half is CONFIRMED.
- **Fixes:**
  1. **(Recommended)** Resolve and compare origins: `const u = new URL(raw, location.origin); next = u.origin === location.origin ? u.pathname + u.search + u.hash : '/saved'`. Better still, accept only a fixed allowlist (`/saved`, `/account`, `/admin`, `/p/…`).
  2. Against login CSRF, prefer PKCE links in the same browser where possible. On the confirm screen, show the email address being signed in ("Sign in as a…@…?"); `verifyOtp` does not reveal it beforehand, so put the masked address in the template URL.
- **Acceptance test:** a unit test over the filter for `/%09/x`, `/%0a/x`, `/\x`, `//x` and `https://x` always yields a same-origin path.
- **Residual risk:** none for the redirect. Login CSRF is reduced but inherent to `token_hash` links.

### SEC-06 · Editors can read every recipient email address and raw confirmation token in `outbox`
- **Severity:** Medium (privacy and integrity)
- **Requirement:**
  - docs/02 access matrix: consent, subscriber and suppression are "service only".
  - docs/legal/privacy.md:75: "access is limited to named staff".
  - NDPA data minimisation.
  - The integrity of double opt-in evidence.
- **Evidence:**
  - `0002:145` + `0002:180`: `staff_read on outbox` (any editor).
  - `0003:236-239`: the raw confirmation token is stored in `payload.token` until it is sent; `outbox_complete` removes it only on success (`0003:309-312`), so `dead` rows keep it for 30 days.
  - `0002:179`: `click` (ip_hash, token, member_id) is also readable by any staff.
- **Reproduction:** `sec06_staff_reads_pii_and_tokens.sql`. editor1 reads `m1@example.test` and `victim@example.test` and the raw token `AAAA…`. `subscribe_confirm(<that token>)` then returns `active`, so a subscription is activated without the address owner.
- **Impact:**
  - A compromised or curious editor exports the whole mailing list (every reminder and digest row is addressed to someone).
  - Consent evidence can be forged, which is a regulatory risk under the NDPA.
  - The admin UI never needs these columns.
- **Fixes:**
  1. **(Recommended)** Drop `staff_read` on `outbox` and `click`. Give staff `security definer` views or functions with aggregates only (status counts, dead-letter ids, template, last_error), restricted to admins.
  2. Never store raw tokens in the outbox. Derive the confirmation token at send time, as is already done for unsubscribe: an HMAC of `subscriber.id` with a secret only the dispatcher holds, which the DB verifies by hash.
  3. Purge `payload.token` on `dead` and `skipped` too (`skipped` already is).
- **Acceptance test:** as an editor, `select recipient, payload from outbox` raises `insufficient_privilege` or returns no rows. No outbox row ever contains a 22-character token.
- **Residual risk:** admins with SQL access still see the data. Keep that to named people and log it.

### SEC-07 · An editor can defeat the off-domain (GB031) and four-eyes (GB034) rules
- **Severity:** Medium
- **Requirement:** docs/04 role table (editors cannot publish off-domain); docs/02 GB031 and GB034 (four-eyes for risk 20–39).
- **Evidence:**
  - `0002:165`: `staff_rw` on `organisation` lets an editor change `official_domain`, the domain `host_allowed` trusts (`0003:67-70`).
  - `0003:61-65`: GB034 looks only at `admin_event`, which only the `cycle` trigger writes (`0002:59-70`). Edits to `cycle_evidence`, `programme`, `organisation` and `eligibility_spec`, all of which are in the snapshot (`0002:85-103`), leave no trace.
- **Reproduction:** `sec07_editor_control_bypass.sql`.
  - (a) Control: an off-domain publish is refused. The editor then sets `organisation.official_domain='evil.example'` and the same publish succeeds; no audit row is written.
  - (b) editor2 publishes a risk-25 listing. editor1 then rewrites the evidence quote and the programme summary ("pay the processing fee") and publishes alone: GB034 is not raised. Control: an edit to the cycle row is caught.
  - Related: guard_risk can be bypassed by re-creating the cycle with risk 0, because INSERT is not guarded.
- **Fixes:**
  1. **(Recommended)** Make `organisation.official_domain` (and `verified_at`) admin-only: a column-level grant plus a policy or trigger that raises GB020 for non-admins.
  2. Attach `app.audit_cycle`-style audit triggers to `programme`, `cycle_evidence`, `eligibility_spec` and `organisation`, keyed to every affected cycle. Make GB034 look at those rows, or better, at the `actor` of the last change to any field in the snapshot.
  3. Alternatively, compute four-eyes from the snapshot diff: anyone who authored a change to the content being approved cannot approve it.
- **Acceptance test:** both scenarios in `sec07` raise GB020, GB031 or GB034.
- **Residual risk:** collusion between two editors (accepted by design).

### SEC-08 · Stored HTML injection on `/p/{slug}` through `set:html={JSON.stringify(…)}`
- **Severity:** Medium
- **Requirement:** "render unapproved data — never"; safe rendering of third-party text (the comment at `admin/index.astro:89`); the CSP in docs/09.
- **Evidence:**
  - `apps/site/src/pages/p/[slug].astro:18`: JSON-LD containing `name`, `summary` and `org_name`.
  - `apps/site/src/pages/p/[slug].astro:85`: `gb-eligibility` containing `eligibility.rule`, which is free-form JSON.
  - `JSON.stringify` does not escape `<`, so `</script>` ends the element.
- **Reproduction:** `sec08_jsonld_breakout.sh` runs a real `astro build` against a crafted catalogue. The built page contains a live `<meta http-equiv=refresh content=0;url=https://evil.example/pay>` in `<head>` and a live `<img onerror>`.
- **CSP mitigation (checked):** `_headers` CSP `script-src 'self' …` blocks the inline `<script>` and the event handlers. All of Astro's own scripts are external (`grep` found 0 inline module scripts), so the CSP holds. The CSP does **not** restrict navigation (meta refresh), injected links, fake "pay here" content, or CSS (`style-src 'unsafe-inline'`).
- **Who can trigger it:** any editor (the summary is up to 600 characters, the name up to 160, the eligibility rule is unlimited JSON), or text an editor pastes from a scam page or submission. It reaches every visitor of the page and Pagefind's index.
- **Fixes:**
  1. **(Recommended)** Serialise with escaping: `JSON.stringify(x).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029')`. Put it in a shared `safeJson()` helper used by both blocks.
  2. Add a `checkCatalogue` rule that rejects `<` in `summary`, `programme_name` and `org_name`, and a DB check constraint on `programme.summary` and `name`.
- **Acceptance test:** `sec08` prints `secure`. The built HTML for a payload containing `</script>` contains `\u003c/script` and no new elements.
- **Residual risk:** low once escaped.

### SEC-09 · `delete_me` leaves email addresses and member ids, and an in-flight email is still sent
- **Severity:** Low
- **Requirement:** docs/02 §Retention "delete_me removes it immediately"; privacy.md:13 "It happens immediately"; NDPA erasure. (privacy.md:58 does state that outbox logs are kept 30 days after sending.)
- **Evidence:** `0003:486-487` nulls `recipient` and `payload` only for `status in ('pending','failed')`. The `failed` status is never produced (`outbox_complete` uses `pending` and `dead`). `sending`, `sent`, `dead` and `skipped` rows keep `recipient` and `member_id` until `retention_purge` (30 days).
- **Reproduction:** `sec09_delete_me_propagation.sql`. After `delete_me`, three rows (`sending`, `sent`, `dead`) still hold `m1@example.test` and the member id. The claimed reminder will still be sent and marked `sent`.
- **Fixes:**
  1. **(Recommended)** In `delete_me`, set `recipient = null, payload = '{}'` for **all** of the member's rows, and `status='skipped'` for `pending` and `sending`. In `outbox_complete`, do not resurrect a row whose recipient is null.
  2. Also pseudonymise `member_id` in sent rows (set it to null).
  3. Fix the docs if 30-day logs are intended: say "within 30 days" for send logs.
- **Acceptance test:** after `delete_me`, `select count(*) from outbox where recipient = <email> or member_id = <id>` returns 0.
- **Residual risk:** consent rows keep `subject_id`. This is documented and pending legal review (docs/legal). Supabase Auth audit logs are outside this code.

### SEC-10 · Paths that bypass the approved snapshot, and save-policy gaps
- **Severity:** Low
- **Requirement:** docs/02 §Core ideas 2; T04d and T19 ("unpublished edits stay private"); save "insert only for published cycles".
- **Evidence and reproduction** (`sec10_snapshot_bypass_paths.sql`):
  - (a) `calendar_feed` (`0003:405-412`) reads the live `programme.name` and `cycle.deadline_at`. An unpublished edit ("UNAPPROVED DRAFT NAME", deadline moved to +2 days) shows up in members' calendars at once, while the control (`email_context`) uses the snapshot.
  - (b) The `self_update` policy on `save` (`0002:187`) lacks `cycle_is_public()`. A member repointed a save to a draft cycle; the foreign key acts as an existence oracle for any UUID.
  - (c) `cycle_guard` is `before update` only (`0002:38`). An editor INSERTed a cycle with `status='published'` and no evidence, snapshot or risk check; `cycle_is_public()` is then true (it can be saved, and `plan_reminders` and `calendar_feed` treat it as live).
- **Fixes:**
  1. **(Recommended)** `calendar_feed` joins `v_public_cycle` (the snapshot) instead of the live tables.
  2. Add `and app.cycle_is_public(cycle_id)` to the `with check` of `self_update`, or grant UPDATE on `save(remind_days)` only.
  3. Fire the status guard on INSERT (see SEC-01 option 1). `cycle_is_public` should require a `publication_version` to exist.
- **Acceptance test:** all lines of `sec10` print `secure`.
- **Residual risk:** none.

### SEC-12 · No per-address limit on subscribe: email bombing and starvation of urgent mail
- **Severity:** Medium
- **Requirement:** docs/03 "Rate limits … never a security boundary. The database enforces the real limits"; docs/07 P0/P1 reserve.
- **Evidence:**
  - `0003:218-241`: every call inserts a new P0 row; the dedupe key includes the new token hash, so nothing is ever deduplicated.
  - `0003:273-303`: P0 rows are claimed first and may use the whole remaining cap. The only limits are Turnstile and an approximate 10/min per-IP Workers limit (`apps/worker/src/index.ts:116-119`).
- **Reproduction:** `sec12_subscribe_flood.sql`. Fifty requests produced 50 P0 confirmation emails to one victim. With 300 forged P0s and a cap of 300, the P1 deadline reminder was not claimed (`P0=300, P1=0`).
- **Impact:**
  - The victim is mail-bombed from grantbase.ng.
  - Brevo reputation and complaints rise (suppression can then hit legitimate users).
  - Withdrawn-scam warnings and deadline reminders stop for the day.
  - Turnstile-solving services make this cheap.
- **Fixes:**
  1. **(Recommended)** In `subscribe_request`, if a confirmation for this subscriber is pending and was created less than 24 h ago, do not enqueue another (dedupe key `confirm:<subscriber id>:<yyyy-mm-dd>`), and cap confirmation mails per address per week. Return the same 202.
  2. Add a global daily P0 quota for confirmation emails (`consume_quota('confirm_mail', N)`), separate from the P1 reserve; P1 keeps its own guaranteed reserve.
  3. Claim P1 (safety mail) ahead of bulk P0 confirmations, or split the reserve per priority.
- **Acceptance test:** 50 requests for one address produce at most 1 P0 row per 24 h. A P1 row is still claimed when 1000 P0 confirmation rows are pending.
- **Residual risk:** distributed abuse across many addresses is bounded by the global quota.

### SEC-16 · `/go` writes unbounded click rows from attacker input
- **Severity:** Low
- **Evidence:** `apps/worker/src/index.ts:90-97`: `t` is passed straight through with no length or format check, and `/go` has no rate limit. `0003:177-178` inserts a row on every request. The burst filter (`0003:173-176`) is per `ip_hash`, per cycle, per 10 s.
- **Reproduction:** `sec16_go_click_logging.sql`. An 8,000-character token was stored. Two hundred requests from rotating IP hashes became 200 unfiltered "human" clicks.
- **Impact:** storage growth (a cost and DoS vector) and manipulation of sponsor click reports (a commercial and trust risk).
- **Fixes:**
  1. **(Recommended)** Validate `t` against `^[A-Za-z0-9_-]{22}$` (otherwise null) and `s` against a short allowlist. Apply the Workers rate-limit binding to `/go` per IP; it can stay approximate.
  2. Report sponsor clicks only after anomaly checks (unique `ip_hash` per day, ASN data from CF).
- **Acceptance test:** go_resolve and the Worker reject or store null for a non-conforming token. A load test shows a bounded number of rows per IP per minute.

### SEC-19 · Consent ledger records consent before verification
- **Severity:** Low (evidence quality under the NDPA)
- **Evidence:** `0003:231-234` inserts `granted=true` consent rows on every subscribe *request*, for an address nobody has proven they own. `subscribe_confirm` (`0003:243-249`) writes no consent row, so the ledger cannot show when double opt-in completed. Shown in `sec12` (50 `granted=true` rows for an unconfirmed address).
- **Fixes:**
  1. **(Recommended)** Record the request with `granted=false` (pending), or not at all. Insert `granted=true, source='double_opt_in'` inside `subscribe_confirm`, carrying the request's `text_version` and `ip_hash`.
  2. Deduplicate identical pending requests.
- **Acceptance test:** an unconfirmed address has no `granted=true` row; a confirmed one has exactly one, timestamped at confirmation.

---

## SUSPECTED findings (reasoned from code and config; not executed against live services)

### SEC-13 · Secrets and bearer tokens in URLs, with request logging at 100 %
- **Severity:** Low
- **Evidence:**
  - `apps/worker/wrangler.toml` `[observability] enabled = true, head_sampling_rate = 1`.
  - The email webhook secret is in the query string (`index.ts:202`).
  - Calendar tokens (`/cal/{token}.ics`), unsubscribe tokens (`/u/{token}`) and confirmation tokens (`/confirm?token=`) are path or query bearer tokens.
  - Workers Logs and Cloudflare analytics record request URLs. Anyone with dashboard access, or a log export, could then suppress any address (webhook key), read a member's saved list (calendar), or unsubscribe people.
  - docs/03 says "The Worker never logs IPs or emails"; tokens are not covered.
- **Fixes:**
  1. **(Recommended)** Move the webhook secret to a header or an HMAC signature if Brevo supports it; otherwise rotate it often.
  2. Configure Logpush and observability with URL redaction (strip the query and redact `/cal/`, `/u/` paths), or lower sampling for those routes.
  3. Document tokens-in-logs in the secrets runbook.
- **Acceptance test:** the observed log record for `/cal/<t>.ics` does not contain `<t>`.

### SEC-14 · Dispatcher authorisation
- **Severity:** Low
- **Evidence:** `supabase/functions/dispatcher/index.ts:142` compares `req.headers.get('Authorization') !== \`Bearer ${Deno.env.get('DISPATCH_SECRET')}\``.
  - If the secret is unset, the expected value is the literal `Bearer undefined` (fails open).
  - The `!==` comparison is not constant-time (low practical risk over the network).
  - Anyone who can reach the function triggers sends and GitHub builds; this is idempotent but costs quota and rebuilds.
  - It also depends on `verify_jwt` being disabled for this function, which is not documented.
- **Fix:** refuse to start if the secret is missing or shorter than 32 characters; use a constant-time comparison; document `verify_jwt=false` and why.
- **Acceptance test:** the function returns 500 or 403 with the env var missing.

### SEC-15 · Paystack webhook robustness
- **Severity:** Low
- **Sound:** the HMAC-SHA512 over the **raw** body is verified with `crypto.subtle.verify`, which is constant-time (`index.ts:187-198`, `229-234`).
- **Gaps:**
  - `data.currency` is not checked (`amount/100` is assumed to be NGN). A charge in another currency that Paystack settles for the account could activate a campaign underpriced.
  - `metadata.campaign_id` is not validated as a UUID: a cast error becomes an unhandled 500, and Paystack retries.
  - `record_payment` errors are not caught.
  - The transaction is not re-verified via the `GET /transaction/verify/:reference` API.
- **Fix:** require `currency==='NGN'`, validate the UUID (store the payment and return 200 when it is unknown), wrap the RPC call, and optionally verify against the Paystack API before activating.
- **Acceptance test:** Worker tests with `currency: 'USD'` and a bad `campaign_id` return 200 and do not activate.

### SEC-17 · Turnstile and rate-limit handling
- **Severity:** Low
- **Evidence:**
  - `verifyTurnstile` (`index.ts:56-62`) ignores `hostname` and `action`, so a token minted on any site that uses the same sitekey is accepted.
  - A network error from siteverify throws outside the `try` and returns 500.
  - `rateLimited` returns false when the binding is absent (fails open), and `wrangler.toml` has a placeholder `namespace_id = "1001"`.
- **Fix:** check `hostname ∈ {grantbase.ng, staging…}` and `action` per form, catch errors and return `challenge_failed`, and fail closed (or alert) when the binding is missing in production.

### SEC-18 · CI/CD, supply chain and headers
- **Severity:** Low
- **Evidence:**
  - `.github/workflows/*.yml` use `actions/checkout@v4` and `setup-node@v4` by tag (acknowledged in comments).
  - `deploy.yml` runs on push to `main` with no dependency on `ci.yml`, so a red main still deploys the Worker.
  - Neither `_headers` nor the Worker sets `Strict-Transport-Security` (it may be set in the Cloudflare dashboard; unverified).
- **Sound:**
  - `permissions: contents: read`.
  - No `${{ github.event.* }}` is interpolated into `run:` (`client_payload.reason` is unused), so there is no injection.
  - Secrets are scoped to steps.
  - `wrangler` is in the lockfile (`npx wrangler` resolves locally).
  - `npm ci` is used.
- **Fix:** pin by SHA (with Dependabot for actions), add `needs:` or a `workflow_run` gate on CI, and add HSTS (`max-age=31536000; includeSubDomains`) in `_headers` and the Worker headers.

---

## Checked and found SOUND

Shown by `sec00_sound_controls.sql` (all lines `secure`) unless noted.

- **Cross-member isolation:** a member sees only their own `save`, `member`, `calendar_token` and `profile` rows. They cannot insert or update saves or profiles for others, and cannot move a save to another member (`with check member_id = auth.uid()`).
- **Escalation:** no INSERT or UPDATE grant on `staff`. Editors see only their own staff row. Editors cannot read `payment`, create campaigns or placements, or lower `risk_score` (GB033).
- **Service functions:** every service RPC in `public` (go_resolve, subscribe, record_payment, outbox_*, calendar_feed, email_context, retention_purge …) is not executable by anon or authenticated. The member and staff functions check `auth.uid()` or `is_staff()` internally.
- **Consent ledger, subscriber, suppression, quota, event:** RLS is on with no policies and no grants for anon or authenticated, so members read zero rows.
- **Views:** `v_public_cycle` exposes only the approved snapshot plus status and version (no risk_score, approver, checker or content_hash). `v_active_placement` exposes no price, payment or report-token columns. Running with owner rights is intended, and the filters hold (T04, T14).
- **search_path:** every SECURITY DEFINER function pins `search_path = public, pg_temp`. `auth.uid()` is the only identity source, and no function takes a caller-supplied user id.
- **`app.via_rpc`:** a transaction-local GUC. PostgREST callers cannot set arbitrary GUCs, and the definer functions reset it. Exploitable only through SEC-03.
- **Tokens:**
  - `randomToken()` is 128-bit CSPRNG.
  - Confirmation, unsubscribe and calendar tokens are stored as SHA-256 only. Lookups go through the hash index, which is not timing-sensitive in a meaningful way.
  - The unsubscribe token is HMAC(secret, email), 128 bits.
  - `ipHash` is a 96-bit daily HMAC.
  - The email-webhook key comparison is constant-time apart from length (`timingSafeEqual`).
- **Enumeration:** `/api/subscribe` returns an identical 202 for new, active and suppressed addresses. `/u/{token}` GET shows a button, so scanners cannot unsubscribe. `/api/report` reveals only whether a random UUID exists (128-bit, not enumerable).
- **Email templates:** `render()` HTML-escapes `{{var}}`; the `{{{raw}}}` fragments are built from `escapeHtml`'d values. URLs in emails are site-built (`/go/{uuid}`, `/p/{slug}` with a validated slug). Subject and headers go to Brevo as JSON (no header injection). The marketing compliance gate is present.
- **Worker pages:** every interpolation uses `esc()`. The CSP `default-src 'none'` is set. The interstitial link is `https:`-only (DB check), so `javascript:` and `data:` are impossible. `/go` fails closed when the DB is unreachable (the URL is not shown).
- **Static site:** Astro emitted no inline scripts on any page (checked in the built `dist`), so `script-src 'self'` holds. The Pagefind UI is an external file. Islands write DB and user data with `textContent`; the `innerHTML` uses are static strings, numbers, a CHECK-constrained `field`, a UUID, or `esc()`'d values. `/admin`, `/saved` and `/account` are `no-store`. `frame-ancestors 'none'` and `base-uri 'none'` are set.
- **Magic link:** the `token_hash` flow plus a one-tap confirmation protects against scanners. The 18+ declaration is enforced by the DB trigger (it is a self-declaration by design).
- **Paystack:** HMAC-SHA512 over the raw text body, verified before parsing; recording is idempotent by reference.
- **Calendar feed:** `private, no-store`; the token is required in the 22-character format; a revoked token returns nothing (T15d); the feed gives only the title, deadline and site URL (no email address).
- **retention_purge:** pseudonymises clicks at 90 days, deletes them at 13 months, and purges sent, skipped and dead outbox rows at 30 days, as documented (gaps covered in SEC-09).
- **Secrets:** none in the repo (`.env*` ignored, `.env.example` holds placeholders). The service key is only in the Worker, the dispatcher and the verify step. The browser bundle defines only `PUBLIC_*` values (URL, anon key, Turnstile sitekey).

## Not covered / limits

- **Live services:** behaviour of Supabase Auth, PostgREST, pg_graphql, Brevo, Paystack and Cloudflare was not exercised against live services; findings depending on them are SUSPECTED.
- **Supabase default privileges:** checked only by reasoning (SEC-03 residual).
- **Penetration testing:** none of the deployed site was attempted (none exists).
- **Dependency vulnerabilities:** `npm audit` was not run (no network policy for advisories); recommend Dependabot plus `npm audit --omit=dev` in CI.

---

## 0006 source registry (cycle-1 audit of new code, G1b)

- **Scope:** `db/migrations/0006_sources.sql`, `db/test/40_sources.sql` and `docs/13-sources.md` at `aaf5f05` (written by team E1).
- **Reproduction:** `audit/repro/security/sec20_source_registry.sql` and `sec20_source_hosts.mjs`. Both run through `run.sh`, which loads every migration including 0006:

  ```bash
  REPRO_DB=gb_audit_g1b PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres SKIP_SITE_BUILD=1 bash audit/repro/security/run.sh
  ```

| ID | Severity | Status | Title |
|---|---|---|---|
| SEC-20 | Medium | CONFIRMED | The GB037 aggregator-evidence guard can be bypassed through host-matching gaps: a `www`-registered source, a trailing dot, the SEC-02 userinfo and backslash forms, or a port or subdomain on non-aggregator secondaries; the publish-time backstop shares the same matcher |
| SEC-21 | Low | CONFIRMED | An editor can lift GB037 by reclassifying the aggregator as a primary `portal` (docs say "nobody can override it") |
| SEC-22 | Low | CONFIRMED | An editor can register an "aggregator" on a public suffix (`https://edu.ng`), which blocks evidence and every republish for that whole suffix |
| SEC-23 | Low | CONFIRMED | Append-only `source_check.checked_by` (and `source.created_by`, `permission_checked_by`) reference `auth.users` with no ON DELETE, so a former staff member's account cannot be deleted |

### SEC-20 · GB037 can be bypassed through host-matching gaps
- **Severity:** Medium
- **Requirement:** docs/13 §"Aggregators are leads, not evidence": the whole host and its subdomains for aggregators; "anything under the registered URL" for other secondary sources; enforced at evidence write and at publish.
- **Evidence:**
  - `0006_sources.sql:169-176` (`app.is_secondary_url`) matches `app.url_host(s.url) = any(app.host_suffixes(app.url_host(p_url)))`.
  - `host_suffixes` (`:17-19`) yields the host and its *parents* only. So a source registered as `https://www.agg/` covers neither `agg` nor `blog.agg`, and a trailing-dot host `agg.` yields `{agg., …}`.
  - `url_host` is the SEC-02 regex: it stops at `:` (userinfo) and keeps `\`.
  - Non-aggregator secondaries need a case-insensitive *string prefix* of the registered URL, so a port, a missing or different `www`, or `m.` all escape.
  - `cycle_evidence.url` is checked only against `^https://` (`0001:98`), so all of these forms can be stored.
- **Reproduction:** `sec20_source_registry.sql`, as editor1.
  - Controls are refused with GB037: plain host, uppercase, subdomain, `:443`, `www.` host, registered social path.
  - These are accepted: `https://opportunitydesk.example/…` and `https://blog.opportunitydesk.example/…` (source registered as `https://www.opportunitydesk.example/`), `https://scholarsagg.example./…`, `https://example.org:x@scholarsagg.example/…`, `https://scholarsagg.example\.example.org/…`, `https://facebook.com/oppsng/…`, `https://m.facebook.com/oppsng/…` and `https://www.facebook.com:443/oppsng/…`.
  - `publish_cycle` then succeeds, with 8 secondary-source evidence rows (the backstop `guard_publish_evidence`, `:189-197`, uses the same function).
  - `sec20_source_hosts.mjs` shows the browser host for each is the aggregator.
- **Root cause:** a string-suffix comparison on a non-canonical host extracted by a permissive regex, with no canonicalisation of either side. The www-registered case is likely to happen by accident: editors paste the address bar.
- **Impact:** facts sourced from aggregators (which are often stale or copied, and sometimes scam-adjacent) are published as "quoted from the official page"; the provenance promise on `/p/{slug}` breaks.
- **Fixes:**
  1. **(Recommended)** Canonicalise once, in a shared `app.canonical_host(url)` that applies to evidence URLs, source URLs and apply links (and also fixes SEC-02): reject `@`, `\`, whitespace and a trailing dot; strip the port; lowercase. Add strict URL check constraints on `cycle_evidence.url`, as already done for `source.url` (`0006:83`).
  2. Store `source.host` normalised with a leading `www.` stripped, and match aggregators on `canonical evidence host = host or ends with '.' || host`, so `www.agg`, `agg` and `blog.agg` are all covered.
  3. For non-aggregator secondaries, compare the canonical host (ignoring `www.` and `m.`) plus the path prefix, not the raw string prefix.
- **Acceptance test:** every "accepted" URL in `sec20` raises GB037 (or fails the URL check), and the controls still raise.
- **Residual risk:** aggregators not yet in the registry are not caught at all (by design: the registry is opt-in).

### SEC-21 · An editor lifts GB037 by reclassifying the source
- **Severity:** Low (audited, deliberate act)
- **Evidence:** `0006:360` (`staff_rw`) and `0006:368-369` grant editors UPDATE on `kind` and `is_primary`. The constraints only forbid `aggregator` with `is_primary`. docs/13 says "Nobody can override it, admins included."
- **Reproduction:** `sec20` (SEC-21 block). editor2 sets the aggregator to `kind='portal', is_primary=true`, quotes it and publishes. Only `admin_event` records the reclassification.
- **Fixes:**
  1. **(Recommended)** Make `kind`, `is_primary` and `url` admin-only after insert (column grant plus a trigger raising GB020 for non-admins), or allow changes only while no `cycle_evidence` row matches the source.
  2. Alternatively, keep an immutable `was_aggregator` flag and keep blocking such sources.
- **Acceptance test:** an editor's UPDATE of `kind` or `is_primary` on an aggregator raises. An admin's is audited.

### SEC-22 · Aggregator registered on a public suffix blocks a whole suffix
- **Severity:** Low (availability; editor-only)
- **Evidence:**
  - The source URL regex (`0006:83`) accepts `https://edu.ng`.
  - `host_suffixes('unilag.edu.ng')` contains `edu.ng`, so every `*.edu.ng` (and likewise `gov.ng`, `com.ng`, `org.ng`, `co.uk`, …) evidence URL becomes "secondary".
  - Because of the publish backstop, every *re*publish of an existing listing that quotes such a page fails as well. This includes deadline corrections, which are the safety path for savers.
- **Reproduction:** `sec20` (SEC-22 block). An editor inserts the `https://edu.ng` aggregator; publishing a listing that quotes `https://unilag.edu.ng/scholarships` then fails with GB037.
- **Fixes:**
  1. **(Recommended)** Reject sources whose host is a public suffix: keep a small list for the markets served (`ng`, `com.ng`, `edu.ng`, `gov.ng`, `org.ng`, `sch.ng`, `co.uk`, `ac.uk` …), or require at least one label beyond a known suffix.
  2. Make aggregator registration admin-only.
- **Acceptance test:** inserting `https://edu.ng` or `https://gov.ng` raises a check violation.

### SEC-23 · Append-only check log blocks deletion of staff accounts
- **Severity:** Low (privacy / NDPA erasure for former staff)
- **Evidence:** `0006:111` (`source_check.checked_by`), `:100` (`source.created_by`) and `:95` (`permission_checked_by`) all reference `auth.users(id)` with no `ON DELETE` action. `source_check` is append-only (`:164-165`), so the reference can never be nulled.
- **Reproduction:** `sec20` (SEC-23 block). A fresh editor whose only footprint is one `record_source_check` calls `delete_me()`, which fails with a foreign-key violation on `source_check_checked_by_fkey`. The same will happen when an admin deletes the auth user.
- **Context:** `publication_version.approved_by` (0001) has the same property for publishers. Keeping approver identity may be intended as audit evidence, but then it should be a documented, legal-reviewed retention, not an accident.
- **Fixes:**
  1. **(Recommended)** Point staff references at a pseudonymous `public.staff_identity(id)` row that is never deleted: keep the uuid, drop the email on departure.
  2. Alternatively, use `on delete set null` and let the append-only trigger allow exactly that column change.
  3. Record the retention decision in docs/legal.
- **Acceptance test:** deleting a former editor's auth user succeeds, and their check-log rows remain with a pseudonymous or null `checked_by`.

### 0006: checked and found SOUND
Shown in `sec20` (all lines `secure`) and by reading the code.

- **Access:** anon cannot read `source` or `source_check`. Signed-in non-staff see no rows (RLS), cannot insert sources, and get GB020 from `sources_due`, `duplicate_candidates` and `record_source_check`. `duplicate_candidates` exposes draft titles only to staff (acceptable).
- **Append-only log:** `source_check` cannot be written directly by staff (SELECT-only grant). UPDATE, DELETE and TRUNCATE are blocked by trigger, even for the owner. Sources have no DELETE grant.
- **Check bookkeeping:**
  - Editors cannot write `last_checked_at`, `next_check_due`, `created_by`, `created_at` or the permission stamps (column grants, and the trigger overwrites the stamps).
  - `next_check_due` is recomputed on every write: `created_at` if the source was never checked, otherwise `last_checked_at + check_every_days`. A change to the interval is honoured.
  - `record_source_check` locks the row (`for update`), validates the outcome, permission and active flag, and stamps `checked_by` from `auth.uid()`.
- **Functions:** every SECURITY DEFINER function in 0006 pins `search_path = public, pg_temp`, checks `is_staff()` first, and takes no caller identity as an argument. All new `app.*` helpers are revoked from PUBLIC; only `app.title_tokens` is granted to authenticated, which is needed for the GIN index expression and is immutable and harmless. 0006 does **not** fix SEC-03 (`app.set_status` etc. are still PUBLIC).
- **Source URL check** (`:83`): https only, strict hostname charset, so no userinfo, backslash or whitespace in the host; uniqueness is case-insensitive.
- **Existing publish rules unchanged:** `publish_cycle`, `cycle_snapshot` and `v_public_cycle` are untouched. The new `cycle.source_id` is not in the snapshot. The `publication_version` trigger only adds a refusal.

---

## Cycle 2 — R4 (re-verification of R4's corrections, G1c)

- **Scope:** the integration branch at `f69d2f6` (merged into `audit/security`). Changes covered: `packages/platform/src/index.ts` (`safeTarget`, `normaliseHost`, `decideRedirect`), `apps/worker/src/index.ts`, `apps/worker/wrangler.toml`, `supabase/functions/dispatcher/auth.ts` and `scripts/lib.ts` (`checkCatalogue`).
- **Reproduction:** `audit/repro/security/sec30_r4_cycle2.mjs` imports the real product modules (Node ≥ 22.18, no network) and attacks each correction:

  ```bash
  node audit/repro/security/sec30_r4_cycle2.mjs
  ```

  The full suite (`REPRO_DB=gb_audit_g1c bash audit/repro/security/run.sh`) also still runs; it printed 73 `VULNERABLE` lines in this cycle.

| Original | Claim | Verdict | Evidence (sec30) |
|---|---|---|---|
| SEC-02 (Worker side) | `safeTarget` re-parse, `decideRedirect` fails closed | **VERIFIED** (Worker). The finding stays **OPEN** on the DB side (R1). | See the SEC-02 note below |
| SEC-13 | Token redaction; invocation logs off (prod + staging) | **VERIFIED for Worker logs**, with residuals | See the SEC-13 note below |
| SEC-14 | Dispatcher auth: constant-time, unset or weak secret refused | **VERIFIED** | `authorise()` correct in 9/9 cases: unset secret, `Bearer undefined`, short secret, prefix, case, trailing newline, null. `constantTimeEqual` has no data-dependent branch: early vs late mismatch timing differs by about 1 %. The Worker's `timingSafeEqual` refuses an empty secret. |
| SEC-15 | Paystack currency, reference and campaign checks | **VERIFIED** (Worker; the `record_payment` SQL part is with R2) | USD → `ignored:currency`; negative amount → `ignored:amount`; malformed reference → `ignored:reference`; malformed campaign id → recorded with `p_campaign=null` (cannot activate); forged signature → 401 |
| SEC-16 (Worker side) | Click-token bounds | **NOT VERIFIED: not implemented** | `apps/worker/src/index.ts:135` still passes `url.searchParams.get('t')` unchanged. A 5,000-character token reached `go_resolve`. (The register files this under GB-F-021 / R1.) |
| SEC-17 | Turnstile hostname and action; rate limiter fails closed | **VERIFIED**, action binding **PARTIAL** | Foreign hostname → refused. Wrong action → refused. siteverify outage → 503, not an unhandled 500. Missing limiter binding → 503. A token **with no action** is still accepted until `TURNSTILE_REQUIRE_ACTION=1`, and the widgets set no `data-action` yet (GB-F-038, C2). |
| SEC-08 | Build-time catalogue check rejects `<` and `</script` | **MITIGATED, root cause OPEN** | See the SEC-08 note below |

**SEC-02 note.**
- 37 of 37 attack strings are refused or resolve to an approved host: backslash; userinfo; `%2E` and `%2e`; tab and newline; ideographic and fullwidth dots; soft hyphen; zero-width space; Cyrillic homograph and its punycode; IPv4 in decimal, hex and short forms; IPv6 and IPv4-mapped; look-alike suffixes; trailing dot; `:443`; 63-character labels and hosts over 2,000 characters; `http:`, `javascript:` and `data:`; scheme-relative; `#@` and `?@`; `https:\\`; `https:/`; upper-case scheme; leading space; and `partner-portal.com.evil`.
- `Location` now uses the canonical `t.href`.
- When the DB still returns `allowed=true` for the backslash URL, `decideRedirect` → `blocked`.
- Without DB-returned hosts (R1's `go_resolve` not landed), every `/go` fails closed (GB-F-037). This is **expected, not a finding**.
- The SQL side (`url_host`, GB031, structural risk) is unchanged: `sec02_go_allowlist_bypass.sql` still prints `VULNERABLE`, so an editor can still publish such links. They are now merely blocked at `/go`.
- Note: `normaliseHost('org')` accepts a single label, so a single-label `orgDomain` would allow `*.org`. This is safe only while `organisation.official_domain` keeps its DB regex (which requires a dot). Keep that invariant (or reject single labels in `safeTarget`).

**SEC-13 note.**
- `invocation_logs = false` is a valid Wrangler key (confirmed in the Wrangler CLI's config validator) and is set for both production and `env.staging`.
- `handle()` logs only the method, a redacted route and the status. `/u/<t>`, `/cal/<t>.ics`, `/u/<t>/`, `/cal/<t>.ics/x`, `/confirm?token=` and `/webhooks/email?key=` all log without the token or secret.
- **Residuals:**
  1. The legacy `?key=` form of the email webhook is still accepted (status 200). The secret remains in Cloudflare **zone-level** HTTP request logs, Logpush and analytics if the provider is configured that way: move Brevo to the header and then drop `?key=`.
  2. Zone-level logs also hold `/cal/` and `/u/` paths. That is outside Worker config; restrict Logpush fields or enable URL redaction in the zone.
  3. Pages request logs hold `/auth/callback?token_hash=` (Supabase's design; the token is single-use and expires after one hour).

**SEC-08 note.**
- The gate rejects `</script>` in the summary, `</SCRIPT >` in `eligibility.rule`, `<b>` in `org_name` and `<!--<script>` in an evidence quote.
- The real fix (escaping on render, C2) has not landed: `[slug].astro:18,85` still use `set:html={JSON.stringify(…)}`.
- The gate protects only builds that go through `fetch-catalogue.ts`; `sec08_jsonld_breakout.sh` still prints `VULNERABLE`.

### New findings in R4's changes

| ID | Severity | Status | Title |
|---|---|---|---|
| SEC-30 | Medium | CONFIRMED | `checkCatalogue` fails the **whole** site build on legitimate listing text, so a single published row freezes every deploy, including the removal of withdrawn scam pages |
| SEC-32 | Low | CONFIRMED | `safeTarget` refuses some genuine official links that the DB accepts, so `/go` tells students the listing is "no longer available" |

(SEC-31 was not used.)

#### SEC-30 · Catalogue gate turns ordinary listing text into a site-wide deploy freeze
- **Severity:** Medium (availability of the publishing and withdrawal path)
- **Requirement:** docs/01 Withdrawal flow ("the page itself disappears on the next build"); GB-F-023 (builds must not freeze on legitimate states).
- **Evidence:** `scripts/lib.ts` `checkCatalogue` pushes an error, which fails the build, for:
  - any `<` in `programme_name`, `summary`, `org_name`, `label`, `benefit`, `fee_note`, `official_url` or `apply_url`;
  - the words `fixture`, `(TEST)` or `do-not-publish` anywhere in a row;
  - any URL on `example.*`, `.test` or `.invalid` anywhere in a row.

  Nothing in the DB or the admin console refuses these at write time, so `publish_cycle` succeeds and the next build fails.
- **Reproduction:** `sec30_r4_cycle2.mjs` (SEC-30 lines). Each of these legitimate texts fails the whole build:
  - "…aged < 25 at the closing date" (summary);
  - "…before the fixture list is drawn up" (a sports competition);
  - "N2,000 for <18s" (fee note);
  - "Top 30 <30 Young Innovators Award" (name).
- **Impact:** after such a listing is published, every later build fails ("old site keeps serving"). Withdrawals then block `/go` but the withdrawn scam **page stays live**, and corrections and new listings do not deploy until someone finds and edits the row. Deploy failures only email admins.
- **Fixes:**
  1. **(Recommended)** Fix the root cause on render, as SEC-08 recommends (C2: escape `<`, `>` and `&` in the embedded JSON). The `<` rejection can then be dropped, keeping only the `</script` and `<!--` check as a backstop.
  2. Enforce the same rules at **write time** (DB check or `publish_cycle` refusal with a GB code and friendly copy), so a bad row can never be published.
  3. Make fixture markers per-row exclusions with an alert rather than whole-build failures, or match only an explicit marker such as `GRANTBASE-FIXTURE`, not the English word "fixture".
- **Acceptance test:** the four SEC-30 texts above build successfully (rendered escaped), and a row with an injection payload is refused by `publish_cycle`.

#### SEC-32 · `safeTarget` refuses some genuine official links (fail closed)
- **Severity:** Low (availability; fails safe)
- **Evidence:** `packages/platform/src/index.ts` `safeTarget` refuses:
  - a raw space anywhere in the URL (`[\s]` test on the whole string, path included);
  - a host written in Unicode (an IDN such as `bücher.…`; only the punycode form passes);
  - URLs longer than 2,048 characters (long prefilled form links);
  - any explicit port.

  The DB (`^https://` checks) and the admin form accept all of these, so an editor can publish a link that `/go` will always block. The visitor sees "This link is no longer available … listing withdrawn or unsafe"-style copy for a genuine listing.
- **Reproduction:** `sec30_r4_cycle2.mjs` (SEC-32 lines).
- **Fixes:**
  1. **(Recommended)** Canonicalise at write time (the admin console stores `new URL(x).href`, and a DB check uses the same strict rules), so the DB and the Worker agree and the editor gets the error.
  2. Show a distinct page for "destination failed the safety check": an interstitial with the listing link, rather than the withdrawn wording.
- **Acceptance test:** publishing a URL that `safeTarget` would refuse fails with a GB code; `/go` never blocks a published link.

### Cycle 2 summary
- **Verified:** SEC-14, SEC-15 (Worker), SEC-17 (except the action binding), and SEC-02 (Worker side only).
- **Verified with residuals:** SEC-13 (legacy `?key=`, zone-level and Pages logs).
- **Mitigated only:** SEC-08 (build gate; the render fix is pending with C2).
- **Not verified:** SEC-16 Worker side (the claimed fix is not in the code).
- **New:** SEC-30 (Medium), SEC-32 (Low).
- **Still open, not R4's:** SEC-01, the SQL side of SEC-02, SEC-03, SEC-04, SEC-05, SEC-06, SEC-07, SEC-09, SEC-10, SEC-12, SEC-19 and SEC-20 to SEC-23. Their repro lines still print `VULNERABLE`.

---

## Cycle 2 — R1b / migration 0007 (re-verification of publishing integrity, G1d)

- **Scope:** `db/migrations/0007_integrity.sql` and the claims attached to it, on branch `audit/G1d-0007`, created from `fix/R1b-integrity` at `f0b09da` (which already merges the integration branch). Read alongside `db/test/50_integrity.sql` (146 assertions), `docs/02-database.md`, `docs/CANONICAL_SPEC.md` §6.1 and register rows GB-F-010, 011, 012, 021, 022, 026, 033–037. I did not write this code and did not rely on the remediator's tests as evidence.
- **Reproduction** (Postgres 16; every database is named `gb_g1d*`):

  ```bash
  export PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres
  REPRO_DB=gb_g1d_repro SKIP_SITE_BUILD=1 bash audit/repro/security/run.sh       # all sec*.sql and sec*.mjs, including the new ones
  REPRO_DB=gb_g1d_repro node audit/repro/security/sec40_host_live.mjs            # hostile URLs against the LIVE DB functions vs the WHATWG parser
  psql -X -q -d gb_g1d_repro -f audit/repro/security/sec41_integrity_attacks.sql 2>&1 | sed -n 's/^.*NOTICE:  //p'
  psql -X -q -d gb_g1d_repro -f audit/repro/security/sec42_go_ledger.sql 2>&1 | sed -n 's/^.*NOTICE:  //p'   # about 15 s (10,000 calls)
  DB=gb_g1d_allow bash audit/repro/security/sec43_function_allowlist.sh          # mutation test of I40a in a scratch DB
  REPRO_DB=gb_g1d_repro node audit/repro/security/sec44_legit_flows.mjs          # legitimate flows through go_resolve and the real Worker decision
  AUDIT_DB=gb_g1d_logic bash audit/repro/logic/sql/run-sql.sh                    # logic repros (LOG-02, 03, 14, 15, 16)
  ```

- **Harness changes (audit code only):**
  - `run.sh` no longer stops when a script's attack is refused by a raised error. `sec07` now stops at its first statement because GB040 refuses it; the run prints `ERROR (script stopped here) : GB040 …` and continues.
  - `sec02_host_parse.mjs` and `sec20_source_hosts.mjs` re-implement the **pre-0007** regex in JavaScript and never query the database. Their SEC-02 and SEC-20 `VULNERABLE` lines describe 0002/0006, not the live code, and the files now say so in a header. `sec40_host_live.mjs` replaces them.
- **Regression baseline on this branch:** `TEST_DB=gb_g1d bash scripts/db-test.sh` gives 300 `ok` lines and no failures (146 of them in 50_integrity). `npm test` passes 160 of 160. Every legitimate flow in `sec44` works (see below).

### Verification of the original findings in scope

| Finding | Verdict | Evidence |
|---|---|---|
| SEC-01 / LOG-02 (editor lifts quarantine or withdrawal) | **VERIFIED** | `sec01`: every line `secure`. `20_status_bypass.sql`: LOG-02a/b SPEC-HOLDS. `sec41` §A: as an editor, published→{closed, draft, in_review, archived, withdrawn, quarantined} all give GB010. quarantined→in_review gives GB010; republish gives GB032; withdrawn→in_review gives GB010; reinstate gives GB020; republish of withdrawn gives GB022. `ALTER TABLE … DISABLE TRIGGER` fails ("must be owner"). Setting the old `app.via_rpc` / `app.publishing` GUCs no longer helps. Residual for the **service role**: SEC-46. |
| SEC-10b (save repointed to a draft) | **VERIFIED** | `sec10`: the repoint is refused by RLS. |
| SEC-10c (INSERT as published) | **VERIFIED** | `sec10` and `sec41` §A: INSERT with any of in_review, published, closed, withdrawn, quarantined or archived gives GB010. |
| SEC-10a (calendar feed) | not in R1 scope (R2, GB-F-013) | Still `VULNERABLE` in `sec10`. |
| SEC-02, SQL side (`\`, userinfo; GB031; structural risk) | **VERIFIED** | `sec02_go_allowlist_bypass.sql`: all `secure` (GB042 at publish; structural risk 45 for a disguised bit.ly). `sec40_host_live.mjs`: 72 hostile inputs (backslash, userinfo, port, trailing dot, `https:/`, `https:\\`, `https:evil`, tab, CR/LF, VT, percent-encoded dots, `@` and `\`, IPv4 in dotted, decimal, hex and short forms, IPv6 and IPv4-mapped, mixed-case punycode, Cyrillic, fullwidth and ideographic dots, zero-width space, soft hyphen, dotted I, Kelvin sign, long s, 63- and 64-character labels, 370-character hosts, 2,100-character URLs, underscore, leading or trailing hyphen, look-alike suffixes). **0** cases where the database stores or allows a link that the browser would open on a different host; 49 cases fail closed. Notes N1 and N2 below. |
| SEC-03 / GB-F-026 (function grants) | **VERIFIED, with residuals** | `sec03`: all `secure`. `sec43`: I40a **fails**, as it should, when a new definer function in `app` is granted to authenticated, when a new `public` function is granted to anon, and when `app.set_status` is re-granted. Residuals: (1) the shim does not install Supabase's default ACL (`alter default privileges for role postgres in schema public grant all on functions to anon, authenticated`). Under that ACL a new public function with no grant **is** executable by anon, and I40a catches it only when the ACL is present (case 4 versus 4b), so CI cannot see what production would expose (cycle-1 fix 3 is still not done). (2) I40a looks at `public` and `app` only (case 5). (3) `service_role` keeps EXECUTE on every `app` function (SEC-46). |
| SEC-07a / LOG-03a/d (org domain is the trust anchor) | **VERIFIED** | `sec41` §E: editor INSERT or UPDATE of `official_domain`, and UPDATE of `verified_at`, give GB040. A new domain-less organisation plus a repointed programme plus an off-domain link gives GB031. The admin's change is audited with old and new domain. (The original LOG-03a repro now passes **vacuously**: its organisation INSERT fails, so the later statements error with "cycle not found". Use `sec41` §E as the evidence.) Gap: SEC-44. |
| SEC-07b / LOG-14 (four-eyes; legitimate second editor) | **VERIFIED for edits to an existing cycle**, gap in SEC-42 | `sec41` §C: an editor who rewrites an evidence quote, the programme summary, the organisation name, or adds an eligibility rule, then publishes alone, gets GB034 each time. A second editor whose console save changes nothing (delete and re-insert evidence, no-op UPDATE) publishes successfully. `26_four_eyes.sql`: LOG-14 SPEC-HOLDS. `sec44` L3: the author of a deadline correction gets GB034, and a second editor publishes it with no admin. |
| LOG-03b (risk-0 clone) | **NOT VERIFIED** (narrow fix) | A clone in a new programme with the *same* link inherits risk 30 (GB034). The same clone with `?ref=x` or a trailing slash added publishes alone at risk 0: SEC-43. |
| LOG-03c (self-verified eligibility rule) | **VERIFIED**, residual SEC-45 | `encoded_by` is stamped from the session even when the request names someone else. Self-verification, verification "on behalf of" editor2, and changing a verified rule all give GB041. editor2 verifying works. |
| LOG-15a/b/c (/go agrees with publishing) | **VERIFIED** | `40_go.sql`: all SPEC-HOLDS. `sec44` runs the go_resolve output through the real `decideRedirect`. An admin-approved forms.gle link gets interstitial while fresh, then redirect after 100 h, with `allowed_domains=["forms.gle"]`. An own-domain listing redirects. The DB `outcome` and the Worker's decision agree in every case. |
| LOG-16 / GB-F-021 (click ledger) | **VERIFIED for the stated rules**; new SEC-47, SEC-48 | `40_go.sql`: LOG-16d/e hold. `pipeline.repro.test.ts`: LOG-16a/b/c pass (CUBOT, Lagos day, placement written). |
| SEC-16, DB side | **VERIFIED** (token and channel bounds, per-day row cap) | `sec16`: a long token is not stored. 200 rotating hashes give 29 unfiltered rows (cycle_burst). New abuse of these same rules: SEC-47. |
| SEC-20 / SEC-21 / SEC-22 / SEC-23 | **VERIFIED** | `sec20`: all `secure`. `sec40`: `www.`, `blog.`, uppercase, trailing dot, `:443`, userinfo and backslash forms of the aggregator are each refused by GB037 or GB042. |
| GB045 (versions only through publish_cycle) | **VERIFIED for INSERT/UPDATE** | An editor has no grant. service_role with `app.publishing` set gets GB045 on INSERT, and on UPDATE of the snapshot. DELETE is not covered: SEC-46. |
| GB-F-037 (go_resolve contract; 6- and 7-argument overloads service-only) | **VERIFIED** | `sec42`: anon (6 arguments) and authenticated (7 arguments) are refused. `sec44`: `official_domain`, `allowed_domains`, `outcome` and `logged` are returned and accepted by the Worker. |
| pending_versions excludes withdrawn/quarantined/archived | **VERIFIED** | I38, and `sec41` §H. |
| GB040–GB045 user copy | **VERIFIED** | `packages/platform/src/errors.ts:26-31`; P-ERR test green. |
| Every new SECURITY DEFINER pins `search_path`; role check first | **VERIFIED** | I40b and `sec00` both report 0 unpinned. `publish_cycle` checks `is_staff()` first. `go_resolve` has no role check and relies on its grant (service-only, verified). Internal definer helpers are not executable by API roles, except by service_role (SEC-46). No definer function reads `request.jwt.*` directly (`sec41` §B). |

### New findings (cycle 2, 0007)

| ID | Severity | Status | Title |
|---|---|---|---|
| SEC-42 | Medium | CONFIRMED | Four-eyes credits programme- and organisation-level text to whoever creates the next cycle, so its real author can publish it alone |
| SEC-43 | Medium | CONFIRMED | Risk inheritance matches the exact link string, so `?ref=x` or a trailing slash drops a reviewer's risk score |
| SEC-44 | Medium | CONFIRMED | The organisation-domain anchor trusts shared user-content hosts and public suffixes, so one editor can send `/go` to any Google Form |
| SEC-47 | Medium | CONFIRMED | Anyone can silence a listing's click ledger for a Lagos day with 10,000 HEAD requests, or choose which clicks count with `cycle_burst` |
| SEC-49 | Medium | CONFIRMED (pre-existing, not a regression) | Evidence links may point to any domain; one editor can publish them, and the page renders them as direct links |
| SEC-45 | Low | CONFIRMED | A verified eligibility rule can be moved to another cycle and stays verified |
| SEC-46 | Low | CONFIRMED | The service role, which 0007 treats as a "checked" API role, can reinstate, rewrite authorship, delete approved versions and delete audit rows |
| SEC-48 | Low | CONFIRMED | Sponsor placement attribution (`?p=`) needs no proof |

(SEC-40 and SEC-41 are the names of the verification repros, not findings.)

#### SEC-42 · Four-eyes credits programme-level text to whoever creates the next cycle
- **Severity:** Medium. This is a single-editor bypass of a stated control (GB034). It needs another editor's routine action but no collusion.
- **Evidence:** `0007:309-354`.
  - `app.content_author` is keyed by `(cycle_id, item)`.
  - `track_content` on `programme` and `organisation` runs only on UPDATE, and only for the cycles that exist at that moment.
  - On a cycle INSERT, `record_authorship(new.id, auth.uid())` makes the inserting user the author of **every** snapshot item, including `f:summary`, `f:programme_name` and `f:org_name`, which come from the programme and organisation rows.
- **Reproduction:** `sec41` §C6.
  1. editor1 rewrites programme f1's summary ("…confirm their place with our partner agent on WhatsApp…") and the organisation name. This is correctly blocked on the existing cycles.
  2. editor2 adds the next intake (C3, risk 25) under the same programme and does not touch the summary.
  3. editor1 runs `publish_cycle(C3)`. It **succeeds**, and `v_public_cycle` now shows editor1's unreviewed summary and organisation name.
- **Root cause:** authorship of programme- and organisation-level content is recorded per cycle rather than per entity, and a new cycle does not inherit it.
- **Impact:** for any medium-risk listing, one editor's unreviewed programme or organisation text reaches students without a second person reading it. Fee wording is still caught by the risk floor (GB025), but "contact our agent" scams are not. It also affects every future intake of a recurring programme.
- **Fixes:**
  1. **(Recommended)** Record authorship for programme and organisation fields against the programme or organisation row (for example `app.content_author_entity(entity, id, item, author)`), and have `authored_unapproved` look up programme and organisation items there. A cycle INSERT should author only the cycle's own fields.
  2. Alternatively, on a cycle INSERT, copy the existing authorship of programme- and organisation-level items from any sibling cycle, or from the programme's last UPDATE, instead of crediting the inserter.
- **Acceptance test:** the `sec41` §C6 sequence gives GB034 for editor1, and editor2 can still publish C3.

#### SEC-43 · Risk inheritance matches the exact link string
- **Severity:** Medium. A reviewer's risk judgement is dropped, with no four-eyes and no interstitial (a direct 302).
- **Evidence:** `0007:106-111`. `risk_floor` takes the maximum risk over cycles of the same programme, or with `lower(coalesce(apply_url, official_url))` equal. Editors may create programmes, and may INSERT cycles with any `risk_score`, because GB033 guards UPDATE only.
- **Reproduction:** `sec41` §D. C4 has risk 30.
  - A clone in a new programme with the same link gives GB034 (the claim holds).
  - The same clone with `…/risky?ref=g1d` publishes alone with stored risk 0.
  - So does the clone with `…/risky/`.
- **Root cause:** the inheritance key is a raw string, not the destination.
- **Impact:** LOG-03b is still open in practice. A listing a reviewer scored 30, for example after reports, can be re-created at risk 0 by the editor the score was meant to check.
- **Fixes:**
  1. **(Recommended)** Inherit from any cycle with the same canonical host plus path (query, fragment and trailing slash ignored), and from any cycle of the same organisation in the last N days.
  2. Make the score a property of the organisation and programme, so a new programme under the same organisation starts at the organisation's maximum.
  3. Apply GB033 on INSERT: a non-admin INSERT may not set a score below the inherited floor.
- **Acceptance test:** the two `SEC-43` lines in `sec41` give GB034.
- **Note:** the same mechanism can be used to grief. An editor who raises one cycle's score raises the floor of every sibling cycle and every cycle with the same link, so the whole programme then needs an admin. An admin can reverse it.

#### SEC-44 · The organisation-domain anchor trusts shared hosts and public suffixes
- **Severity:** Medium. An editor alone produces a direct 302 to an attacker-controlled page. It needs an organisation whose official domain also hosts user content, which is common in this market (Google, Meta and Microsoft scholarship programmes).
- **Evidence:**
  - `0007:67-72`: `host_allowed` accepts any subdomain of `official_domain`.
  - `0007:413-419`: GB031 consults only that anchor. It approves a *host*, so later links on an approved shared host need no admin.
  - `0007:216-217`: `valid_host` does not reject public suffixes for organisation domains.
  - Editors may attach any programme to any organisation (`programme.org_id`) and may create programmes.
  - `app.is_shared_host` (0006) already lists `docs.google.com`, `forms.gle`, `sites.google.com` and others, but the publishing rules never call it.
- **Reproduction:**
  - `sec41` §E: an admin legitimately creates "Google Africa" with `google.com`. editor1 attaches a new programme to it, sets `https://docs.google.com/forms/d/e/<attacker>/viewform` and publishes **alone**, at risk 0. `go_resolve` returns `outcome=redirect`.
  - In the same block, an admin can set `official_domain='com.ng'`.
  - `sec44` L4: after an admin approved one `forms.gle` form, editor1 switches to a different form and editor2 publishes it. No admin sees the new form.
- **Root cause:** a domain is treated as a single trust unit, but some domains host user content.
- **Impact:** a credential- or fee-harvesting form, presented under a trusted organisation, receives a direct redirect from a `grantbase.ng/go/…` link.
- **Fixes:**
  1. **(Recommended)** In GB031, the risk floor and `go_resolve`, treat any target whose host passes `app.is_shared_host` (extend the list with `*.google.com` user-content hosts, `github.io` and similar) as off-domain. Bind admin approval of a shared host to the exact URL (store `offdomain_url`), not the host.
  2. Refuse `organisation.official_domain` values where `app.is_public_suffix` or `app.is_shared_host` is true.
  3. Make `programme.org_id` admin-only once the organisation has a verified domain, or require an admin to publish the first listing after a repoint.
- **Acceptance test:** both `SEC-44` lines in `sec41` give GB031 or GB040, and `sec44` L4 needs an admin.
- **Interim mitigation:** until this is fixed, do not set an official domain that hosts user content.

#### SEC-47 · Anyone can silence or steer a listing's click ledger
- **Severity:** Medium (commercial integrity of sponsor reports; students are not affected and the redirect never changes).
- **Evidence:**
  - `0007:504`: `consume_quota('go_click:'||cycle, 10000)` is spent by **every** request, filtered or not (HEAD, bot, blocked).
  - `0007:511-513`: `cycle_burst` filters every click after 30 unfiltered clicks per cycle in 60 s, whoever sent them.
  - `/go` has no rate limit (`apps/worker/src/index.ts`, GET|HEAD `/go`).
  - `ip_hash` is an HMAC of the full IP for the day, so each IPv6 address in a /64 is a separate "person".
- **Reproduction:** `sec42`.
  - 10,000 HEAD requests from **one** `ip_hash` (about 14 s of database time) fill the day. A genuine click then returns `logged=false`, and nothing more is recorded for that listing until Lagos midnight.
  - 30 clicks from rotating hashes in a minute make the next genuine visitor `cycle_burst` (filtered), while 29 attacker clicks are counted as human.
- **Root cause:** the caps are global per cycle, not per source, and the storage cap counts traffic that is plainly not human.
- **Impact:**
  - A competitor or troll can zero a paid placement's reported performance for each day of a campaign, or substitute their own clicks for real ones.
  - The documented "reports only under-count" property does not hold: attacker clicks are counted while real ones are not.
- **Fixes:**
  1. **(Recommended)** Consume the row cap only for requests that would be unfiltered. Keep HEAD, bot and burst traffic in per-day aggregate counters (one row per cycle, day and reason) rather than rows.
  2. Add the Workers rate-limit binding to `/go` per IP (for IPv6, per /64). Hash the /64 for IPv6 in `ipHash`.
  3. Make `cycle_burst` per network prefix rather than per cycle, and flag the window for review instead of filtering every click in it.
  4. When the cap is reached, keep counting in an aggregate so totals stay right.
- **Acceptance test:** after 10,000 HEAD requests from one address, a genuine click is `logged=true`. 30 clicks from one /64 do not filter a click from another network.

#### SEC-49 · Off-domain evidence links, published by one editor and rendered as direct links
- **Severity:** Medium. A secondary path around GB031's intent. This predates 0007 and is not a regression, but it is part of GB-F-011's link scope.
- **Evidence:**
  - `0007:198-199`: evidence URLs need only be canonical.
  - `0006` GB037 blocks only registered secondary sources.
  - `snapshot_risk` ignores evidence hosts.
  - `apps/site/src/pages/p/[slug].astro:86-87` renders `<a href={e.url}>` under "Where this information comes from". This is not through `/go`, so there is no interstitial and no blocklist.
- **Reproduction:** `sec41` §I. In a new programme of example.org, editor1 publishes alone, at risk 0, a listing whose only evidence link is `https://example-foundation-portal.example/apply-now`.
- **Impact:** a compromised or careless editor puts a phishing link on a published page that looks like the organiser's source. It stays live after a withdrawal until the next build.
- **Fixes:**
  1. **(Recommended)** Add +25 to the structural risk when any evidence host is off the organisation's domain and not admin-approved (four-eyes, plus the interstitial path).
  2. Alternatively, render evidence links through a `/go`-style checked redirect, or as plain text showing the host.
  3. Require an admin to approve evidence hosts on `app.is_shared_host`.
- **Acceptance test:** `sec41` §I gives GB034, or an admin is needed.

#### SEC-45 · A verified eligibility rule can be moved to another cycle
- **Severity:** Low.
- **Evidence:** `0007:279-294`. `guard_eligibility_spec` treats a change of `cycle_id` as neither a rule change nor a re-verification.
- **Reproduction:** `sec41` §F. After editor2 verified editor1's rule on C4, editor1 runs `update eligibility_spec set cycle_id = C7`. The rule stays `verified=true` on a cycle nobody reviewed.
- **Fix:** treat `cycle_id` as part of the rule (drop `verified` when it changes, or refuse UPDATE of `cycle_id`; the console never needs it).
- **Acceptance test:** that UPDATE gives GB041 or leaves `verified=false`.

#### SEC-46 · The service role bypasses status and version integrity
- **Severity:** Low. It needs the service key, which sits in the Worker and dispatcher environment. 0007's header nevertheless claims API roles, service_role included, "are checked".
- **Evidence:**
  - `0007:653`: `grant execute on all functions in schema app to service_role`, so service_role can call `app.set_status` (a trusted path) and `app.record_authorship(cycle, any actor)`.
  - `0002:150`: `grant all on all tables … to service_role`, so service_role can DELETE `publication_version` and `admin_event`.
  - `guard_publication_version` fires on INSERT and UPDATE only.
- **Reproduction:** `sec41` §A, §B and §G.
  - `app.set_status(<withdrawn scam>, 'in_review')` succeeds; this is the reinstate transition without an admin.
  - Deleting the newest version of C2 rolls `/go` back to the pre-correction link.
  - `delete from admin_event` removes 5 audit rows.
- **Fixes:**
  1. **(Recommended)** Revoke EXECUTE on `app.*` from service_role except what the Worker and dispatcher actually call (none found in the code).
  2. Revoke DELETE and TRUNCATE on `publication_version`, `admin_event` and `edge_blocklist` from service_role.
  3. Extend GB045 to DELETE.
- **Acceptance test:** the three `SEC-46` actions are refused.

#### SEC-48 · Placement attribution needs no proof
- **Severity:** Low (sponsor reports may over-claim).
- **Evidence:** `0007:515-517` stores `p_placement` for any active placement of the cycle. The Worker accepts any `?p=` of up to 12 digits, and placement ids are sequential.
- **Reproduction:** `sec42`. 25 unfiltered clicks are attributed to placement 4201 from links an outsider made up. A placement of another cycle is correctly stored as NULL.
- **Fix:** sign the placement in sponsored links (`p=<id>.<HMAC(id, cycle)>`), have the Worker verify it before passing `p_placement`, and show organic and attributed clicks separately in reports.
- **Acceptance test:** an unsigned or forged `p` is stored as NULL.

### Notes (not findings)
- **N1:** `app.canonical_host` lower-cases **before** checking the character set. Because the database collation is C.UTF-8, `https://İexample.org` gives `iexample.org`, while the browser goes to `xn--iexample-o0e.org`. This is harmless today, because every caller that allows a link also requires `valid_https_url` (the host as written must equal the canonical one). A future caller that uses `host_allowed` alone would be fooled. Reject non-ASCII before `lower()`.
- **N2:** an invalid punycode label (`xn--e.example.org`) is accepted, but no browser can parse it, so the Worker's `safeTarget` blocks it at `/go` (fails closed; SEC-32 class).
- **N3:** two-editor collusion is not prevented, as stated by the design.
- **N4:** `risk_floor` scans every cycle (no index on the link expression). This is cheap now and needs an index as the catalogue grows.
- **N5:** besides the new findings, `run.sh` prints `VULNERABLE` lines for findings outside R1's scope (SEC-04, 06, 09, 10a, 12; the Worker-side SEC-05, 13, 17, 30 and 32) and the stale regex lines of `sec02_host_parse.mjs` and `sec20_source_hosts.mjs` (see harness changes).

### Recommendation: **MERGE WITH FOLLOW-UPS**
- **Closed:** every High finding in scope: SEC-01, LOG-02, the SQL side of SEC-02, SEC-07a, and LOG-03a/c. SEC-03, SEC-10b/c and SEC-20 to SEC-23 are closed too. LOG-14, LOG-15 and LOG-16 hold.
- **No regressions:** 300 database `ok` lines, `npm test` 160/160, and every legitimate flow works: own-domain listing by one editor, admin approves an off-domain host once, legitimate second editor, deadline correction without an admin.
- **Follow-ups before launch:** SEC-44 (with the interim rule of no user-content organisation domains), SEC-43, SEC-42, SEC-49 and SEC-47. SEC-45, SEC-46 and SEC-48 can go in the next hardening pass. None of them re-opens the cycle-1 High paths, and none is made worse by merging.

---

## Cycle 2 — 0008 + 0009 (wave 3)

- **Auditor:** G3 (Team G, independent). I did not write this code and did not use the remediators' tests as evidence.
- **Scope:** `db/migrations/0008_lifecycle.sql` (R2b: GB-F-013, 016, 017, 018, 020, 025, 027, 028 SQL, 029, SEC-10a) and `db/migrations/0009_prelaunch.sql` (F1: GB-F-045 to 051, 053 to 055), as combined on `combo/wave3` at `109377c`. Also read: `apps/worker/src/index.ts`, `packages/platform/src/index.ts`, `packages/distribution/src/{dispatch,emails}.ts`, `supabase/functions/dispatcher/index.ts`, `scripts/lib.ts` (`screenCatalogue`), `docs/legal/privacy.md`, `docs/07-notifications.md`, `docs/02-database.md`.
- **Branch:** `audit/G3-wave3`. Postgres 16; every database is named `gb_g3*`.
- **Baseline on the branch (no regression):** `TEST_DB=gb_g3_dbtest bash scripts/db-test.sh` gives 461 `ok` lines and no failure; `npm test` passes 175 of 175.

### Reproduction

```bash
export PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres
REPRO_DB=gb_g3_repro bash audit/repro/security/run.sh            # every sec*.sql, sec*.mjs, sec*.sh (recorded: audit/repro/security/observed-wave3.txt)
psql -X -q -d gb_g3_repro -f audit/repro/security/sec60_wave3_lifecycle.sql 2>&1 | sed -n 's/^.*NOTICE:  //p'   # 0008 attacks
psql -X -q -d gb_g3_repro -f audit/repro/security/sec61_wave3_prelaunch.sql 2>&1 | sed -n 's/^.*NOTICE:  //p'   # 0009 attacks
DB=gb_g3_race bash audit/repro/security/sec62_delete_me_race.sh   # three concurrent sessions
node audit/repro/security/sec63_wave3_worker.mjs                   # Worker, platform, screenCatalogue
AUDIT_DB=gb_g3_logic bash audit/repro/logic/sql/run-sql.sh        # logic repros incl. 90_wave3.sql (AUDIT-LOGIC.md)
```

**Harness changes (audit code only):**
- `00_fixtures.sql` and `logic/sql/00_setup.sql`: the fixture organisation now lists `apply.example.org` in `allowed_subdomains`. 0009 trusts a subdomain only when an admin lists it (the SEC-44 fix), so the old fixture's publish on that subdomain failed with GB031, by design.
- `sec01`: the precondition now quarantines with two same-day `scam` reports from two hashes. Under 0008, two deadline reports no longer quarantine (the SEC-04 fix), so the unchanged script printed two false `VULNERABLE` lines about a listing that was never quarantined.
- `sec08`: it now parses the built page. The old text grep matched the payload inside `<meta name="description" content="…">`, a quoted attribute where it is inert. The parsed page has no injected `meta refresh` and no `onerror` element; the JSON-LD carries `</script`.

**Stale `VULNERABLE` lines in `observed-wave3.txt` (not findings):**
- `sec02_host_parse.mjs` and `sec20_source_hosts.mjs` re-implement the pre-0007 regex (already noted by G1d). `sec02_host_parse.mjs` also simulates the old `/auth/callback` filter (SEC-05), which is C2's and out of scope here.
- `sec30`, SEC-32 lines: `apply.example.org` and `bücher.example.org` are refused because they are unlisted subdomains (the SEC-44 rule), not because they are Unicode.
- `sec30`, SEC-08 lines: `checkCatalogue` no longer rejects `<`, by design; escaping is by `safeJson` (the `sec08` build is secure).
- `sec40` " https://…" and "…/ x": `guard_links` now trims and encodes spaces. The stored values are `https://example.org/x` and `https://example.org/%20x`, both pass `valid_https_url`, and the browser host is the same.
- `sec41`, SEC-45: the line prints `false`, meaning the moved rule is *not* verified. The script's verdict only tests that the UPDATE ran.
- `sec41`, SEC-42 prints `<NULL>`: its setup no longer completes. I ran the acceptance test directly in `sec61` P8.
- `sec42`, SEC-47 and SEC-48 call the 7-argument `go_resolve`, which has no network hash or signature check. The Worker uses the 8-argument form and `verifyPlacement` (see the table).
- `sec20`, SEC-22 legit line: a listing quoting `unilag.edu.ng` as evidence now needs an admin (GB062). This is the intended cost of the SEC-49 fix (note N-3).

### Verification of the original findings in scope

| Finding (register) | Claim | Verdict | Evidence |
|---|---|---|---|
| LOG-01 a–d, SEC-10a (GB-F-013) | expiry, reminders and calendar read the approved snapshot | **VERIFIED** | `logic/sql/10_reminders.sql`: LOG-01a/b/c/d SPEC-HOLDS. `sec10` calendar line is secure. |
| LOG-22 a/b (GB-F-013) | past-deadline publish refused (GB050); rolling final dates close | **VERIFIED** | `90_wave3.sql`, as an admin so that GB034 cannot be what refuses it: GB050. A rolling cycle closes 1 h after its final date. `sec60` F: a closed cycle whose deadline the organiser extended is republished by an editor, so the legitimate extension works. See N-2. |
| SEC-04 / LOG-13 (GB-F-016) | quarantine only on 2 scam reports from different hashes on one UTC day; release clears them | **VERIFIED against the cycle-1 acceptance test**, residual **SEC-60** | `sec60` A: two deadline reports → published. Scam reports from one person on consecutive days → published. Two hashes on one day → quarantined. After an admin release, one new report → published; two new reports → quarantined. `30_quarantine.sql` LOG-13b/c hold. Editors cannot write or delete `report` rows (permission denied). The premise "different hashes on one day = different people" does not hold: SEC-60. |
| SEC-06 (GB-F-017) | staff cannot read outbox or click; no raw token rests in the outbox | **VERIFIED** | `sec60` B: an editor sees 0 outbox rows, and `click` gives permission denied. `outbox_overview` and `outbox_dead_letters` return template, status, counts and `last_error` only; the dispatcher's `last_error` is `brevo <status>` or a code message, never an address. No row holds `payload.token` after the claim. The claimed token confirms once, and the Worker's request token stops working once the email is claimed. `sec06`: all secure. |
| SEC-12 (GB-F-018) | 1/address/24 h, 3/7 d, 10/network/24 h, daily cap, uniform answer, P1 before confirmations | **VERIFIED against the acceptance test**, residual **SEC-61** | `sec60` C: 5 requests for one address from 5 networks → 1 email. 11 requests from one stable hash → 10. `sec12`: P1 is claimed while P0 confirmations fill the cap. The Worker answers 202 `check_your_email` for every outcome. The limits are evaded, and the cap becomes a kill switch: SEC-61. |
| SEC-09, I11 (GB-F-027) | deletion clears the outbox, in-flight rows included; consent off cancels queued reminders | **VERIFIED**, residual **SEC-62** | `sec60` D: no outbox row keeps the member's address or id. `outbox_handoff` refuses the claimed reminder, and a late success report is `ignored`. Turning reminder consent off skips pending and sending rows. The race with `plan_reminders` is SEC-62. |
| SEC-19 (GB-F-027) | consent recorded at confirmation | **VERIFIED** | `sec60` E: no consent row on request; exactly one `granted, double_opt_in` row at confirmation. |
| LOG-19 SQL (GB-F-028) | record_payment flags non-NGN, zero, unknown and active | **VERIFIED** | `90_wave3.sql` LOG-19c/d. Instalments activate (`80_outbox_commercial.sql` LOG-19b). The Worker drops non-NGN before the RPC. |
| LOG-24 (GB-F-029) | v_active_placement: published and deadline not passed | **VERIFIED**, also through 0009's `go_resolve` | `sec61` P7: the placement is attributed while the listing is live, and `null` after expiry (the 0009 function reads the 0008 view at run time). |
| SEC-44 (GB-F-045) | exact domain + www + admin-listed subdomains; shared hosts never trusted; public suffixes refused; approval bound to the exact link | **VERIFIED against the acceptance test**, residual **SEC-64** | `sec41`: com.ng → GB060; an editor using the google.com org with a Google Form → GB031. `sec44` L4: a new form on the approved host → GB031. `sec61` P1/P2: an editor gets GB040 on `allowed_subdomains`; a listed shared host is still untrusted. The approved link with a different query, path case, path or dot segment → GB031. Only a fragment or trailing slashes are ignored (inert; note N-4). The shared-host **list** has gaps: SEC-64. |
| SEC-43 (GB-F-047) | risk inherited by canonical link | **VERIFIED against the acceptance test**, residual **SEC-66** | `sec61` P3: `?ref=g3` and `/Risky/` → GB034. `/./risky`, `/x/../risky`, `/%72isky`, `//risky`, `/risky/index.html`, `;jsessionid` and the apex `example.org/risky` each publish alone at risk 0: SEC-66. |
| SEC-42 (GB-F-046) | programme and organisation authorship tracked per entity | **VERIFIED against the acceptance test**, new bypass **SEC-65** | `sec61` P8: editor1, who wrote the summary, publishing editor2's new intake → GB034; an admin publishes it. editor2 also gets GB034, because it wrote the new cycle's own fields. That is correct four-eyes, so the cycle-1 wording "editor2 can still publish C3" no longer applies. The "already approved elsewhere" exemption launders text: SEC-65. |
| SEC-49 (GB-F-048) | off-site evidence links need an admin (GB062) | **VERIFIED** | `sec41` §I and `sec61` P6: an unlisted subdomain or a foreign host → GB062 for an editor; `www.` is fine. An admin approval is stored per exact link. |
| SEC-47 (GB-F-049) | per-source and per-network caps; the limiter only skips logging | **VERIFIED against the acceptance test**, residual N-6 | `sec42`: after 10,000 HEAD requests from one address, a genuine click is `logged=true`. `sec61` P7 (8 arguments): after 30 clicks from one network, the 31st is `cycle_burst` and a visitor on another network is counted. `sec63`: the Worker keys `/go` on the IPv6 /64 and /48. |
| SEC-48 (GB-F-050) | signed `?p=` (PLACEMENT_SECRET) | **VERIFIED** (Worker) | `sec63`: unsigned, wrong-id, cross-cycle and no-secret values → null. A genuine signature is a non-expiring bearer value; that is inherent, because sponsored links are public. Nothing produces signed links yet (N-5). |
| SEC-45 (GB-F-051) | a moved verified rule loses verified | **VERIFIED** | `sec61` P5: true before the move, false after. |
| SEC-30 (GB-F-053) | screenCatalogue excludes bad rows; fails only on fixture rows, an empty or a collapsed catalogue | **VERIFIED**, residual **SEC-67** | `sec63`: `< 25`, "fixture list" and `<30` are kept; so is a `</script>` payload, which is escaped on render (`sec08` secure). A bad slug is excluded, not fatal. Empty and a collapse from 100 to 30 fail. One "(TEST)" name or reserved-domain link still fails the whole build: SEC-67. |
| SEC-32 (GB-F-054) | spaces and punycode accepted in the Worker | **VERIFIED** (partial by design) | `sec63`: spaces → `%20`. A Unicode host whose punycode is approved redirects to the punycode `href`; a Cyrillic look-alike is refused. A port and URLs over 2,048 characters are still refused (fails closed). `guard_links` tidies spaces at write time. |
| SEC-13 residual (GB-F-055) | legacy `?key=` dropped | **NOT VERIFIED: not changed** | `sec30`: `?key=` is still accepted (status 200). The register says to switch the provider to header auth first. |

### 0008 × 0009 interactions checked
- **`go_resolve` (0009) with `v_active_placement` (0008):** they work together. A closed or expired listing gets `placement_id = null`.
- **Staff read on `click`:** 0008 drops it. 0009 adds `click.net_hash` and `click_overflow`, both service only, and no staff view reads `click`. Nothing is re-exposed.
- **`publish_cycle` (0009) with 0008's helpers:** it calls 0008's `notify_savers`, so corrections are keyed by `version_id`. The GB050 trigger is a separate BEFORE INSERT trigger, so it holds whatever `publish_cycle` looks like. The admin-only `reports:%` unblock and 0008's release trigger agree.
- **I40a:** the allowlist still matches exactly; 0008 adds `outbox_overview` and `outbox_dead_letters` for `authenticated`. Gap (N-1): it compares names only.
- **0009 header:** it says 0008 redefines `email_context`. It does not, but nothing depends on that: 0003's `email_context` already returns the snapshot, including `rolling`.

### New findings (cycle 2, wave 3)

| ID | Severity | Status | Title |
|---|---|---|---|
| SEC-65 | Medium | CONFIRMED | Four-eyes laundering: text one editor self-approves on a low-risk listing becomes exempt on medium-risk listings of the same organisation or programme |
| SEC-66 | Medium | CONFIRMED | Risk inheritance still keys on a raw path: dot segments, percent-encoding, `//` and the apex host give a risk-0 clone |
| SEC-60 | Medium | CONFIRMED | One person can still quarantine any listing: reports are keyed on the full IP (each IPv6 address; Wi-Fi then mobile data), and no admin is alerted |
| SEC-61 | Medium | CONFIRMED | Subscribe limits are evaded (address variants, full-IPv6 network key), and the global daily cap becomes a silent sign-up kill switch |
| SEC-64 | Low | CONFIRMED | The shared-host list is a denylist: platforms whose apex paths are user content (paystack.com/pay, selar.co, tally.so, notion.so, …) can be organisation domains, and `script.google.com` can be listed |
| SEC-62 | Low | CONFIRMED | `delete_me` racing `plan_reminders` leaves a pending reminder to the deleted member's address |
| SEC-67 | Low | CONFIRMED | One row with a "(TEST)" name or a reserved-domain link still freezes every deploy; nothing refuses it at publish time |

(SEC-63 is not used: the attack reserved for it, an editor clearing or deleting scam reports, was refused by table privileges.)

#### SEC-65 · Four-eyes laundering through the "already approved elsewhere" exemption
- **Severity:** Medium. One editor alone puts unreviewed text on a medium-risk listing. This is the SEC-42 consequence by a new path, and it needs nobody else.
- **Requirement:** GB034 (docs/02): a listing at risk 20–39 is published by someone who did not author the content being approved.
- **Evidence:** `0009:254-263`. `authored_unapproved` exempts a programme- or organisation-level item when *any* `publication_version` of the same programme, or of any programme of the same organisation, holds that value. Below risk 20 an editor may publish alone, so "approved" can mean self-approved. Editors may rename organisations, create programmes and change `cycle.programme_id`.
- **Reproduction:** `sec61` P4.
  - (a) Organisation level.
    1. editor1 renames the organisation "Example Foundation - confirm your place with our agent on WhatsApp +234…". Control: GB034 on the medium-risk listing.
    2. editor1 creates a new programme with a risk-0 listing on the organisation's site, and publishes it alone.
    3. editor1 then publishes the medium-risk listing alone. It **succeeds**; the public `org_name` is the WhatsApp text.
  - (b) Programme level.
    1. editor1 publishes a throw-away low-risk listing whose programme summary is the scam text.
    2. editor1 puts the same text on the medium-risk programme. Control: GB034.
    3. editor1 moves the throw-away cycle into that programme (`cycle.programme_id`).
    4. editor1 publishes the medium-risk listing alone. It **succeeds**.
- **Root cause:** approval is treated as a property of the *value*, not of who approved it. A version the same editor approved without four-eyes counts as a review.
- **Impact:** on any medium-risk listing (the ones a reviewer flagged), one compromised or careless editor can publish "pay our agent" text with no second reader. Fee wording is still caught by the risk floor (GB025); contact-an-agent scams are not.
- **Fix:**
  1. **(Recommended)** Exempt a value only if a version containing it was approved by an admin or by someone other than the value's author (`publication_version.approved_by <> content_author_entity.author`).
  2. Alternatively, drop the exemption and require four-eyes whenever programme or organisation text differs from this cycle's own last approved version.
  3. Make `cycle.programme_id` immutable after first publication; the console never needs to change it.
- **Acceptance test:** both `SEC-65` lines in `sec61` give GB034, and a second editor or an admin can still publish.

#### SEC-66 · Risk inheritance still keys on a raw path
- **Severity:** Medium. A reviewer's risk score is dropped, giving a direct 302 with no second look: the SEC-43 consequence, still reachable.
- **Evidence:** `0009:63-66`. `app.link_key` lowercases and strips the query, fragment and trailing slash. It keeps dot segments, percent-encoding, repeated slashes and matrix parameters, and it keys on the full host. Cycle-1 fix 1 ("and any cycle of the same organisation in the last N days") was not done.
- **Reproduction:** `sec61` P3. Clones of the risk-30 listing at each of these publish alone with stored risk 0:
  - `/./risky` and `/x/../risky` (browsers normalise both to `/risky`);
  - `/%72isky` (equivalent under RFC 3986);
  - `//risky`, `/risky/index.html` and `/risky;jsessionid=1`;
  - `https://example.org/risky` (the apex host).
- **Fix:**
  1. **(Recommended)** Build the key from the WHATWG-normalised URL: resolve dot segments, decode unreserved escapes and collapse `//`. Alternatively, refuse such links at write time (GB042).
  2. Also inherit the maximum score of the organisation's cycles of the last 90 days, whatever the path (the original fix 1).
  3. Apply GB033 on INSERT: a non-admin may not create a cycle below the inherited floor.
- **Acceptance test:** every `SEC-43` line in `sec61` P3 gives GB034.

#### SEC-60 · One person can still quarantine any listing
- **Severity:** Medium. Denial of service against any listing: it leaves the site and `/go` until an admin acts. This is the original SEC-04 consequence, now at the cost of one person on one day.
- **Evidence:**
  - `apps/worker/src/index.ts:196`: `p_reporter_hash = ipHash(ip, …)` on the **full** address. `ipKeys()` (the /64 that `/go` uses) is not used here, and the form rate-limit key is also the full address (`:182`).
  - `0008:197-203` treats "two hashes on one UTC day" as two independent reporters.
  - `0008:204-209` queues only a site build; nothing tells an admin (the `sec60` A info line shows one audit row and one build job). The cycle-1 residual-risk note made admin alerting the condition for accepting multi-IP abuse.
- **Reproduction:**
  - `sec63`: two scam reports from two addresses of one IPv6 /64 reach `submit_report` with different hashes.
  - `sec60` A, acceptance 3: two hashes on one day give `quarantined`.
  - On IPv4, Wi-Fi then mobile data are also two hashes.
- **Impact:**
  - A competitor or troll takes listings down near their deadlines with two Turnstile solves.
  - Admins absorb the churn.
  - A quarantine whose deadline passes before review cannot return as "closed" (N-2).
- **Fix:**
  1. **(Recommended)** Hash `ipKeys(ip).net` (IPv4 /24, IPv6 /48) for `p_reporter_hash` and the form rate limit, so two reports must come from two networks.
  2. Alert admins on every automatic quarantine (an outbox P1 to staff, or a dashboard).
  3. For listings with an approval history, require a third report, or one from a signed-in member, before automatic quarantine.
- **Acceptance test:** two scam reports from one /64 (or one /48) on one day do not quarantine. A quarantine produces an admin notification.

#### SEC-61 · Subscribe limits evaded; the global cap becomes a sign-up kill switch
- **Severity:** Medium (commercial and availability). No safety mail is affected, because P1 keeps priority.
- **Evidence:** `0008:233-248`.
  - The per-address limit keys on `lower(trim(email))`, so `+tags` and Gmail dots count as new addresses.
  - The per-network limit keys on the hash the Worker sends, which is of the full IP (`index.ts:212`), so every IPv6 address is a new network.
  - After those limits, `consume_quota('confirm_mail', 100)` is shared by everyone per Lagos day.
  - A refusal gets the same "check your email" answer, and nothing is logged for staff.
- **Reproduction:**
  - `sec60` C: 5 variants of one inbox from one network → 5 confirmations.
  - `sec60` C: 120 throwaway addresses with rotating hashes → cap 100/100 used. A genuine student then gets 202 and **no** confirmation row until Lagos midnight.
  - `sec63`: two addresses of one /64 are two networks for `subscribe_request`, and two keys for the form rate limiter.
- **Impact:** one actor with an IPv6 /64 and about 100 Turnstile solves a day (cheap through solving services) stops all digest sign-ups, indefinitely and silently. Email bombing of one inbox is now bounded by the cap (about 100 a day; it was unlimited).
- **Fix:**
  1. **(Recommended)** Key the network limit on `ipKeys(ip).net`. Key the per-address limit on a normalised mailbox: strip `+tag`, and strip dots for gmail.com and googlemail.com.
  2. Reserve part of the daily cap for networks not seen that day.
  3. Count cap refusals, and alert when the cap is reached before midday.
- **Acceptance test:** the `SEC-61` lines in `sec60` and `sec63` print `secure`. A genuine request after 120 abusive ones from one /48 is queued.

#### SEC-64 · The shared-host list is a denylist that misses user-content platforms
- **Severity:** Low.
  - It needs an admin to verify a platform company as an organisation, plus one compromised editor. That is plausible here: payment, form and design companies run student programmes.
  - The consequence is a direct 302 to a fee page under a verified brand.
- **Evidence:** `0009:19-30`. `is_shared_host` is a fixed list, used by GB060, GB061 and `host_allowed`.
- **Reproduction:** `sec61` P1.
  - An admin may set any of these as an official domain: `paystack.com`, `paystack.shop`, `flutterwave.com`, `selar.co`, `tally.so`, `surveymonkey.com`, `forms.app`, `notion.so`, `canva.com`, `calendly.com`, `tumblr.com`, `about.me`, `gofundme.com`, `chng.it`, `padlet.com`, `scribd.com`, `wa.link`.
  - An admin may list `script.google.com` (Apps Script web apps), `forms.google.com`, `colab.research.google.com`, `lookerstudio.google.com` and `sway.office.com` as trusted subdomains.
  - With "Paystack Foundation" on `paystack.com`, editor1 alone publishes `https://paystack.com/pay/<anyone's payment page>` at risk 0, and `/go` returns `redirect`.
- **Fix:**
  1. **(Recommended)** For an organisation whose domain is on an extended "platform" list, require admin approval of the exact link for the first publication of each programme, or trust only paths under the programme's `official_home_url` prefix.
  2. Extend the list: payment pages, form builders, link-in-bio sites, Apps Script, `*.gitlab.io`, `*.onrender.com`, `storage.googleapis.com`, `*.s3.amazonaws.com` and `forms.cloud.microsoft`.
  3. Have GB061 refuse subdomains of `google.com`, `microsoft.com` and `office.com` unless an admin gives a reason.
- **Acceptance test:** the `SEC-64` lines in `sec61` print `secure`: GB060 for the domain, or GB031 for the payment link.

#### SEC-62 · `delete_me` racing `plan_reminders` leaves a reminder to the deleted member
- **Severity:** Low. One email goes to an erased account's address, breaking the "immediately" promise (privacy.md:13). The window is the run time of the hourly reminder job.
- **Evidence:**
  - `0008:121-135`: `plan_reminders` is one `INSERT … SELECT` over `save ⋈ auth.users` with no lock, and `outbox.member_id` has no foreign key (`0001:182`).
  - `0008:461-465`: `delete_me` scrubs only rows that exist when it runs.
  - Nothing cancels the row later: consent rows are kept with `granted=true`, and `outbox_claim` does not check that the member exists.
- **Reproduction:** `sec62_delete_me_race.sh`.
  1. Session 3 holds the dedupe key uncommitted, so `plan_reminders` waits *after* taking its snapshot.
  2. `delete_me` commits.
  3. The result is a `pending` row with `m1@example.test` and the member id, which `outbox_claim` hands to the dispatcher.
- **Fix:**
  1. **(Recommended)** Have `outbox_claim` or `outbox_handoff` skip rows whose `member_id` is not in `public.member`. Alternatively, add `outbox.member_id references public.member(id) on delete set null` plus a trigger that clears `recipient` and skips the row.
  2. Have `delete_me` also write `reminder_email granted=false`, so `plan_reminders`' consent sweep cancels any straggler.
- **Acceptance test:** `sec62` prints `secure`.

#### SEC-67 · One fixture-marked row still freezes every deploy
- **Severity:** Low. It blocks the withdrawal path's page removal, and is recoverable once someone reads the build log.
- **Evidence:** `scripts/lib.ts:97` adds a whole-build error for any of:
  - `(TEST)` in a name;
  - `GRANTBASE-FIXTURE`;
  - a URL on `example.*`, `.test` or `.invalid`.

  `publish_cycle` refuses none of them.
- **Reproduction:** `sec63`: "IELTS Preparation (TEST) Scholarship", or one evidence link on `www.example.com`, fails the build for every listing.
- **Fix:** refuse the markers at publish time (a GB code), so the build check is only a backstop. Alternatively, exclude the row and alert, keeping the whole-build failure for more than N such rows (a mis-pointed database).
- **Acceptance test:** publishing such a row is refused. A build with one such row already present still deploys the others.

### Privacy notice (docs/legal/privacy.md) against the code

| # | The notice says | The code does | Source |
|---|---|---|---|
| P-1 | Unsubscribed: "only the address on a do-not-email list" (:59) | Keeps `sha256(lower(email))`, **unsalted**, in `marketing_optout` indefinitely, plus the unsubscribe-token hash. A list of candidate addresses reverses it (`sec60` E recovers `reader@example.test`). It is pseudonymous personal data, not anonymous. Say "a one-way code of the address", and use a keyed hash. | 0008:27-31, 306-307, 554-556 |
| P-2 | Bounced: "the address on a do-not-email list" | `suppression` keeps the address in **plain text** with no retention limit. It also holds **members'** reminder addresses, and `delete_me` does not remove them, so a deleted account's address can remain forever (`sec60` D). | 0008:314-320, 455-469 |
| P-3 | Not mentioned | `subscribe_request_log` holds an unsalted email hash and a daily IP hash for every subscribe attempt, for 7 days. | 0008:34-38, 562 |
| P-4 | Digest subscription "until you unsubscribe" | Never-confirmed addresses are kept up to 30 days after the last request, with the request's IP hash and wording version. This is not in the notice. | 0008:17-21, 559-560 |
| P-5 | Consent records "[period counsel advises], even after deletion" | Nothing purges them. They outlive the subscriber row (deleted at unsubscribe) and the member (`delete_me`), keyed by a now-dangling id, and they now also store the request's IP hash. | 0008:282-283, 302-303, 468 |
| P-6 | Click records "anonymous", 13 months | They keep `ip_hash` and the new `net_hash` (daily HMACs of the address and of its /24 or /48) for 13 months: pseudonymous, not anonymous. | 0008:547-549; 0009:384 |
| P-7 | Reports: "the email you give" | Every report stores `reporter_hash` (a daily IP code), and reports are never purged. | 0001:124-131; retention_purge |
| P-8 | "Payment records (reference, amount, campaign)" | `payment.raw` stores the whole Paystack event: payer email, IP and card BIN/last4. This pre-dates 0008, which kept it when it rewrote `record_payment`. | 0008:511-512 |
| P-9 | "delete your account … It happens immediately" | Mostly true now. The exceptions are SEC-62, P-2 and P-5, and a digest subscription under the same address, which deletion leaves in place; the notice does not say so. | 0008:455-469 |
| P-10 | Submissions and enquiries: no period stated | `submission.contact_email` and `enquiry` rows are never purged. | retention_purge |

### Notes (not findings)
- **N-1:** I40a compares function names only. It did not notice `app.host_allowed` becoming SECURITY DEFINER in 0009. This is harmless today: the function reads no table, and the shared-host list is public. Add `prosecdef` to the compared text.
- **N-2:** A quarantined listing whose deadline passes before an admin acts can never be released. A release needs a new version, which GB050 refuses, and `expire_cycles` closes only `published` cycles. A false positive therefore loses the listing's closed record and its `/p/` page; the only exit is reinstate to `in_review`.
- **N-3:** GB062 makes evidence that quotes a third-party official source (a university notice, a government gazette) admin-only. The `sec20` legit flow now needs an admin. This is intended; document it for editors.
- **N-4:** `url_exact` ignores the fragment and trailing slashes. Both are inert server-side. A hash-routed app on an approved shared host could render different content per fragment, so consider keeping the fragment.
- **N-5:** No code produces signed `?p=` links: `placementSig` has no caller, and `PLACEMENT_SECRET` is in neither `wrangler.toml` nor the secrets runbook. Attribution is therefore off (fails closed) until placements are rendered.
- **N-6:** The click ledger is still steerable at about 30 counted clicks per minute per network, where each IPv6 /48 is one network. One /48 fills the 10,000 unfiltered rows in about 5.6 h. After that, genuine clicks survive only as `click_overflow` counts, with no channel or placement. Show those counts next to the sponsor totals.
- **N-7:** `ipKeys` puts NAT64 (`64:ff9b::a.b.c.d`) and other unparsed forms into one shared network, `raw`. Cloudflare normally reports the IPv4 address, so this is informational.
- **N-8:** docs/07:47 says "Sends are therefore at most once after hand-off". The dispatcher's catch path contradicts it (LOG-40 in AUDIT-LOGIC.md).

### Recommendation: **MERGE WITH FOLLOW-UPS**
- **Verification:** every original finding in scope is verified against its acceptance test, except the SEC-13 residual, which was not changed.
- **No regressions:**
  - 461 DB assertions pass, and `npm test` passes 175 of 175.
  - The legitimate flows work: `sec44`, the `sec60` extension and the `sec61` controls.
  - None of the new findings is made worse by merging. Each is a residual of the cycle-1 finding it extends.
- **Before launch:**
  - SEC-65 and SEC-66: single-editor bypasses of four-eyes and of the risk floor, the same class as the Medium follow-ups G1d set before launch.
  - SEC-60: report-based DoS with no admin alert.
  - SEC-61: a sign-up kill switch.
- **Next hardening pass:**
  - SEC-64, SEC-62, SEC-67, LOG-40 and LOG-41;
  - the privacy-notice corrections P-1 to P-10, with legal review.
