# 02 · Database

Source of truth: `db/migrations/0001…0014` (0008 is the lifecycle area; 0009 is the pre-launch follow-ups documented below). This page explains them; if the two disagree, the migrations win and this page is a bug.

## Migration policy

- Migrations are append-only and numbered. Never edit one that has run in staging or production; add a new file.
- Every migration must pass `scripts/db-test.sh` (CI runs it against Postgres 16).
- Destructive changes use expand → migrate → contract across at least two deploys.
- `db/cron.sql` is applied per environment (it reads Vault secrets) and is idempotent.
- `db/test/00_supabase_shim.sql` creates the `anon`/`authenticated`/`service_role` roles and `auth.*` so tests run on plain Postgres. **Never run it against Supabase.**

## Core ideas

1. **Programme vs cycle.** A programme (`/p/{slug}`) is stable across years; a cycle is one intake with its own deadline and rules. Reminders and saves attach to cycles.
2. **Approved snapshots.** Editors edit rows freely. Nothing reaches the public until `publish_cycle` writes a `publication_version` with a frozen JSON snapshot and its SHA-256. The public view, the `/go` redirect target and the emails all read the snapshot, so an unpublished edit cannot leak or redirect anyone (T04d, T19). Since 0008 the time-driven jobs do too: `expire_cycles` closes on the approved deadline (rolling cycles with a final date included), and `plan_reminders` and `calendar_feed` read `v_public_cycle` (L01a–d, L22a). A version whose deadline has already passed is refused (GB050).
3. **Status changes only through functions.** A transition table (`app.cycle_transition_ok`, enforced by the `cycle_guard` trigger on INSERT and UPDATE) is the only way status moves; see [Cycle status machine](#cycle-status-machine) (T03, I01–I08).
4. **Transactional state lives only in Postgres** (ADR-13). Quotas, outbox, dedupe and blocklists are rows with constraints, never Workers KV.
5. **Paid placements are a separate model** (ADR-15). No `sponsored` column on cycles; organic queries never join placements.

## Tables

| Area | Table | Purpose |
|---|---|---|
| Taxonomy | `discipline`, `opp_type`, `study_level`, `ng_state` | Controlled lists (docs/08-taxonomy.md) |
| People | `staff` | Editors/admins (role check `editor`/`admin`) |
| | `member` | One row per account; created by trigger only if the sign-up declared 18+ (GB001) |
| | `profile` | Optional server-side profile (only with `profile_matching` consent) |
| Catalogue | `organisation` | Funder, with `official_domain` (the one site `/go` trusts for it, plus `www.`) and `allowed_subdomains` (admin-listed subdomains), used by the link allowlist |
| | `programme` | Stable identity, slug, type, 1–5 disciplines, our own summary |
| | `cycle` | One intake: dates (stored UTC, shown in WAT), benefit, fee, eligibility facts, links, status, risk |
| | `cycle_evidence` | Quote (≤ 400 chars) + URL + retrieved date for each fact; ≥ 1 required to publish |
| | `eligibility_spec` | Structured rule for the engine; `verified` only when a second person encoded it |
| | `publication_version` | Approved snapshot, hash, approver, build status, `verified_live_at` |
| | `edge_blocklist` | Cycles `/go` must refuse right now |
| | `report`, `submission` | Public reports and suggested listings |
| Workspace | `save`, `calendar_token` | Member saves (reminder days ⊆ {30,14,7,3,2,1}) and hashed calendar tokens |
| Distribution | `subscriber`, `consent`, `suppression` | Digest list (double opt-in; consent is written at confirmation), append-only consent ledger, never-email list (bounces, complaints) |
| | `marketing_optout`, `subscribe_request_log` | Hash of each unsubscribed address (the subscriber row is deleted); hashed subscribe attempts for the per-address and per-network limits (7 days) |
| | `outbox`, `quota_counter` | Message queue with priority P0–P4, unique dedupe keys and a hand-off stamp (`handed_at`); atomic counters |
| Measurement | `click`, `event` | Outbound clicks (with filter reason) and product events, pseudonymous |
| Commercial | `enquiry`, `campaign`, `placement`, `payment` | Sales pipeline, paid slots (always labelled "Sponsored"), Paystack records |
| Audit | `admin_event` | Every real change (no-op saves skipped) to `cycle`, `organisation`, `programme`, `cycle_evidence`, `eligibility_spec` and `source`, with actor and changed fields |
| | `app.content_author` | Internal: who last authored each cycle-level item of each cycle's snapshot (four-eyes, GB034). Not readable by API roles |
| | `app.content_author_entity` | Internal (0009): who last authored each programme- and organisation-level field, kept with the programme / organisation row so every cycle sees the real author (SEC-42). Not readable by API roles |
| | `click_overflow` | Click requests that were counted but not stored (per-source, per-day and Worker-limit caps), one row per cycle, Lagos day and reason (0009, SEC-47). Service role only |

## Access matrix (generated from the test database)

`anon` = logged-out browser, `authenticated` = signed-in browser. `service_role` bypasses RLS and is held only by the Worker, dispatcher and verify job.

| Table / view | RLS | anon | authenticated (table grant) | Policies |
|---|---|---|---|---|
| discipline, opp_type, study_level, ng_state | on | SELECT | SELECT | taxonomy_read |
| v_public_cycle, v_active_placement (views) | n/a | SELECT | SELECT | view filters to approved/active rows |
| save | on | – | SELECT, INSERT, UPDATE, DELETE | self_* (insert **and update** only to a public cycle, SEC-10b) |
| calendar_token, member | on | – | SELECT | self_read |
| profile | on | – | SELECT, INSERT, UPDATE | self_rw |
| staff | on | – | SELECT | own row, or admin |
| organisation, programme, cycle, eligibility_spec | on | – | SELECT, INSERT, UPDATE (cycle: content columns only; `organisation.official_domain`/`verified_*`/`allowed_subdomains` admin-only, GB040) | staff_rw |
| cycle_evidence | on | – | + DELETE | staff_rw |
| report, submission, enquiry | on | – | SELECT | staff_rw |
| publication_version, edge_blocklist, admin_event | on | – | SELECT | staff_read |
| outbox | on | – | SELECT | none: staff see no rows (no addresses, payloads or tokens, SEC-06); counts via `outbox_overview()` |
| click | on | – | – | none: service only (SEC-06) |
| campaign, placement | on | – | SELECT, INSERT, UPDATE | admin_rw |
| payment | on | – | SELECT | admin_read |
| consent, subscriber, suppression, quota_counter, event, marketing_optout, subscribe_request_log | on | – | – | none: service only |

The two views run with their owner's rights by design (they are the public read model). Supabase's advisor will flag them as "security definer views"; that is expected. Their `where` clauses are tested (T04).

## Functions

**Staff (callable by `authenticated`, role checked inside):** `publish_cycle`, `withdraw_cycle`, `reinstate_cycle` (admin), `resolve_report`, `outbox_overview` and `outbox_dead_letters` (redacted: counts, template, status, error; never addresses, member ids or payloads).
**Member:** `set_reminder_consent`, `my_settings`, `create_calendar_token`, `delete_me`.
**Service only:** `go_resolve` (6- and 7-argument forms), `submit_report`, `submit_listing`, `submit_enquiry`, `subscribe_request`, `subscribe_confirm`, `unsubscribe`, `record_bounce`, `outbox_claim`, `outbox_handoff`, `outbox_complete`, `outbox_skip`, `outbox_recover_stuck`, `plan_reminders`, `expire_cycles`, `build_weekly_digest`, `retention_purge`, `consume_quota`, `record_payment`, `track_event`, `calendar_feed`, `email_context`, `pending_versions`, `mark_build`, `mark_version_live`.
**Internal (`app` schema):** `is_staff`, `is_admin`, `cycle_is_public`, `host_allowed`, `url_host`, `canonical_host`, `browser_host`, `valid_https_url`, `valid_host`, `is_public_suffix`, `cycle_snapshot`, `structural_risk`, `snapshot_risk`, `risk_floor`, `authored_unapproved`, `enqueue_build`, `notify_savers`, `set_status`, `site_origin`, `sha256_hex`, plus the trigger functions.

All `security definer` functions pin `search_path = public, pg_temp`, and so do the 0007 invoker trigger functions. Since 0007, EXECUTE is revoked from PUBLIC/anon/authenticated on every `app` function, and from PUBLIC on functions the owner creates later (default privileges). Only these are granted: `is_staff`, `is_admin`, `cycle_is_public` (anon + authenticated, used by policies) and the pure link helpers `all_iso2`, `url_host`, `canonical_host`, `browser_host`, `host_allowed`, `valid_https_url`, `valid_host`, `is_public_suffix`, `site_host`, `title_tokens`, `trusted_writer` (authenticated: used by checks, index expressions and invoker triggers). Test I40a fails if any other function in `public` or `app` becomes executable by anon or authenticated.

**Trusted writer.** Triggers tell the migration owner (inside a SECURITY DEFINER function, or maintenance) from the API roles with `app.trusted_writer()`. API writes are checked; owner writes are trusted, because the owner can disable a trigger anyway.

### Cycle status machine

Enforced by `cycle_guard` (BEFORE INSERT OR UPDATE OF status). Anything not listed is refused with GB010 for every role, the owner included. API roles (the console, the Worker) may only move `draft ↔ in_review`; every other move happens inside a function.

| From → To | How |
|---|---|
| (insert) → `draft` | console; inserting any other status is refused (GB010) |
| `draft` ↔ `in_review` | editor, plain update |
| `draft`/`in_review`/`closed`/`quarantined` → `published` | `publish_cycle` (quarantined: admin only, GB032); `published` needs a `publication_version` |
| `published` → `closed` | `expire_cycles` |
| `draft`/`in_review`/`published`/`closed`/`quarantined` → `withdrawn` | `withdraw_cycle` |
| `published` → `quarantined` | `submit_report`: two open, uncleared **scam** reports from different reporter hashes on the same UTC day (the hash rotates daily, so one person on two days never counts twice). Releasing a quarantine marks its open reports cleared. |
| `withdrawn`/`quarantined` → `in_review` | `reinstate_cycle` (admin) |
| `closed`/`withdrawn` → `archived` | `expire_cycles` |
| `archived` → anything; `withdrawn` → `closed`/`draft`/`published` | never |

Public (`v_public_cycle`, `app.cycle_is_public`) = `published`/`closed` **and** at least one approved snapshot.

### Links are canonical (GB042)

API writes to `cycle.official_url`, `cycle.apply_url`, `cycle.allowed_domains`, `cycle_evidence.url` and `programme.official_home_url` must be plain https links: lowercase host of ordinary labels (punycode allowed, Unicode not), no userinfo, port, backslash, whitespace or control character, percent-escape, IP literal or trailing dot, at most 2,000 characters. `publish_cycle` re-checks the links for everyone, admins included. `organisation.official_domain` and source URLs have equivalent check constraints. `app.canonical_host` returns NULL (= not allowed) for anything ambiguous; `app.browser_host` reads a URL the lenient way browsers do and is used only to detect risk and secondary sources.

### Publishing rules (`publish_cycle`)

| Check | Error | Who can override |
|---|---|---|
| Caller is staff | GB020 | – |
| Not withdrawn/archived | GB022 | admin via `reinstate_cycle` first |
| ≥ 1 evidence quote | GB023 | nobody |
| Timed deadline, quoted WAT date, confirmed rolling admission or admin-verified open registration | GB024 | nobody |
| Risk = max(editor score, server floor) < 40 | GB025 | admin |
| Fee explained when a fee is charged | GB026 | nobody |
| Apply and official links are canonical https links | GB042 | nobody |
| Apply link on the organisation's own domain | GB031 | admin (the approved host is stored on the version and trusted by `/go`) |
| Risk 20–39: the publisher authored none of the content being approved (four-eyes) | GB034 | admin |
| Not quarantined, and no `/go` block | GB032 | admin |
| Editors may not lower a risk score (trigger) | GB033 | admin |

Server floor (`app.risk_floor`), computed at publish from the rows being approved, never from a column the editor controls:
- structural (`app.snapshot_risk`): fee required, **or fee wording** in the fee note, benefit, summary or any evidence quote (negations such as "no application fee" ignored), +50; link off the organisation's domain +25; URL shortener, judged by where a browser really goes, +20;
- never below the highest risk score of any other cycle of the same programme, or of any other cycle with the same apply link (a risk-0 clone inherits the original's score).

Text signals from the console's `riskScore` (freemail contact, look-alike names) can only push the score up. For editors the console keeps the higher of the saved and the previewed score.

**Four-eyes against the snapshot (GB034).** Every scalar field and every evidence quote of the snapshot has an author: the last person who changed the value or who first added the quote. Cycle fields, eligibility rules and evidence are recorded per cycle in `app.content_author`; since 0009 programme fields (name, summary, type, disciplines, recurring, origin country) and organisation fields (name, domain) are recorded against the programme / organisation row in `app.content_author_entity` (SEC-42), so a new intake created by someone else does not take over the earlier author's text. Text that another publication of the same programme (or organisation) has already approved is not "being approved" again; removing a quote is recorded too. For risk 20–39 a non-admin may publish only if they authored none of the items that differ from the last approved snapshot (all items, for a first publication) and removed none. A console save that changes nothing (including deleting and re-inserting the same evidence) authors nothing, so a second editor can review and publish (LOG-14). Authorship before 0007 is unknown ("legacy"); for those items the old rule applies (any edit of the cycle since the last approval).

**Organisation domain (GB040, GB060, GB061).** Only an admin can set or change `organisation.official_domain`, `verified_at`, `verified_by` and `allowed_subdomains`; the first three are stamped with the admin and the time. The change is audited. Since 0009 the domain may not be a public suffix (`com.ng`, `github.io`) or a shared / user-content site (Google Forms and Sites, `forms.gle`, `forms.office.com`, `*.wixsite.com`, `*.blogspot.com`, link shorteners, `netlify.app`, `vercel.app`, `pages.dev`, …; list in `app.is_shared_host`): GB060, for admins and the migration owner too. `allowed_subdomains` may hold only proper, non-shared subdomains of the domain (GB061).

**Which hosts are trusted (GB031, SEC-44).** For an organisation, `app.host_allowed` trusts the exact `official_domain`, its `www.` twin and the hosts in `allowed_subdomains`; any other subdomain is NOT trusted. A shared host is never trusted by host, even if listed. A link on an untrusted host needs an admin at publish (GB031), and the approval is stored on the version as `offdomain_url`, the **exact link** (`app.url_exact`: host, path without trailing slash, query; no fragment): another form on the same host, or the same form with another query, needs an admin again. Approvals recorded before 0009 were host-wide; 0009 narrowed each to the link that version sent people to. Live listings that used a subdomain under the old rule were added to `allowed_subdomains` by the migration so they keep working.

**Evidence links (GB062, SEC-49).** Evidence links render as direct links on the page, so at publish each one must be on a trusted host (as above), be the approved apply link, or have been approved by an admin; otherwise the publish is refused (GB062). An admin's publish records the off-site evidence links on the version (`evidence_approved`, exact links) and later versions of that cycle may keep them.

**Risk inheritance (SEC-43).** `risk_floor` raises a cycle to the highest `risk_score` of any other cycle of the same programme or with the same link, where "the same link" is `app.link_key`: host (case, `www.`/`m.`, default port ignored) plus path (case and trailing slashes ignored); query and fragment removed.

**Verified eligibility rules (GB041).** For API writers the encoder (`encoded_by`) is whoever wrote the rule, taken from the session, not from the request. `verified = true` needs a different signed-in person (`second_encoded_by = auth.uid()`) who leaves the rule unchanged; changing a verified rule requires dropping `verified` first.

**Snapshots (GB045).** `publication_version` rows are created only inside `publish_cycle` (owner + transaction flag) and their content (snapshot, hash, approver, risk, approved off-domain host and link, approved evidence links) is never rewritten.

### `/go` contract (`go_resolve`)

`go_resolve(p_cycle uuid, p_token text, p_ip_hash text, p_ua_class text, p_is_head boolean, p_channel text [, p_placement bigint [, p_net text]])`, service role only. The six-argument form is the seven-argument one with `p_placement = NULL`, and the seven-argument form is the eight-argument one with `p_net = NULL`. The Worker (0009) uses the eight-argument form: `p_placement` is non-null only when `?p=<id>.<sig>` verified, and `p_net` is a daily hash of the visitor's network prefix (IPv4 /24, IPv6 /48). `p_ua_class = 'limited'` means the Worker's per-IP limiter said not to log this request: the decision is computed, nothing is stored (`click_overflow` counts it). (`placement.id` is a bigint.)

Returns `{"found": false}` for an unknown or never-published cycle; otherwise, from the **latest approved snapshot**:

| Key | Meaning |
|---|---|
| `found`, `status`, `slug` | live status of the cycle; programme slug from the snapshot |
| `url` | redirect target (apply link, else official link) |
| `official_domain` | the snapshot's organisation domain (canonical) or null |
| `allowed_domains` | canonical hosts also trusted for the Worker's re-check: the organisation's `allowed_subdomains`, plus the host of a link an admin approved for exactly this link (the snapshot's own `allowed_domains` column is no longer a source of trust) |
| `allowed` | the target is a canonical https link on `official_domain` (or `www.`), on a listed subdomain, or exactly the link an admin approved |
| `blocklisted` | an `edge_blocklist` row exists |
| `risk_score` | max(editor score, risk at approval, structural risk of the snapshot) |
| `published_hours_ago` | hours since the current target link was first approved |
| `outcome` | `redirect`, `interstitial` (risk ≥ 20 and under 72 h), `closed`, or `blocked` |
| `logged` | false when the day's click-logging cap for this cycle was reached |

The Worker re-parses `url` itself against `official_domain`/`allowed_domains` before any 302 and fails closed.

**Click ledger.** One `click` row per request, with `outcome` and the Lagos day (`wat_day`). The token is kept only if it matches `^[A-Za-z0-9_-]{1,64}$` (the Worker applies the same rule); the channel only if it matches `^[a-z0-9_-]{1,20}$` (else `other`). `placement_id` is stored only for an active placement of this cycle. A click is *unfiltered* (human, delivered) only if none of these applies; the first reason wins: HEAD (`head`); bot, scanner, preview or prefetch user agent; same `ip_hash` on this cycle within 10 s (`burst`); outcome not `redirect` (`blocked`, `closed`, `interstitial`); 30 or more unfiltered clicks in the trailing 60 s from the same network (`cycle_burst`; the network is `p_net`, so one network cannot decide which clicks another network gets; callers that send no network keep the earlier cycle-wide rule). Storage caps (0009, SEC-47), each per cycle per Lagos day: one source (`ip_hash`; the Worker hashes an IPv6 address's /64) is stored at most 100 times (`ip_cap`); filtered requests at most 2,000 rows in all (`filtered_cap`, quota key `go_filtered:<cycle>`); delivered, unfiltered clicks at most 10,000 (`day_cap`, key `go_click:<cycle>`), consumed by unfiltered clicks only, so a HEAD or bot flood cannot use up the day. A request past a cap is still redirected; it is not stored but counted in `click_overflow` (reasons `ip_cap`, `filtered_cap`, `day_cap`, `rate_limited`), so totals stay right.

False-positive risk: a genuine spike of more than 30 people a minute on one listing (a large WhatsApp broadcast, a newsletter send) is filtered as `cycle_burst`, and clicks beyond 10,000 a day are not recorded. Reports then under-count; they never over-claim. None of these rules ever blocks the redirect.

`pending_versions()` lists the latest version of each **published or closed** cycle still awaiting post-deploy verification; withdrawn, quarantined and archived cycles are not waited for.

## Error codes

| Code | Raised by | Meaning |
|---|---|---|
| GB001 | sign-up trigger | Account without the 18+ declaration |
| GB010 | status guard | Status changed outside the publishing functions |
| GB020 | staff functions | Not staff / not admin |
| GB021–GB026 | `publish_cycle` | See table above |
| GB027 | `withdraw_cycle`, `reinstate_cycle` | Reason missing |
| GB028 | `resolve_report` | Outcome not `confirmed`/`dismissed` |
| GB029 | `reinstate_cycle` | Cycle not withdrawn/quarantined |
| GB030 | member functions | Not signed in |
| GB031–GB034 | publishing | See table above |
| GB040 | `organisation` trigger | Official domain or verification set by a non-admin |
| GB041 | `eligibility_spec` trigger | `verified` without a different signed-in second encoder, or a verified rule changed |
| GB042 | link triggers, `publish_cycle`, check constraints | Link or host is not a canonical https address |
| GB043 | `source` trigger | Source URL, kind or primary flag changed by a non-admin |
| GB044 | `source` trigger and check | Source registered on a public suffix (`edu.ng`, `github.io` …) |
| GB045 | `publication_version` trigger | Version written outside `publish_cycle`, or an approved snapshot rewritten |
| GB046–GB049 | – | Reserved for the publishing-integrity area |
| GB050 | `publication_version` trigger (0008) | The approved deadline has already passed: a past deadline is never published as open, rolling or not |
| GB051–GB059 | – | Reserved for the lifecycle and notifications area |
| GB060 | `organisation` trigger | Official domain is a public suffix or a shared / user-content site |
| GB061 | `organisation` trigger | An allowed subdomain is not a proper, non-shared subdomain of the official domain |
| GB062 | `publish_cycle` | An evidence link is off the organisation's own sites and no admin approved it |
| GB063–GB069 | – | Reserved for the pre-launch area |

User-facing copy for each code: `packages/platform/src/errors.ts`. Test P-ERR fails if a code is raised without copy.

## Retention (run daily by `retention_purge`)

Policy text: docs/legal/privacy.md "How long we keep it". Tests: db/test/60_lifecycle.sql (S09, S19, R01–R03).

| Data | Kept | Then |
|---|---|---|
| Click member link + token | 90 days | set to null (pseudonymised) |
| Click rows beyond the daily cap | – | not stored (10,000 per cycle per Lagos day) |
| Click rows | 13 months | deleted |
| Sent / skipped / dead outbox rows | 30 days after sending (creation, if never sent) | deleted |
| Confirmation tokens | never stored in the outbox: issued by `outbox_claim` at send time, only its hash is kept on the subscriber | – |
| Account data | until the member deletes it | `delete_me` removes it immediately, including the address, payload and member id of **every** outbox row (sent logs too); queued and claimed messages are cancelled, and the dispatcher's `outbox_handoff` check refuses a claimed one |
| Digest subscription | until unsubscribed | the subscriber row is deleted at once; only `sha256(address)` stays in `marketing_optout` (an old link still answers "unsubscribed"); bounced/complained addresses stay in `suppression` |
| Unconfirmed subscription requests | 30 days after the confirmation email | deleted |
| Subscribe attempt log (hashed address and network) | 7 days | deleted |
| Consent ledger | life of the service + limitation period (legal to confirm) | kept as evidence (subject id only, also after deletion) |

## Indexes

`0005_indexes.sql` covers every foreign key used in a hot path plus the burst filter, quota count, digest fan-out and verification queue. `db/test/30_explain.sql` proves the three hottest paths use their indexes.

## Registration without an exact closing time

- For a published date without a time, select **Closing date only** and quote the organiser under `deadline`. The calendar date stays visible through that day in Lagos. It never creates a timed calendar event or reminder.
- For live registration without a closing date, verify the organiser domain and open the registration page. An admin records an `open_status` quote on the verified domain, selects **Open when checked**, then publishes. Verify the current intake separately before making any cohort claim.
- In **Weekly registration checks**, open each listing before the displayed review time. Revisit the source, update the evidence and publish again if registration remains open. The new quote must be newer than the last review and less than a day old. After seven days, staging blocks the application link. The 15-minute expiry job hides the listing for review. Withdraw it if the organiser confirms closure.
- The two new modes leave `deadline_at` empty and `rolling` false. No timed reminders are queued. Reapply `db/staging-go.sql` on staging after migrations 0013 and 0014.
