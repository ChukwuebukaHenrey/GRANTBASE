# Grantbase canonical specification

Status: **canonical** (Team A, task A1). Baseline checked against commit `d0acf2f` (engineering pack `7a8109d` plus coordination files).
This file is the single source of truth for scope, ownership of business rules, invariants and release gates. Detailed
behaviour stays in docs/01–12 and the migrations; where this file and a detailed doc disagree, the order of precedence is:
**migrations and tested code → this file → docs/01–12 → legal drafts**. A disagreement is a bug: record it in
[DECISION_LOG.md](DECISION_LOG.md) and fix the losing side.

Decisions referenced as `ADR-nn` are in [DECISION_LOG.md](DECISION_LOG.md). Test IDs are the ones printed by the suites
(`db/test/*.sql|sh`, `packages/*/test`, `apps/worker/test`, `scripts/test`); every ID below was checked by grep.

---

## 1. Product goal

A free, mobile-first discovery site for Nigerian students to find **verified** opportunities (scholarships, internships,
SIWES, fellowships, competitions, grants, graduate programmes, training and similar) across **all disciplines**, starting
with FUTO/Owerri and expanding nationally. Every public listing is checked against the organiser's own page with quoted
evidence. Core discovery is free forever; the service is funded by clearly labelled sponsorship that can never buy
verification, ranking, eligibility results or student data.

Success for the first release: 60–100 real, evidenced listings relevant to FUTO/Owerri students (docs/12 step 5), usable on
a low-end Android phone on a slow connection, with zero unverified or expired listings presented as open.

Non-goals for the initial build (founder directive): advanced funder intake, referrals, native apps, MCP products.

## 2. Actors

| Actor | Identity | Can | Cannot |
|---|---|---|---|
| Visitor | none (anon key, static pages) | browse, search, read listings, check fit on device, report, submit, subscribe, enquire | save, get reminders, call service functions (T16a–b) |
| Member | magic-link account, 18+ declaration (GB001) | save, reminders, calendar feed, delete account | see others' data (T05c, T16d–e, T21b) |
| Digest subscriber | email only, double opt-in | receive weekly digest, unsubscribe | — (no account needed) |
| Editor | `staff.role = 'editor'` | draft, publish low risk, publish others' medium risk, withdraw, resolve reports | publish high-risk/off-domain/quarantined, lower risk, reinstate, manage campaigns (T20a–b, T22a–b, T23a, T09e) |
| Admin | `staff.role = 'admin'` | everything an editor can + overrides, reinstate, campaigns, placements, payments | bypass evidence/deadline checks (GB023/GB024) |
| Organiser / funder | none in MVP | submit a listing, request correction/takedown by email (docs/legal/takedown.md) | self-publish (deferred: "advanced funder intake") |
| Sponsor | enquiry + campaign row, no login | buy labelled placements, receive aggregate reports | buy ranking, verification, verdicts or student data |
| Campus ambassador | none (submission `kind = 'ambassador'`) | submit listings, share digest link on WhatsApp manually | anything privileged |
| Worker / dispatcher / verify job | service key | call service functions | — trusted; see I20 for the boundary gap |
| Scheduler | pg_cron in Postgres | run 7 jobs in `db/cron.sql` (CR1) | hold state outside Postgres (ADR-13) |

## 3. Scope tiers

Tiers: **F** Foundational (must exist and be correct before any public release) · **M** MVP approved · **C** Commercial
validation experiment (built behind admin action, measured, can be switched off) · **Fu** Future (designed for, not built) ·
**D** Deferred by founder · **R** Rejected. "Built" = present in the repo at baseline.

| # | Capability / feature | Tier | Built? | Owner module | Notes |
|---|---|---|---|---|---|
| 1 | Postgres schema, RLS, guarded status, audit log | F | yes | `db/migrations/0001–0003` | status guard incomplete (I19) |
| 2 | Approved snapshots + hash-verified deploys | F | yes | `publish_cycle`, `mark_version_live`, `scripts/verify-deploy.ts` | ADR-14 |
| 3 | `/go` redirect: blocklist, allowlist, fail-closed, click filter | F | yes | `go_resolve`, `packages/platform decideRedirect`, Worker | ADR-14 |
| 4 | Editorial console (drafts, publish, withdraw, reports, submissions) | F | yes (not browser-tested) | `apps/site/src/pages/admin` | H1 adds e2e |
| 5 | Evidence preservation (quote ≤400 chars + URL + date; frozen in snapshot) | F | yes | `cycle_evidence`, `app.cycle_snapshot` | per-fact evidence not required (I3, ADR-31) |
| 6 | Editorial review: risk floor, four-eyes, admin for off-domain/fee/quarantine | F | yes | `publish_cycle`, `app.structural_risk`, `app.guard_risk`, `riskScore` | GB025/031/032/033/034 |
| 7 | Changed / expired / withdrawn handling | F | yes | `publish_cycle` (corrected), `expire_cycles`, `withdraw_cycle`, `submit_report` quarantine | gaps I4/I5/I19 |
| 8 | Magic-link accounts, 18+ gate, deletion | F | yes | Supabase Auth, `app.on_auth_user_created`, `delete_me` | ADR-24 under-18 policy |
| 9 | Outbox, quotas with reserve, dispatcher, retries | F | yes (dispatcher wrapper not run) | `outbox_*`, `packages/distribution` | ADR-13 |
| 10 | Retention jobs, consent ledger | F | yes | `retention_purge`, `consent` | gaps I11 |
| 11 | Taxonomy (17 disciplines, 18 types, 17 levels, 37 states) | F | yes | `0004_seed_taxonomy.sql`, `TYPE_LABEL` (C-TAX) | coverage ADR-25 |
| 12 | CI gates, monitoring, backups, secrets rotation | F | CI yes; monitoring/backups docs only | `.github/workflows`, docs/09 | build plan steps 7–8 |
| 13 | Opportunity source registry + check cadence | M | **planned (E1, migration 0006)** | `db/migrations/0006_*`, docs/13-sources.md | ADR-20 |
| 14 | Source collection permissions (per source) | M | planned (E1 registry field) | 0006 registry | ADR-20/21 |
| 15 | Ingestion | M | manual only (console + `submit_listing`) | admin console, A4 queue | no crawler in MVP (ADR-20) |
| 16 | Normalisation | M | partial: CHECKs, ISO codes, WAT display, slugify | 0001 CHECKs, `packages/catalogue` | |
| 17 | Deduplication of candidates/submissions | M | **planned (E1, deterministic)** | 0006 | ADR-23 |
| 18 | Deterministic eligibility, three-valued, on device | M | yes | `packages/eligibility` | docs/06 principles 1–5 |
| 19 | Browse, filters, Pagefind search, listing pages | M | yes (static) | `apps/site`, `packages/catalogue browse` | |
| 20 | SEO foundations: canonical, sitemap, JSON-LD, OG | M | canonical link + JSON-LD (with wrong facts); no sitemap or OG | F1 (wave 2) | I3 gap, ADR-37; category/state landing pages (design gap G1) are MVP-optional under F1 |
| 21 | Saves, reminders (7/2 days), calendar feed | M | yes | `save`, `plan_reminders`, `calendar_feed` | I18 gap |
| 22 | Weekly digest (double opt-in, thin-week skip) | M | yes | `subscribe_*`, `build_weekly_digest` | |
| 23 | Report a listing, two-reporter quarantine | M | yes | `submit_report` | |
| 24 | Submit a listing | M | yes | `submit_listing` | dedupe via E1 |
| 25 | Sponsor enquiry form | M | yes | `submit_enquiry`, `/advertise` | |
| 26 | Regional distribution (FUTO/Owerri seed, ambassadors, WhatsApp manual broadcast) | M | process only | editorial + docs/07 | ADR-27 |
| 27 | Honest click measurement (filtered clicks) | M | yes | `go_resolve`, `classifyUserAgent`, `packages/commercial` | no views, no placement attribution (I12) |
| 28 | Labelled placements on site and digest | C | DB + digest template only; site renders none | `placement`, `v_active_placement`, `emails.ts` | ADR-15, ADR-26 |
| 29 | Campaigns + Paystack payment webhook | C | yes | `campaign`, `record_payment`, Worker | ADR-33 |
| 30 | Sponsor reports (aggregate, defined metrics) | C | metric ladder + template; no job | `packages/commercial`, `sponsor_report` template | ADR-32 |
| 31 | Direct-sold display unit (sponsor creative, self-hosted, labelled) | C | no | new `placement.slot` | ADR-26, needs founder |
| 32 | Reporting foundations (internal ops queries, editorial throughput) | C | saved queries only | docs/09 | |
| 33 | Two-person eligibility encoding UI | Fu | schema only | `eligibility_spec` | docs/06 |
| 34 | Server-side "fits you" matching | Fu | schema only | `profile`, consent `profile_matching` | NDPA s.37 review |
| 35 | Telegram weekly post | Fu | `outbox.channel = 'telegram'` reserved | distribution | |
| 36 | Partner boards | Fu | `placement.slot`, enquiry product `board` | site | |
| 37 | Per-listing OG images | Fu | no | site build | weight budget |
| 38 | Controlled AI extraction (editor assist) | Fu | no | — | ADR-22: deferred, gated design |
| 39 | Automated source change detection | Fu | no | — | ADR-20, only where permission allows |
| 40 | Public data API with HMAC provenance refs | Fu | helper only (`provenanceRef`, unused) | `packages/platform` | ADR-16 |
| 41 | Self-serve data export (`member_export`) | Fu | runbook query "to add" | docs/09 | manual within 30 days in MVP |
| 41a | Digest preferences (interests, frequency) and digest web view | Fu | no | `build_weekly_digest`, consent purposes | design gap G14 |
| 41b | Hosting on paid plans (Supabase Pro, later Workers Paid / Brevo Starter) | F (cost) | no accounts yet | founder | ADR-38, needs founder; RISK R6/R7 |
| 42 | Advanced funder intake / organiser self-publishing | D | no | — | founder directive |
| 43 | Referrals | D | no | — | founder directive |
| 44 | Native apps | D | no | — | founder directive; site stays mobile web |
| 45 | MCP / agent products | D | no | — | founder directive |
| 46 | WhatsApp Business API automation, P4 partner emails | D | no | — | cost (docs/07) |
| 47 | Paid position in organic lists, search or "Closing this week" | R | — | — | ADR-15, advertising policy |
| 48 | Charging students for anything | R | — | — | I6 |
| 49 | Selling or sharing student data with organisations | R | — | — | I7 |
| 50 | AI or sponsorship as an input to eligibility verdicts | R | — | — | I2, docs/06 |
| 51 | AI publishing without a human approver | R | — | — | I8 |
| 52 | Fake "canary" records in the public catalogue | R | — | — | ADR-16, I14 |
| 53 | Transactional state in Workers KV | R | — | — | ADR-13 |
| 54 | Third-party ad networks / tracking cookies | R (founder to confirm) | — | — | ADR-26 |

## 4. Module boundaries

Rule (README contributor rule 1): a business rule lives in **one** SQL function or package with a test; pages only call it.

| Business rule | Owner (single source) | Consumers | Must not live in |
|---|---|---|---|
| Who may publish; evidence/deadline/fee/risk/four-eyes/domain/quarantine checks | `public.publish_cycle` (0003) | admin console | the console UI |
| Status transitions | `app.guard_cycle_status` trigger + `app.set_status` (0002/0003) | publish/withdraw/reinstate/submit_report/expire_cycles | any client |
| Risk floor (fee, off-domain, shortener) | `app.structural_risk` (0002) | `publish_cycle` | — |
| Text risk signals (fee wording, freemail, lookalike, gov claim) | `packages/catalogue riskScore` | admin console | SQL (it needs source text, which is not stored) |
| Risk may only go up for editors | `app.guard_risk` trigger | — | — |
| Public read model | `public.v_public_cycle` + `app.cycle_snapshot` | site build (`scripts/fetch-catalogue.ts`), `email_context`, digest | any page querying `cycle` |
| Catalogue sanity before deploy | `scripts/lib.ts checkCatalogue` | `deploy.yml` | — |
| Deploy verification | `scripts/lib.ts verifyDeploy` + `mark_version_live` | `deploy.yml` | — |
| Outbound redirect decision | `go_resolve` (data) + `packages/platform decideRedirect` (decision) | Worker `/go` | site pages |
| Link allowlist | `app.host_allowed` | `go_resolve`, `publish_cycle`, `structural_risk` | — |
| Human-vs-automated click classification | `packages/platform classifyUserAgent` + `go_resolve` (HEAD, burst) | Worker | — |
| Sponsor metric definitions | `packages/commercial` (`DEFINITIONS`, `NOT_MEASURED`, `buildReport`) | sponsor report template | ad-hoc queries |
| Placement read model | `public.v_active_placement` | site / digest (when built) | organic queries (ADR-15) |
| Eligibility verdict | `packages/eligibility engine.ts verdict()` | listing page "Check my fit" via `ui.ts fitView` | SQL, Worker, any AI |
| Verdict copy | `packages/eligibility ui.ts VERDICT_COPY` (U-02) | listing page | page markup |
| Deadlines in WAT, countdown, browse filter/sort | `packages/catalogue` (`formatDeadline`, `countdownLabel`, `browse`) | site build, emails | — (browse page duplicates the filter client-side; must mirror `browse`) |
| Expiry and archiving | `public.expire_cycles` (cron every 15 min) | — | — |
| Reminder planning | `public.plan_reminders` (cron hourly) | dispatcher | — |
| Digest selection and thin-week rule | `public.build_weekly_digest` (cron Thu 06:00 UTC) | dispatcher | — |
| Message dedupe, priority, reserve, suppression, consent at claim | `outbox.dedupe_key` UNIQUE + `outbox_claim` | dispatcher | dispatcher memory |
| Marketing compliance gate | `packages/distribution marketingCompliant` | `dispatchOnce` | — |
| Email rendering | `packages/distribution emails.ts buildEmail` + `templates.ts` | dispatcher | — |
| Subscriptions and consent ledger | `subscribe_request`, `subscribe_confirm`, `unsubscribe`, `set_reminder_consent`, `consent` table | Worker, account island | — |
| Account deletion | `public.delete_me` | account island | — |
| Retention | `public.retention_purge` (cron daily) | — | — |
| Payments → campaign activation | `public.record_payment` (idempotent by reference) | Worker `/webhooks/paystack` | — |
| Error copy for GB codes | `packages/platform errors.ts` (P-ERR) | site, console | — |
| Source registry, check cadence, duplicate candidates | **E1: migration 0006 + docs/13-sources.md** (planned) | admin console | AI (ADR-22) |

## 5. Invariants → enforcement → tests

Legend: **OK** enforced and tested · **PARTIAL** enforced but with a known hole or untested path · **GAP** not enforced or not
tested. "Probe" = reproduced by Team A on Postgres 16 with the pack's shim and migrations (scratch SQL, not committed; G2 owns
the formal repro). Each GAP is a candidate finding for the orchestrator to triage into `GB-F-nnn`.

| ID | Invariant | Enforcement point | Tests | Status / GAP |
|---|---|---|---|---|
| I1 | A sponsored opportunity cannot bypass verification | Placements reference a `cycle`; `v_active_placement` requires `app.cycle_is_public(cycle_id)`; campaigns/placements admin-only (`admin_rw`); no `sponsored` column on `cycle` (0001 note, ADR-15) | T14a, T14b | **PARTIAL.** GAP-1a: `cycle_is_public` reads row status, not snapshot existence; an editor can INSERT a cycle with `status='published'` (guard is BEFORE UPDATE only; probe) so a placement can point at a never-verified cycle. GAP-1b: `v_active_placement` also returns placements on **closed** cycles (probe). GAP-1c: separation of seller and editor (advertising policy) is policy only. |
| I2 | Payment cannot change eligibility | `verdict()` has no sponsorship input; placements never read by engine | AT-19, P-04 | OK |
| I3 | Unknown eligibility information never becomes invented fact | Three-valued engine with reasons/owners; unverified leaves cannot exclude; `funding_level`/`recurring`/`participation_mode` default `unknown`; deadline "Not announced" | AT-01, AT-02, AT-11, AT-12, AT-13, AT-15, P-01, P-02, P-03, U-01, U-03 | **PARTIAL.** GAP-3a: empty `levels`/`eligible_states` mean "no restriction" (docs/08) and render as "Any level", so "not recorded" is indistinguishable from "open to all". GAP-3b: listing renders `eligible_states` as "residents of …" though the field is not defined as residence (engine separates `state_of_origin`). GAP-3c: JSON-LD hard-codes `eventAttendanceMode: Online` regardless of `participation_mode`. GAP-3d: closed banner says "usually runs every year" regardless of `programme.recurring`. GAP-3e: `publish_cycle` needs ≥1 evidence row for *any* field, not per published fact (ADR-31). |
| I4 | Expired or withdrawn opportunities are never presented as active | `expire_cycles` every 15 min; `/go` returns 410 for closed/archived and blocks withdrawn; listing shows Closed banner; `browse()` hides non-published | T15i, T15j, T09b, B-01, W-03, R-01..R-06, E-04, D-07, T18 | **PARTIAL.** GAP-4a: an editor can UPDATE a withdrawn (or quarantined/archived) cycle to `closed`; the old snapshot becomes public again (probe). GAP-4b: countdown badges are computed at build time; no client refresh (`data-countdown` has no consumer) and no scheduled rebuild, so "N days left" goes stale between builds; client browse shows past-deadline cards until the post-expiry rebuild. GAP-4c: placements on closed cycles stay active (GAP-1b). |
| I5 | A fraudulent listing is not reachable through an outdated redirect | `/go` reads `edge_blocklist` and the latest snapshot on every request; `withdraw_cycle` blocks first in the same transaction; RPC timeout → interstitial without a link (fail closed) | T08a–e, T09b, T10c, T10d, T19, T20a, W-02, W-03, R-01..R-06 | **PARTIAL.** GAP-5a: an editor can lift a quarantine without an admin: `UPDATE status='draft'` then `publish_cycle` passes (GB032 only checks current status) and deletes the `reports:%` block (probe). GAP-5b: same path republishes a withdrawn cycle (GB022 bypass); `/go` stays blocked because the withdrawal block is not `reports:%`, but the page is public again (probe). |
| I6 | Core discovery is never paywalled | Structural: static pages need no login; Paystack exists only for campaigns; no paid student tier in schema | none | **GAP (untested).** Add an e2e assertion (H1) that browse, listing, fit check, digest sign-up work signed out with no payment UI. |
| I7 | Personal information is never exposed to unauthorised organisations | RLS on every table; service-only tables (consent, subscriber, suppression, event); views expose snapshot fields only; reports to sponsors are aggregate; no export path | T01b, T05a–c, T16a–e, T17e, T21b, T04e | OK for code paths. Note: sponsor report delivery (`campaign.report_token_hash`) not built yet; must stay aggregate-only (I12). |
| I8 | AI extraction cannot publish unsupported facts autonomously | No AI in the system. `publish_cycle` requires a staff `auth.uid()` (service role gets GB020); status guard | T02, T03, T04a | **PARTIAL.** GAP-8a: the service key can INSERT `publication_version` directly; with a cycle in status `closed` the injected snapshot is served by `v_public_cycle` (probe). Any future AI or ingestion component must never hold the service key (ADR-22, ADR-29). GAP-8b = GAP-3e. |
| I9 | Historical programme records are distinct from current cycles | `programme` (stable slug) vs `cycle` (`unique(programme_id, label)`); every publication versioned in `publication_version`; cycles cannot be deleted by staff (no DELETE grant) | T04b–d, T13a–b, S-01 | **PARTIAL.** GAP-9a: the DB allows several `published` cycles per programme but `checkCatalogue` fails the deploy when two share a slug (S-01): a valid publish breaks the next build (ADR-23). GAP-9b: listing shows one cycle only; past cycles are not listed although `/go` closed page links to "the listing and past dates". GAP-9c: archived cycles drop out of `v_public_cycle`, so a programme whose only cycle is archived loses its public page. |
| I10 | Duplicate notifications are prevented | `outbox.dedupe_key` UNIQUE on every producer; `FOR UPDATE SKIP LOCKED` claims; payments unique by reference; one open report per reporter per cycle | T07b, T09a, T10b, T11a–g, T12d, T15c, T17c, C1, N-01, N-03, D-01 | OK. Notes: withdrawal key `…:w` means a second withdrawal after reinstatement sends nothing (under-notify); confirmation emails (P0) are one per request, limited only by Turnstile + edge rate limit; `retention_purge` deletes dedupe rows after 30 days, so future producers must not have windows longer than 30 days. |
| I11 | Deletion and consent withdrawal propagate | `delete_me` (cascade, de-link clicks/events, skip pending mail); `unsubscribe` skips pending P3/P4 and records consent `false`; `plan_reminders` uses the latest consent; suppression checked at claim | T15f, T15g, T15h, T12e, T21a, T07a, T11c, T11e, W-07, W-12 | **PARTIAL.** GAP-11a: turning reminders off does not skip reminder rows already pending. GAP-11b: unsubscribed digest addresses stay in `subscriber` indefinitely (privacy draft says only a do-not-email entry is kept). GAP-11c: no retention rule for `submission`, `enquiry` contact emails or `report.note`. GAP-11d: `delete_me` leaves rows in `sending`. |
| I12 | Commercial metrics never present automated clicks as human applicants | Clicks from HEAD, bot, scanner, preview UAs and 10-second bursts are logged with `is_filtered`; `packages/commercial` reports "filtered clicks" with definitions and a `NOT_MEASURED` list including applications | T08c, T08d, W-04, platform "user-agent classes" test, commercial "report ladder" test | **PARTIAL.** GAP-12a: `click.placement_id` is never written (`go_resolve` has no placement argument), so per-placement clicks cannot be reported. GAP-12b: views are not instrumented (`track_event` has no caller) but the advertising policy and the sponsor-report preview promise "Listing views". ADR-32. |
| I13 | Public records are discoverable regardless of sponsorship | Organic queries never join placements; `browse()` takes no placement input; every published cycle gets a static page and Pagefind entry | T14b | OK. Note: no `sitemap.xml` yet (F1). |
| I14 | Fictional test opportunities never enter the production catalogue | ADR-16 (no canaries); test fixtures live only in `db/test` against a throwaway DB; shim "never run against Supabase"; staging and production never share a database (docs/01) | none | **GAP.** No automated guard. Add to `checkCatalogue`: reject reserved domains/TLDs (`example.com/.org/.net`, `*.test`, `*.invalid`, `*.localhost`) and fixture slugs; add a test. ADR-35. |
| I15 | Critical transactions use reliable consistency | ADR-13: quotas, outbox, dedupe, blocklist, payments are Postgres rows + constraints inside single SQL functions; `quota_counter` CHECK `used <= cap` | C1, C2, T09b, T11a–b, T15a–c | OK on plain Postgres. Supabase/PostgREST behaviour untested until staging (R3). Edge rate limit is approximate by design. |
| I16 | The app is usable when optional AI is unavailable | No AI dependency anywhere on the request, build or dispatch path | n/a | OK (vacuous). Binding rule for any future AI feature: off the request path, async, with a manual fallback (ADR-22). |
| I17 | Core discovery is usable on cheap phones and slow networks | Static pages work without JS; budgets in docs/05 and docs/11; no web fonts by default | none automated (manual QA step 9) | **GAP.** No automated weight/Lighthouse check (H1 in progress). Risk: `Base.astro` loads supabase-js on every page for the "Sign in/Account" label; Turnstile script loads on every listing page (ADR-36). |
| I18 | Unpublished edits never reach the public, `/go` or members | `v_public_cycle`, `go_resolve`, `email_context` read the approved snapshot (pack ADR "new") | T04d, T19, T17d, T17e | **PARTIAL.** GAP-18a: `calendar_feed` reads `cycle.deadline_at` and `programme.name` from the editable rows; `plan_reminders` times reminders from the editable `deadline_at` (ADR-30). |
| I19 | Cycle status changes only through the publishing functions | `app.guard_cycle_status` refuses `published`/`withdrawn`/`quarantined` outside `app.via_rpc` | T03, T09d, T09e, T20b | **GAP.** The guard is BEFORE UPDATE only and ignores `draft`, `in_review`, `closed`, `archived`; INSERT can set any status. Probes: quarantined→draft→publish by an editor; withdrawn→closed by an editor; insert as `published`. Root cause of GAP-1a, 4a, 5a, 5b (ADR-28). |
| I20 | Only an approved, hash-verified snapshot becomes the live page | `publish_cycle` writes version + SHA-256; `verifyDeploy` + `mark_version_live` mark live only on match | T13a, T13b, T17f, S-03 | **PARTIAL.** GAP-8a: service-key holders can write `publication_version` directly (ADR-29). |
| I21 | Every outbound redirect lands on an allow-listed host | `app.host_allowed` (org domain, subdomain, cycle `allowed_domains`); off-domain needs admin (GB031) | T08a, T08e, T20a, W-03 | OK |
| I22 | Every marketing email is compliant (unsubscribe link, List-Unsubscribe headers, never-charge line) and only to active subscribers | `marketingCompliant` in `dispatchOnce`; `outbox_claim` skips non-active recipients | D-03, E-05, T11e, N-04 | OK in code. Untested dependency: Brevo must pass custom `List-Unsubscribe` headers through (docs/research/VENDORS.md b1t); TEST on staging. |
| I23 | Every paid placement shows the word "Sponsored" | `OpportunityCard` `sponsored` prop; digest `sponsor_html` | E-06 | **PARTIAL.** Site renders no placements yet; when it does, add a page-level test. |

## 6. Data lifecycle

### 6.1 Cycle status (`cycle.status`, CHECK in 0001)

States: `draft`, `in_review`, `published`, `closed`, `withdrawn`, `quarantined`, `archived`. Public (in `v_public_cycle`,
`app.cycle_is_public`) = `published`, `closed` **and** at least one `publication_version` (the view's lateral join).

**Allowed transitions (canonical).** Anything not listed is forbidden; today only the rows marked † are enforced by SQL.

| From → To | Who / how | Side effects | Enforced today |
|---|---|---|---|
| (insert) → `draft` | editor via console (RLS `staff_rw`) | audit row | not enforced: INSERT accepts any status (I19) |
| `draft` ↔ `in_review` | editor (plain update) | audit row | allowed (unguarded) |
| `draft`/`in_review`/`published` → `published` | `publish_cycle` (all checks) | new version + hash, savers notified on deadline/link change, build queued | † |
| `closed` → `published` | `publish_cycle` (deadline extended) | as above | † |
| `quarantined` → `published` | `publish_cycle` **by admin** (GB032) | `reports:%` block lifted | † but bypassable via `draft` (I19) |
| `published` → `closed` | `expire_cycles` when `deadline_at < now()` and not rolling | build queued | not guarded (any editor can set `closed` from any state) |
| `published`/`closed`/`quarantined`/`in_review`/`draft` → `withdrawn` | `withdraw_cycle` (reason required, GB027) | blocklist first, savers emailed (P1), build queued, audit | † |
| `published` → `quarantined` | `submit_report` when ≥ 2 distinct open reporters | blocklist `reports:n`, build queued | † |
| `withdrawn`/`quarantined` → `in_review` | `reinstate_cycle` (admin, reason) | block removed; must pass `publish_cycle` again | † (GB029) |
| `closed`/`withdrawn` → `archived` | `expire_cycles` 30 days after deadline (or `updated_at`) | leaves the public view | not guarded |
| `archived` → anything | forbidden (GB022 for publish) | — | only `publish_cycle` refuses; direct updates allowed (I19) |

Remediation target (ADR-28): one SQL transition table checked by a BEFORE INSERT OR UPDATE trigger, INSERT only as
`draft`, public states only with a snapshot, `closed` only from `published`.

### 6.2 Other lifecycles

| Entity | States | Moved by |
|---|---|---|
| `publication_version.build_status` | `pending` → `building`/`failed` → `live` → `superseded` | `mark_build`, `mark_version_live` (mismatch → `failed`) |
| `report.status` | `open` → `confirmed`/`dismissed` | `resolve_report` |
| `submission.status` | `new` → `in_review` → `converted`/`rejected` | console (manual conversion in v1) |
| `subscriber.status` | `pending` → `active` → `unsubscribed`; any → `suppressed` | `subscribe_request`, `subscribe_confirm`, `unsubscribe`, `record_bounce` |
| `outbox.status` | `pending` → `sending` → `sent`/`skipped`/`failed`→`pending` (retry) → `dead` after 5 | `outbox_claim`, `outbox_complete`, `outbox_skip`, `outbox_recover_stuck` |
| `campaign.status` | `draft` → `awaiting_payment` → `active` → `ended`/`cancelled` | admin; `record_payment` activates when amount ≥ price |
| `eligibility_spec.verified` | `false` → `true` when a second person encodes the same rule | later phase (docs/06) |
| Source (E1, planned) | defined by migration 0006 / docs/13-sources.md | E1 |
| Member | created by signup trigger (18+) → deleted by `delete_me` (immediate) | Supabase Auth, `delete_me` |

### 6.3 Retention (from `retention_purge`, docs/02)

Click member link + token: 90 days → null. Click rows: 13 months. Sent/skipped/dead outbox: 30 days. Confirmation token:
purged on send. Account data: until `delete_me`. Consent ledger: kept (period for counsel). Gaps: GAP-11b, GAP-11c.

## 7. Performance and capacity budgets

Sources: docs/05 (global rules), docs/11 (token constraints), docs/01 and docs/09 (runtime), docs/07 (email), docs/10 (QA),
docs/12 (limitations).

| Budget | Value | Source | Checked by |
|---|---|---|---|
| Design viewport | 360 × 640; must work at 320 wide | docs/05 | H1 (planned) |
| First-load transfer, listing and browse pages | ≤ 150 KB, excluding the Pagefind index chunk | docs/05 | H1 (planned); none today |
| Web fonts | none until design asks; then one family, Latin subset, ≤ 40 KB, `font-display: swap` | docs/05, docs/11 | review |
| Hero illustration / header logo / email logo / OG image | ≤ 30 KB / SVG ≤ 4 KB / PNG ≤ 20 KB / 1200×630 ≤ 100 KB | docs/11 | review |
| Touch targets | ≥ 44 × 44 px (`--tap-min`) | docs/05, docs/11 | H1 (planned) |
| Accessibility | WCAG 2.2 AA; Lighthouse accessibility = 100 | docs/05, docs/10 step 9 | manual; H1 axe (planned) |
| Lighthouse performance on "Slow 4G" | ≥ 90 on `/`, `/browse`, one `/p/*` | docs/10 step 9 | manual |
| JavaScript off | static pages fully readable; filters inert; islands degrade to a link | docs/05 | H1 (planned) |
| `/go` latency | p95 ≤ 400 ms from Nigeria (else revisit topology) | docs/01, docs/09 | Worker analytics |
| RPC timeout on `/go` | 2.5 s, then interstitial (fail closed) | docs/01, Worker `supabaseDb` | W-02 |
| `/go` health alerts | 5xx > 1 % over 15 min; interstitial rate > 5 % | docs/09 | monitoring (step 7) |
| Load test before launch | 50 rps for 5 minutes on staging | docs/10 | manual |
| Publish → live | 5–12 minutes (dispatch ≤ 5 min, debounced builds per 2-minute bucket) | docs/01 | verify job |
| Withdrawal → `/go` blocked | immediate (same transaction) | docs/01 | T09b |
| Email | 275 automated sends per rolling day with up to 200 daily and weekly digests combined. Reserve 25 Brevo Free credits and protect P0/P1 capacity. | docs/07 | T11a–b, N-01, MQ01–10 |
| Pending P0/P1 older than 30 min | alert | docs/09 | saved query |
| Browse scaling | client-side filtering up to ~1,500 live listings, then paginate/Pagefind filters | docs/12 | — |
| Worker bundle | 19.7 KiB measured at bring-up | docs/12 | `wrangler deploy --dry-run` |
| Editorial SLAs | reports 2 working days (scam same day); submissions 5 working days; enquiries 2 working days; re-check queue alert > 20 items | docs/05, docs/09 | console queues |

## 8. Definition of done

### 8.1 Every change (any release)

1. `npm run typecheck`, `npm test`, `npm run test:db`, `python3 scripts/check-openapi.py`, `npm run check -w @grantbase/site` green in CI.
2. Business rule in SQL or `packages/*` with a test (README rule 1); new `GBnnn` code has copy (P-ERR).
3. Migrations append-only, applied to staging before code (docs/02, docs/09).
4. Every invariant the change touches still maps to an enforcement point and a test in §5; a new invariant is added there.
5. No personal data in logs; no secrets in the repo; commits without attribution trailers.

### 8.2 Release 0 — Foundation (staging only)

- Build-plan steps 1–4 done (accounts, staging deploy, compile, Playwright smoke).
- Staging vendor checks from docs/org/RISK_REGISTER.md: R9 (Paystack signature header), R10 (`verifyOtp` with `token_hash`), Brevo header pass-through (I22) and auth-email share of the Brevo cap (ADR-34).
- Hosting plan decided (ADR-38); production never on a plan that pauses or lacks backups.
- All **I19** transition rules enforced in SQL with tests (ADR-28), closing GAP-1a, 4a, 5a, 5b.
- GAP-8a closed (ADR-29) and GAP-18a closed (ADR-30).
- I14 guard in `checkCatalogue` with a test (ADR-35).
- Critical/High audit findings from G1/G2 fixed or explicitly accepted by the founder in the risk register.
- `npm audit` has no critical/high advisories (GB-F-002).

### 8.3 Release 1 — MVP launch (FUTO/Owerri)

- Release 0 done; E1 source registry and duplicate-candidate detection merged and tested.
- 60–100 real, evidenced listings; every one has a source registry entry; `checkCatalogue` passes.
- I3 rendering gaps (3a–3d) fixed; ADR-31 per-fact evidence rule in `publish_cycle`.
- I4 staleness fixed (client countdown refresh or daily rebuild; ADR-28 note) and GAP-9a resolved (ADR-23).
- I6 and I17 covered by automated tests (H1): signed-out journeys, 150 KB budget, 360/320 px, axe.
- SEO foundations (F1): sitemap, canonical, corrected JSON-LD.
- Monitoring and recovery (steps 7–8) live; restore drill done once.
- Legal: counsel-reviewed privacy, terms, advertising policy, takedown; under-18 decision recorded (ADR-24).
- All 10 manual QA steps (docs/10) pass on staging.

### 8.4 Release 2 — Commercial validation

- Release 1 done. Placements rendered on site with "Sponsored" word and test (I23); placements only on `published` cycles with a snapshot (GAP-1a/1b closed).
- Per-placement click attribution (GAP-12a) and honest views or no views claim (GAP-12b) per ADR-32.
- Seller/editor separation recorded per campaign (GAP-1c) at least as an audit field.
- Paystack live keys only after a replayed-webhook test on staging (manual QA step 8).
- Retention gaps 11a–11d closed.

## 9. Planned work that this spec relies on (wave 1, other teams)

| Task | What this spec assumes | Spec impact when merged |
|---|---|---|
| E1 `feature/source-registry` | Migration `0006_*` adds a source registry (per-source collection permission, check cadence, last checked) and **deterministic** duplicate-candidate detection for submissions/cycles; no AI; docs/13-sources.md; tests `db/test/40_*` | Fill §4 owner rows and §6.2 source lifecycle from 0006; map I10/dedupe tests |
| G1 / G2 audits | Independent findings; GAPs above are inputs, not a substitute | Orchestrator assigns `GB-F-nnn`; this matrix is updated to cite them |
| H1 e2e | Browser tests for journeys, 360/320 px, axe, page weight | Supplies tests for I6, I17, I23 |
| D1 platform | Astro major upgrade, Actions pinned | Re-run §7 budgets after upgrade |
| F1 SEO (wave 2) | sitemap, canonical, JSON-LD, OG | Closes GAP-3c; I13 sitemap note |
