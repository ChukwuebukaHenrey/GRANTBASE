# Decision log

Owner: Team A (architecture). ADR-style. Statuses: **Decided** (binding; implement as written), **Needs founder** (a
genuine cost, legal or scope choice the founder must make; a recommendation is given), **Superseded**.
Scope tiers, invariants (I1–I23) and GAP ids refer to [CANONICAL_SPEC.md](CANONICAL_SPEC.md).

## Needs founder input (short list)

| ADR | Question | Recommendation | Blocks |
|---|---|---|---|
| ADR-24 | May under-18 students subscribe to the digest (and later hold accounts), and with what parental-consent safeguard? Decide with counsel. | Keep 18+ for accounts and the digest at launch; under-18s browse and check fit without giving data. | Release 1 legal sign-off |
| ADR-26 | Allow third-party ad networks / programmatic display ads? | No for MVP and commercial validation; sell direct, labelled units only. | Commercial validation plan |
| ADR-38 | Pay for hosting from public launch (Supabase Pro about US$25/month; later Brevo Starter and Workers Paid as volume grows)? | Yes for Supabase Pro before public launch; staging may stay on Free. | Release 1 (RISK R6) |

Everything else below is Decided at architecture level. Items that need **counsel** (not a founder product choice) are
marked "counsel" and already sit in docs/legal/README.md.

---

## Part 1 — Decisions carried from the engineering pack

### ADR-13 Transactional state lives only in Postgres
- **Decision:** quotas, outbox, dedupe keys and the edge blocklist are Postgres rows with constraints, mutated inside SQL functions; never Workers KV. Edge rate limiting is approximate abuse control only.
- **Rationale:** KV is eventually consistent; duplicate sends, double spends and stale blocks are exactly the failures the invariants forbid.
- **Affected:** `outbox`, `quota_counter`, `edge_blocklist`, `consume_quota`, `outbox_claim`. Tests C1, C2, T11a–g, T09b.
- **Status:** Decided (pack). Supports I10, I15.

### ADR-14 Every publication is a versioned snapshot with a hash; the live site is verified against it
- **Decision:** `publish_cycle` freezes `app.cycle_snapshot` into `publication_version` with SHA-256; pages carry `gb-version`/`gb-hash`; `verifyDeploy` + `mark_version_live` mark a version live only on a match.
- **Affected:** `publication_version`, `scripts/lib.ts`, `deploy.yml`. Tests T13a–b, T17f, S-02, S-03.
- **Status:** Decided (pack). Gap: service key can write versions directly (ADR-29).

### ADR-15 Paid placements are a separate read model
- **Decision:** no `sponsored` column on `cycle`; placements live in `campaign`/`placement` and `v_active_placement`; organic queries never join them.
- **Affected:** 0001, 0002, `packages/catalogue browse`. Tests T14a, T14b, AT-19, P-04.
- **Status:** Decided (pack). Gaps GAP-1a/1b (ADR-28).

### ADR-16 No fake "canary" records; API provenance via HMAC references
- **Decision:** never seed fictional listings into the public catalogue to detect scraping; if a data API ships, attribute republished data with `provenanceRef(clientId, cycleId)`.
- **Affected:** `packages/platform provenanceRef` (unused today; API is Future tier).
- **Status:** Decided (pack). Extended by ADR-35 (I14).

### ADR-17 Domain logic in UI-independent packages
- **Decision:** rules live in `packages/*` (tested in Node) or SQL; Worker, dispatcher and site import them.
- **Status:** Decided (pack). Note: `/browse` re-implements `browse()` filtering client-side over card data attributes; it must mirror `browse()` and be covered by H1.

### ADR-18 (pack, unnumbered) `/go` and emails read the approved snapshot, never the editable row
- **Status:** Decided (pack). Gap: `calendar_feed` and `plan_reminders` still read the editable row (ADR-30).

### ADR-19 (pack, unnumbered) Publishing guards are enforced in SQL, not only in the UI
- **Status:** Decided (pack). Gap: the status guard covers only three target states on UPDATE (ADR-28).

---

## Part 2 — New decisions (founder directive vs pack, and gaps found)

### ADR-20 Opportunity source registry and ingestion
- **Context:** the directive asks for a source registry, collection permissions and ingestion. The pack ingests only by hand: editors type listings into `/admin`, and the public can suggest one through `submit_listing` (queue A4, manual conversion). There is no record of *where* opportunities come from, how often a source is re-checked, or whether automated collection is permitted. `cycle.last_checked_at` and the "Needs re-check (30+ days)" queue exist per cycle, not per source.
- **Options:** (a) keep manual entry only; (b) add a source registry (organisation/page, collection permission, check cadence, last checked, owner) driving the editorial queue, with manual entry; (c) automated crawler/scraper feeding drafts; (d) partner feeds/APIs.
- **Decision:** (b) for MVP, delivered by E1 as migration `0006_*` with docs/13-sources.md. Ingestion remains human: an editor opens the source, creates or updates a draft, pastes evidence. Public submissions and ambassador submissions enter the same queue and are matched against the registry and existing programmes by E1's deterministic duplicate-candidate check. (c) is Future and only for sources whose registry permission allows automated fetching (ADR-21). (d) is Future (needs partner agreements).
- **Rationale:** cost near zero; editorial throughput for 60–100 launch listings does not need automation; keeps I8 trivially true; gives the re-check cadence a home.
- **Affected:** E1 (0006, db/test/40_*), admin console queues (wave 2), CANONICAL_SPEC §4/§6.2.
- **Status:** Decided.

### MVP amendment to ADR-20 (2 Dec 2026)

The founder requires automated source collection for MVP. The first supported connector is scheduled RSS/Atom for exact, explicitly approved sources. The existing registry remains the source of permissions and provenance. An admin approves each feed and decides which collected leads can progress to a staff draft. Staff still verify official evidence and publish through the existing SQL gate. See [docs/13](13-sources.md#scheduled-feed-collection).

### ADR-21 Source collection permissions
- **Context:** the directive asks for "source collection permissions". The pack quotes ≤ 400 characters per fact with a link (docs/legal/takedown.md) and summaries are written in-house; there is no per-source record of terms of use or robots rules.
- **Options:** (a) treat every source as link-and-quote only; (b) record a permission level per source: `manual_only` (default), `automated_fetch_allowed` (terms/robots checked, evidence URL stored), `partner_feed` (written agreement); (c) fetch everything automatically.
- **Decision:** (b), as a field in E1's registry, default `manual_only`. No component may fetch a source automatically unless its level allows it. Quoting length stays ≤ 400 characters (DB CHECK). Whether quoting is fair dealing under the Copyright Act 2022 is an open **counsel** question (docs/legal/README.md).
- **Affected:** E1 registry, any future change-detection job.
- **Status:** Decided (counsel item already open).

### ADR-22 AI extraction
- **Context:** the directive asks for controlled AI extraction "where justified", with budgets and fallbacks, and invariants I8 (no autonomous publication) and I16 (usable without AI). The pack has no AI; docs/06 allows AI only to help an editor draft a rule, never at match time.
- **Options:** (a) build AI extraction into MVP; (b) defer, but fix the design so it can be added safely; (c) reject permanently.
- **Decision:** (b) — Future tier, not in MVP. Revisit when editorial throughput is the bottleneck (for example a submissions backlog older than the 5-working-day SLA for 4 consecutive weeks, measured from `submission.created_at`). When built, the gated design is mandatory:
  1. Runs off the request path, editor-triggered, asynchronous; the manual flow is unchanged and is the fallback (I16).
  2. Writes only to a separate `extraction_candidate` table (proposed field, value, verbatim source span, source URL, model id, cost). It cannot write `cycle`, `cycle_evidence`, `eligibility_spec` or `publication_version`, and never holds the service key (ADR-29); it gets a dedicated role with insert on its own table only.
  3. An editor accepts each field individually; acceptance copies the verbatim span into `cycle_evidence` (≤ 400 chars). Unaccepted fields stay unknown (I3). Publication still requires `publish_cycle` by a staff user (I8).
  4. Never used for eligibility verdicts or rule verification (docs/06 principle 1; Rejected tier row 50).
  5. Budget: monthly spend cap and daily call cap enforced in Postgres (`quota_counter`, ADR-13); when exhausted the feature disables itself and the console shows the manual form.
  6. Only sources whose registry permission allows automated processing (ADR-21).
- **Rationale:** zero cost now; launch volume is small; the main risk the product exists to prevent (invented or fraudulent facts) is the main failure mode of extraction.
- **Affected:** none now; future migration, admin console.
- **Status:** Decided (deferral). Founder informed; no input needed unless the founder wants it in MVP.

### ADR-23 Deduplication model
- **Context:** the directive asks for deduplication. The pack has three dedupe layers but not the one the directive means: (1) identity — `programme.slug` UNIQUE and `cycle unique(programme_id, label)`; (2) messages — `outbox.dedupe_key` UNIQUE, one open report per reporter per cycle, payments unique by reference; (3) builds — `checkCatalogue` refuses two *published* cycles sharing a slug (S-01). Nothing detects that a submission, or a new draft, is the same opportunity as an existing programme. Also, the DB allows two published cycles per programme while the build rejects it (GAP-9a), and `bySlug()` shows one cycle per programme.
- **Options for identity:** (a) one live cycle per programme, enforced in SQL; (b) allow overlapping live cycles and render all of them on the programme page.
- **Decision:**
  - Candidate detection: E1's deterministic rules (normalised official URL host+path, organisation + normalised title, deadline proximity) produce *candidates* for an editor to merge or reject; never automatic merges; no AI.
  - Identity: (a) for MVP. Add a partial unique index "at most one `published` cycle per programme" (migration 0007+, after E1), so the DB and `checkCatalogue` agree; publishing a new intake requires the previous one to be closed or withdrawn. Overlapping intakes (rare: biannual programmes) are handled by closing the old cycle first. Revisit (b) with the programme-history page (GAP-9b).
- **Affected:** E1 (0006), remediation migration 0007+, `scripts/lib.ts`, `apps/site/src/lib/data.ts`.
- **Status:** Decided.

### ADR-24 18+ accounts vs students under 18
- **Context:** accounts are 18+ (GB001, `member.is_adult CHECK`), and the digest form asks for 18+ until counsel decides (docs/04, docs/legal). Many new 100-level students are 16–17, and the taxonomy includes `secondary` and `pre_university` study levels, so part of the audience cannot save, get reminders or subscribe. The NDPA 2023 requires parental consent for processing a child's data; counsel must confirm the mechanism.
- **Options:** (a) keep 18+ for accounts and digest (status quo); under-18s browse, search and check fit on device with no data collected; (b) allow under-18 digest subscriptions with a parental-consent step; (c) allow under-18 accounts with verifiable parental consent.
- **Decision (recommended):** (a) for Release 1. Under-18 use stays fully supported for discovery (I6). Do not add age-inferring features. Revisit (b) after counsel advice if demand from 100-level students is visible (submissions/enquiries mentioning age, digest drop-off at the 18+ checkbox).
- **Affected:** `app.on_auth_user_created`, `/account`, `/subscribe`, docs/legal/privacy.md §Children.
- **Evidence added:** RISK R8 and docs/research/MARKET_ASSUMPTIONS.md §2 (NDPA treatment of under-18s is a HYPOTHESIS until counsel confirms).
- **Status:** **Needs founder** (with counsel).

### ADR-25 Multidisciplinary taxonomy coverage
- **Context:** 17 disciplines in `0004_seed_taxonomy.sql` (`general` + 16), 18 opportunity types, 17 study levels; the `discipline.parent` column exists but every seeded row has no parent. Coverage is broad, but FUTO's School of Environmental Sciences (architecture, building, surveying, urban and regional planning, estate management, quantity surveying) has no clear home (`environment` = "Environment and climate", `engineering`, `arts_design` all fit partially). Pharmacy, nursing, veterinary fall under `medicine_health`; mathematics/statistics under `sciences`. `web3` is a narrow top-level code. Separately, docs/08 says a discipline is shown when it has ≥ 15 live listings **or** 3 new in 14 days, but `disciplineVisible()` uses **and**, and `/browse` does not call it at all (it lists every discipline present).
- **Options:** (a) keep the 17 codes; (b) add `built_environment` as a top-level code now, use `parent` for sub-disciplines later; (c) restructure the taxonomy.
- **Decision:** (b). Add `built_environment` ("Architecture, building and planning") in an append-only migration (0007+); codes stay permanent; `web3` is kept (codes are never removed) but editors prefer `computing` unless the opportunity is explicitly Web3. Fix the visibility rule to the documented **or** and call `disciplineVisible` from `/browse`, or change docs/08 — the code owner chooses, but they must agree, and a test pins the chosen rule.
- **Affected:** migration 0007+, `scripts/gen-taxonomy-doc.sh` regenerates docs/08, `packages/catalogue`, `apps/site/src/pages/browse.astro`.
- **Status:** Decided.

### ADR-26 Display advertising
- **Context:** the directive says the site is funded by "clearly labelled sponsorship/advertising" and mentions display advertising. The pack sells only direct placements (`home_featured`, `browse_inline`, `digest_slot`, `channel_post`), each tied to a verified cycle, and the site does not render any yet. The privacy draft promises "no advertising or tracking cookies"; the page budget is 150 KB; the static CSP allows scripts only from self and Turnstile.
- **Options:** (a) direct-sold placements of verified opportunities only; (b) add a direct-sold display unit (sponsor-supplied static image and line, hosted by Grantbase, labelled "Sponsored", linked through `/go`-style tracking, no third-party script); (c) third-party ad networks (AdSense or programmatic).
- **Decision (recommended):** (a) in MVP as built; (b) as a Commercial-validation experiment, subject to the same labelling (I23), weight budget (I17), and a rule that the advertised destination passes the allowlist/risk checks; (c) rejected for now — it needs tracking cookies and third-party scripts (contradicts the privacy notice and CSP), adds page weight on cheap phones, and serves ads Grantbase cannot verify, which is the scam vector the product protects against (I1, I5).
- **Affected:** `placement.slot` CHECK (new slot in 0007+), site components, docs/legal/advertising-policy.md, CSP. Slot positions, counts and pages are still unspecified (docs/design/IA_AND_JOURNEYS.md gap G7); Teams C/F specify them before any placement is sold.
- **Status:** **Needs founder** (revenue model: confirm no ad networks).

### ADR-27 Region: FUTO/Owerri first
- **Context:** the directive starts regionally. The pack seeds "60–100 real, verified FUTO/Owerri-relevant listings" (docs/12 step 5), has `ng_state` with zones, `cycle.eligible_states`, `cycle.distribution_markets` (snapshotted but unused) and manual WhatsApp broadcast by campus ambassadors. `/browse` has no state filter although `browse()` supports `state`.
- **Options:** (a) geo-gate the catalogue to the region; (b) national catalogue, regional editorial and distribution focus; (c) separate regional sites.
- **Decision:** (b). The catalogue never hides a public record by region (I13). Regional focus is editorial (source registry prioritises sources relevant to FUTO/Imo students, `IM` state) and distribution (ambassadors, WhatsApp manual broadcast, digest). A state/zone filter on `/browse` is MVP-optional and must reuse `browse()`. No schema change.
- **Affected:** E1 registry priority field (if E1 adds one), editorial seed, `/browse`.
- **Status:** Decided.

### ADR-28 Complete the cycle status state machine in SQL (found gap)
- **Context:** `app.guard_cycle_status` refuses only `published`/`withdrawn`/`quarantined` and only on UPDATE. Reproduced on Postgres 16 with the pack's shim: an editor can (1) move a quarantined cycle to `draft` and publish it, lifting the `reports:%` block without an admin (bypasses GB032); (2) move a withdrawn cycle to `draft` and republish its page (bypasses GB022; `/go` stays blocked); (3) set a withdrawn cycle to `closed`, re-exposing its last snapshot; (4) INSERT a cycle with status `published` (no evidence, no snapshot). `v_active_placement` also accepts closed cycles. Breaks I1, I4, I5, I19.
- **Options:** (a) extend the guard list; (b) an explicit allowed-transition table checked by a BEFORE INSERT OR UPDATE trigger; (c) revoke UPDATE(status) from `authenticated` entirely and route every change through functions.
- **Decision:** (b) + (c): revoke column UPDATE on `status` (and INSERT with non-draft status) from `authenticated`; all transitions go through SQL functions using the transition table in CANONICAL_SPEC §6.1; `v_active_placement` requires `status = 'published'` and an existing `publication_version`; `app.cycle_is_public` checks for a snapshot. Tests: one per forbidden transition, plus the four probes above as regression tests. Also schedule a daily rebuild (or a client countdown refresh) so countdown badges cannot go stale (GAP-4b).
- **Affected:** remediation migration 0007+, `db/test`, admin console (no direct status writes today, so no UI change expected).
- **Status:** Decided (for I* remediation; G2 to confirm independently).

### ADR-29 Service-key trust boundary
- **Context:** `service_role` has all table privileges and bypasses RLS. Reproduced: a service-key holder can INSERT a `publication_version` and, with the cycle in `closed`, have arbitrary content served by `v_public_cycle`. The key sits in the Worker, the dispatcher and the verify job. Any future ingestion or AI worker given this key could publish without a human (I8, I20).
- **Options:** (a) accept and limit key distribution; (b) a trigger on `publication_version` INSERT requiring the `app.via_rpc` flag set only inside `publish_cycle`, plus the ADR-28 status trigger applying to every role; (c) separate least-privilege roles per component.
- **Decision:** (b) now; (c) for any new component. Rule: no new component receives the service key; it gets a role with EXECUTE on the specific functions it needs.
- **Affected:** migration 0007+, `db/test`, docs/01 table "Holds".
- **Status:** Decided.

### ADR-30 Calendar feed and reminders read the approved snapshot
- **Context:** `calendar_feed` reads `cycle.deadline_at` and `programme.name`; `plan_reminders` uses `cycle.deadline_at`. Unpublished edits therefore leak into members' calendars and reminder timing, contrary to ADR-18 (I18).
- **Decision:** both read the latest snapshot (via `v_public_cycle` or the `publication_version` join) and only for `published` cycles. Add a test mirroring T19 for the ICS feed.
- **Affected:** 0007+, `db/test`. **Status:** Decided.

### ADR-31 Evidence per published fact; "not recorded" is not "no restriction"
- **Context:** `publish_cycle` requires one `cycle_evidence` row of any field (GB023). Benefit, levels, states, nationalities and fee can be published with no quote. Empty `levels`/`eligible_states` mean "no restriction" (docs/08) and render as "Any level", so an editor who does not know cannot say so (I3). The listing labels `eligible_states` as "residents of", while the engine distinguishes state of origin from residence.
- **Options:** (a) keep one-quote minimum; (b) require evidence for each non-empty material field (deadline unless rolling, fee, each eligibility field, benefit) and render a field without evidence as "Not stated — check the official page"; (c) per-field `known` flags.
- **Decision:** (b). New GB code(s) in `publish_cycle` with copy in `errors.ts`; listing renders "No restriction listed" only when evidence for that field exists, otherwise "Check the official page"; relabel `eligible_states` as "State of origin" or add a separate residence field — the data owner must define which one the column means before launch (docs/02 update).
- **Affected:** 0007+, `packages/platform/src/errors.ts`, `apps/site/src/pages/p/[slug].astro`, console evidence field list.
- **Status:** Decided.

### ADR-32 Honest commercial measurement
- **Context:** `go_resolve` filters automated clicks well (T08c, T08d), but `click.placement_id` is never written and `track_event` has no caller. The advertising policy and the sponsor-report preview promise "Listing views" and "Unique clickers"; `packages/commercial` defines `token_unique_clicks` with a caveat that WhatsApp tokens are shared.
- **Decision:** (1) attribute clicks to placements by a validated `pl` parameter on `/go` checked against `v_active_placement`; (2) until views are instrumented without client tracking (e.g. aggregate edge analytics, labelled "page views", never "people"), reports and the advertising policy must not claim views; (3) "unique clickers" is renamed to the defined "distinct tracking tokens" wording; (4) reports never mention applicants (already in `NOT_MEASURED`).
- **Affected:** `go_resolve`, Worker `/go`, `packages/commercial`, docs/legal/advertising-policy.md, `scripts/render-email-previews.ts` sample rows.
- **Status:** Decided (Commercial-validation tier; blocks Release 2).

### ADR-33 Payments
- **Context:** Paystack webhook and `record_payment` are built and tested (T15b, T15c, W-08); campaigns are admin-managed.
- **Decision:** Commercial-validation tier. First campaigns may be invoiced manually or via a Paystack payment link carrying `campaign_id` metadata; live keys only after the staging replay test (docs/10 step 8) and after confirming which signature header the live account sends (`x-paystack-signature` today; possibly a timestamped v2 header, RISK R9). Fees: 1.5% + N100, capped at N2,000 per charge (docs/research/VENDORS.md d3). WHT/invoice wording is a **counsel** item (docs/legal/README.md).
- **Status:** Decided.

### ADR-34 Notifications and channels
- **Context:** directive asks for subscriptions, reminders and digests. Pack: reminders (P1, 7/2 days), corrections and withdrawals (P1), weekly digest (P3, thin-week skip), WhatsApp manual, Telegram reserved.
- **Decision:** as pack for MVP. Close GAP-11a (skip pending reminders when consent is withdrawn) and note that a second withdrawal after reinstatement is not re-notified (dedupe key `…:w`); change the key to include the withdrawal event id if re-notification is wanted. WhatsApp Business API stays Deferred (cost).
- **Email capacity (RISK R7, docs/research/VENDORS.md b4/c6):** Brevo free allows 300 emails/day and the digest goes out on one day, so the limit binds at about 250 active subscribers. Supabase Auth magic links sent through Brevo SMTP use the same daily cap, but the dispatcher's `sentToday` counts only `outbox` rows, so auth mail can silently consume the P0/P1 reserve. Decision: set `EMAIL_DAILY_CAP` to the plan cap minus an auth allowance (start at 50) until auth mail uses a separate sender; when active subscribers pass 200, spread the digest over two send days or move P3 to a paid tier (cost folded into ADR-38). Accept both snake_case and camelCase Brevo webhook event names, and verify on staging that custom `List-Unsubscribe` headers survive (I22).
- **Status:** Decided.

### ADR-35 Test data never reaches production
- **Context:** I14 has no automated guard. ADR-16 bans canaries; fixtures use `example.org` and `.test` addresses in throwaway DBs.
- **Decision:** `checkCatalogue` rejects reserved example domains/TLDs and known fixture slugs, with a test; staging seeds live only in the staging project (docs/01); seed scripts refuse to run when `SITE_ORIGIN` is the production origin.
- **Affected:** `scripts/lib.ts`, `scripts/test`. **Status:** Decided.

### ADR-36 Low-end device budget enforcement
- **Context:** budgets exist (docs/05, docs/11) but are checked only manually. `Base.astro` imports supabase-js on every page to switch "Sign in" to "Account"; every listing page loads the Turnstile script eagerly.
- **Decision:** H1 adds an automated transfer-size check (≤ 150 KB first load for `/`, `/browse`, one `/p/*`) and 360/320 px checks to CI. Load supabase-js only on pages that need a session (`/saved`, `/account`, `/admin`, `/auth/callback`) and lazily on the listing page's Save action; load Turnstile when the report form is opened.
- **Affected:** `apps/site/src/layouts/Base.astro`, `p/[slug].astro`, H1 tests. **Status:** Decided.

### ADR-37 Contradictions inside the pack (docs vs code) — resolution
Each row: what disagrees, which side wins, who fixes. Migrations and tested code win unless the row says otherwise (docs/02 rule).

| # | Contradiction | Winner | Fix |
|---|---|---|---|
| 1 | docs/08: discipline visible with ≥ 15 live **or** 3 new in 14 days; `disciplineVisible()` uses **and**; `/browse` does not use it | decide in ADR-25 | code + test, regenerate docs/08 |
| 2 | docs/02 core idea 3 and T03 imply status changes only via functions; guard covers 3 states on UPDATE only | doc intent | ADR-28 |
| 3 | ADR-18 ("emails read the snapshot") vs `calendar_feed`/`plan_reminders` reading editable rows | doc intent | ADR-30 |
| 4 | docs/legal/privacy.md: after unsubscribing only a do-not-email entry is kept; code keeps the `subscriber` row (email, token hash) indefinitely | privacy notice | retention rule in `retention_purge` or suppression entry (GAP-11b) |
| 5 | Advertising policy and sponsor-report preview report "views"; nothing counts views | code (no views) | ADR-32 |
| 6 | docs/05 card copy "Closes in 5 days"/"Rolling"; `countdownLabel` returns "5 days left"/"Rolling deadline" (emails use "Closes in N days") | docs/05 (copy spec) | change `countdownLabel` + test |
| 7 | `/go` closed page links to "the listing and past dates"; listing shows one cycle, no past dates | code | change copy now; history page later (GAP-9b) |
| 8 | docs/05 closed banner "usually runs every year" regardless of `programme.recurring` | data | show only when `recurring` is `annual`/`biannual` (GAP-3d) |
| 9 | Listing JSON-LD always `eventAttendanceMode: Online` and type `Event`; `participation_mode` may be in person/unknown | data | F1 fixes JSON-LD (GAP-3c) |
| 10 | Listing labels `eligible_states` "residents of"; engine and profile use state of origin | undefined | ADR-31 |
| 11 | DB allows several published cycles per programme; `checkCatalogue` fails the build when two share a slug | ADR-23 | partial unique index |
| 12 | docs/02 access matrix "save insert only for published cycles"; policy uses `app.cycle_is_public`, which includes `closed` | code (saving a closed cycle is harmless) | doc wording |
| 13 | docs/01 table says the Worker "never redirects without a database answer" — true; docs/05 S4 says the interstitial shows "the official URL" when the DB is unreachable, but with no DB answer the Worker has no URL and shows only "Back to the listing" | code (fail closed is safer) | docs/05 S4 wording |
| 14 | 0001 comments refer to phase "G0" (profile, eligibility_spec) that no doc defines | — | replace with "later phase (docs/12)" in the next doc pass (comments in applied migrations are not edited) |
| 15 | docs/05 S3 asks for "level, course and state" for the fit check; the S7 profile form has level, state of origin, citizenship and no course (design gap G5), though the engine supports `field_of_study` | docs/06 engine | add field of study to the on-device profile, or change the S3 copy |
| 16 | docs/09 says operations are "free-tier"; Supabase Free pauses after 7 quiet days and has no downloadable backups (RISK R6) | vendor facts | ADR-38 |

- **Status:** Decided (each row fixed by its owner in wave 2).

### ADR-38 Hosting plan for production
- **Context:** docs/09 sizes operations on free tiers. Supabase Free pauses a project after 7 days of low activity and offers no downloadable backups (RISK R6, docs/research/VENDORS.md c4/c5). A paused production database means `/go` serves interstitials and forms return 503 until someone restores it, and a lost database cannot be recovered. Brevo free caps email at 300/day (ADR-34). Cloudflare Workers Free has a 10 ms CPU limit and 100k requests/day; Pages Free allows 500 builds/month.
- **Options:** (a) launch entirely on free tiers and rely on daily activity to avoid pausing; (b) Supabase Pro (about US$25/month) from public launch, everything else free until a measured trigger; (c) paid tiers everywhere from day one.
- **Decision (recommended):** (b). Staging may stay on Free. Upgrade triggers are measured, not guessed: Brevo when active digest subscribers pass 200 (ADR-34); Workers Paid (US$5/month) when daily `/go` requests exceed 50k or CPU-limit errors appear; batch publishes before the Pages build limit bites. Rough cost: launch about US$25–35/month, regional about US$90–165/month (docs/research/VENDORS.md §3).
- **Affected:** docs/09 (drop the "free-tier" claim), build plan step 1, RISK R6/R7.
- **Status:** **Needs founder** (recurring cost).

### ADR-39 Normal apply path: redirect after the on-page notice; interstitial only on risk
- **Context:** design gap G4 asks whether the common apply path is a silent redirect or always an interstitial. Code: `decideRedirect` returns 302 for a healthy, published, allow-listed listing and the interstitial only when the database is unreachable or risk ≥ 20 within 72 hours of publication (R-01..R-06). The listing's action card already says "You will leave Grantbase for {host}. Grantbase never charges you."
- **Options:** (a) keep the pack behaviour; (b) always show the interstitial.
- **Decision:** (a). An extra page and tap on every apply costs time and data on slow networks (I17) and trains people to click through warnings, which weakens the interstitial when it matters (I5). Design S3's action card as the common case and S4 as the exception.
- **Affected:** docs/05 S3/S4 (no change), Team C design. **Status:** Decided.
