# Audit G2: business-logic correctness

Independent adversarial audit by Team G, task G2. Branch `audit/logic`, based on `7ab0924` (the engineering pack import).
This audit reads code as evidence and does not change product code. Every expectation comes from the spec text: README, docs/02, 05, 06, 07, the founder invariants in the brief, and, where the spec is silent, the domain. No expectation was copied from the implementation.

## How to reproduce

```bash
npm ci
node --test audit/repro/logic/eligibility.repro.test.ts audit/repro/logic/pipeline.repro.test.ts
PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres bash audit/repro/logic/sql/run-sql.sh
```

- **Node tests.** A failing `LOG-nn` test means the finding is confirmed: the observed behaviour differs from the spec, and the failure message gives the observed value. A passing `SOUND` test means the rule was checked independently and holds.
- **SQL repros.** `run-sql.sh` builds a fresh database, `gb_audit_g2_logic`, from the Supabase shim and migrations 0001–0005 only, with none of the CI fixtures. Each statement runs in autocommit, so `now()` advances between statements the way it does between real requests. Each check prints `VIOLATION <id>` or `SPEC-HOLDS <id>` with the observed values.
- **Recorded results.** `audit/repro/logic/observed-node.txt` (39 tests: 31 fail as findings, 8 pass as sound) and `observed-sql.txt` (29 violations, 4 holds).
- **Baseline.** `TEST_DB=gb_audit_g2 bash scripts/db-test.sh` passes, with all 85 assertions plus the concurrency, cron and EXPLAIN checks. `npm test` also passes (96 tests). None of the existing tests catch the findings below. The last section explains why.
- **Environment note.** The local Postgres 16 cluster was down at the start of the audit and was started with `pg_ctlcluster 16 main start`.

The repro tests are not wired into CI. They live in `audit/repro/logic/` and are not matched by the `npm test` globs.

## Findings summary

| ID | Severity | Status | Title |
|---|---|---|---|
| LOG-01 | High | CONFIRMED | Unpublished deadline edits drive expiry, reminders and calendar feeds (both directions) |
| LOG-02 | High | CONFIRMED | An editor lifts a quarantine or a withdrawal without an admin by editing `status` directly |
| LOG-03 | High | CONFIRMED | One editor self-certifies every publishing safeguard input (org domain, risk by cloning, "verified" rules); org edits unaudited |
| LOG-06 | High (latent) | CONFIRMED | The eligibility engine turns unknown vocabulary into a definite "Doesn't match", a false "meets", or a crash |
| LOG-04 | Medium | CONFIRMED | Countdown badges and "Closing this week" freeze at build time; there is no scheduled rebuild or client refresh |
| LOG-05 | Medium | CONFIRMED | `checkCatalogue` freezes the site on legitimate states and lets an empty catalogue through |
| LOG-07 | Medium | CONFIRMED | "Preferred" criteria are evaluated as TRUE, so they block under NOT and satisfy ANY |
| LOG-08 | Medium | CONFIRMED (spec gap) | Age is checked against "today" (UTC date) unless the editor remembered `as_of` |
| LOG-10 | Medium | CONFIRMED | "Doesn't match" reasons contradict the verdict (met alternatives listed, NOT failures unnamed) |
| LOG-11 | Medium | CONFIRMED | Late saves plan several reminders at once with false "Closes in 7 days" subjects |
| LOG-12 | Medium | CONFIRMED | Reminders are not re-planned when a deadline is corrected |
| LOG-13 | Medium | CONFIRMED | "Two independent reporters" can be one person on two days; one new report re-quarantines a cleared listing |
| LOG-14 | Medium | CONFIRMED | Four-eyes (GB034) blocks the legitimate second editor when publishing through the console |
| LOG-15 | Medium | CONFIRMED | `/go` disagrees with publishing: admin-approved links are blocked; the interstitial ignores structural risk and republishes |
| LOG-16 | Medium | CONFIRMED | Click ledger: refused clicks count as delivered, no placement attribution, a phone brand classed as a bot, UTC days |
| LOG-17 | Medium | CONFIRMED | Digest "New this week" includes re-checked old listings; one item counts twice toward the thin-week rule |
| LOG-21 | Medium | CONFIRMED | Post-deploy verification is circular and exits 0 when a version never goes live |
| LOG-22 | Medium | CONFIRMED | Rolling cycles with a final date never close; past-deadline cycles publish as open |
| LOG-09 | Low | SUSPECTED | An unverified leaf that is true supports "You meet the listed criteria" |
| LOG-18 | Low | CONFIRMED | A second withdrawal of the same cycle is never told to savers (dedupe key) |
| LOG-19 | Low | CONFIRMED | Payments: currency ignored; instalments never activate a campaign; nothing flags either |
| LOG-20 | Low | CONFIRMED | A correction email for a cycle withdrawn before dispatch says "Rolling (no fixed deadline)" |
| LOG-23 | Low | CONFIRMED | Outbox is at-least-once: a lost completion re-sends; a late failure report un-sends |
| LOG-24 | Low (latent) | CONFIRMED | Active placements keep promoting a cycle after it closes |
| LOG-25 | Low | CONFIRMED (by reading) | Programme pages disappear 30 days after close; old shared `/p/` links 404 |
| LOG-26 | Low | SUSPECTED | Catalogue fetch has no pagination; the default PostgREST row cap would silently truncate the site |

Severity reflects the real consequence today. "Latent" means the code path is shipped but the producing workflow is a later phase, such as encoding verified rules or rendering placements.

---

## Findings

### LOG-01 · Unpublished deadline edits drive expiry, reminders and calendar feeds — High · CONFIRMED

- **Invariant.** docs/02 core idea 2: "Nothing reaches the public until `publish_cycle` writes a `publication_version` … an unpublished edit cannot leak or redirect anyone." Invariant 4: expired listings are never shown as active.
- **Evidence.**
  - `db/migrations/0003_functions.sql:362`: `expire_cycles` filters on `cycle.deadline_at`, the editable row.
  - `:348–351`: `plan_reminders` joins `cycle c … c.deadline_at`.
  - `:410` with `:405`: `calendar_feed` returns `c.deadline_at`.
  - All three read the draft row, not `publication_version.snapshot`.
- **Reproduction.** `sql/10_reminders.sql`:
  - LOG-01a: a draft typo sets the deadline in the past, and `expire_cycles(now())` closes a listing whose approved deadline is 20 days away. `v_public_cycle.status = closed`, and `/go` returns "closed".
  - LOG-01b: a drafted extension that has not been approved keeps a listing `published` and redirecting 2 days after its approved deadline.
  - LOG-01c: a draft that moves the deadline earlier queues reminders `:1`, `:2` and `:7` for a deadline that is publicly 20 days away.
  - LOG-01d: the calendar feed shows the draft deadline.
- **Root cause.** The snapshot model covers the public view and `/go`, but not the three time-driven jobs, which read the live row.
- **Impact.**
  - Users: a listing can close early, so students cannot apply, or stay open past its real deadline. Savers get "Closes tomorrow" emails whose body shows a date 3 weeks away, because the body comes from `email_context`, which reads the snapshot.
  - Technical: editor drafts become production state.
  - Commercial: trust.
- **Alternatives.**
  1. Have `expire_cycles`, `plan_reminders` and `calendar_feed` read `(snapshot->>'deadline_at')::timestamptz` and `rolling` from the latest `publication_version`, for example through `v_public_cycle`. **Recommended.**
  2. Hold deadline edits in a separate draft table until publish.
  3. Block deadline edits on published cycles except inside `publish_cycle`.
- **Acceptance test.** With a published deadline D and a drafted deadline D′ ≠ D, `expire_cycles`, `plan_reminders` and `calendar_feed` behave exactly as for D at every `p_now`. Run the repro in reverse.
- **Residual risk.** Closing still lags by up to 15 minutes (the cron cadence). `/go` does not check the deadline itself (see LOG-22).

### LOG-02 · An editor lifts a quarantine or a withdrawal without an admin — High · CONFIRMED

- **Invariant.** docs/02 publishing rules: GB022, "Not withdrawn/archived … admin via `reinstate_cycle` first"; GB032, a quarantined cycle needs an admin. Invariant 5: a withdrawn or fraudulent listing stays unreachable.
- **Evidence.**
  - `0002_security.sql:29–37`: `guard_cycle_status` only guards transitions **to** `published`/`withdrawn`/`quarantined`, never transitions away from them.
  - `0003:52`: GB022 and GB032 at `:72` test the **current** status.
  - `0003:83`: `publish_cycle` deletes the `reports:%` edge block.
- **Reproduction.** `sql/20_status_bypass.sql`:
  - LOG-02a: an editor runs `update cycle set status='draft'` on a quarantined cycle, which returns "OK draft". `publish_cycle` then returns OK. The status is `published`, the blocklist is empty, and `go_resolve` reports `blocklisted=false`.
  - LOG-02b: the same works on a withdrawn cycle. The status goes to `in_review` and then to `published`, and the public view lists it as open while `/go` still 410s.
- **Root cause.** The status guard checks the target state instead of the transition.
- **Impact.**
  - Users: a listing two people reported as a scam returns to the site and `/go` redirects to it again.
  - Commercial: this defeats the main fraud control, and the action leaves only a generic `UPDATE` audit row.
- **Alternatives.**
  1. Turn the trigger into a transition whitelist: any change away from `withdrawn`/`quarantined`/`archived` requires `via_rpc`. Also allow editors only `draft↔in_review` and `published→closed` through a function. **Recommended.**
  2. Revoke `UPDATE(status)` from `authenticated` and route every status change through functions.
  3. Have `publish_cycle` refuse whenever an `edge_blocklist` row exists, unless the caller is an admin.
- **Acceptance test.** As an editor, any `UPDATE cycle SET status` on a withdrawn or quarantined cycle raises GB010. `publish_cycle` by an editor on a cycle with any blocklist row raises GB032.
- **Residual risk.** A compromised admin account remains a single point of failure.

### LOG-03 · One editor self-certifies every publishing safeguard input — High · CONFIRMED

- **Invariant.**
  - GB031: "Apply link on the organisation's own domain."
  - "Risk = max(editor score, structural floor)."
  - GB033: editors may not lower risk.
  - docs/06: a rule is "`verified` only when a second person encoded it".
  - Overall, no single editor can publish an unvetted link.
- **Evidence.**
  - `organisation.official_domain` is the anchor for `host_allowed` in `0002:16–19`, `structural_risk` (`:52–57`), GB031 (`0003:67–70`) and `/go` (`0003:181`). Any editor can insert or update it (RLS `staff_rw`, `0002:165`). `organisation.verified_at` is never consulted.
  - The audit trigger exists only on `cycle` (`0002:70`).
  - `risk_score` is remembered per row. An editor can `INSERT` a fresh copy of the cycle with risk 0.
  - `eligibility_spec.verified` is a free boolean with no check that `second_encoded_by` is set and different.
  - Text signals from `riskScore` (look-alike domains, freemail, "processing fee") exist only in the browser (`admin/index.astro:100–124`). An editor who pastes no source text submits a score of 0.
- **Reproduction.** `sql/25_trust_anchor.sql`:
  - LOG-03a: an editor creates org "Mastercard Foundation" with domain `mastercadfdn.org`, plus a cycle on that domain, and publishes it alone. `structural_risk=0`, `verified_at` is NULL, and `/go` returns `allowed=true`.
  - LOG-03b: lowering a 30 score fails with GB033, but cloning the row with risk 0 and publishing alone succeeds.
  - LOG-03c: a self-"verified" eligibility spec is accepted.
  - LOG-03d: `admin_event` only ever records `cycle`.
- **Root cause.** The safeguards trust inputs that the same actor controls. Four-eyes applies to a score that the actor chooses.
- **Impact.**
  - Users: a malicious or compromised editor account, or an honest typo in a domain, can publish a phishing or fee-scam link with a direct 302 and no interstitial.
  - Commercial: severe reputational harm.
- **Alternatives.**
  1. Treat `official_domain` as admin-only and audited, and only trust it when `verified_at` and `verified_by` are set and `verified_by` differs from the publisher. Compute the text-risk floor server-side from stored evidence quotes. Enforce `verified ⇒ second_encoded_by IS NOT NULL AND <> encoded_by`. **Recommended.**
  2. Require an admin to publish any cycle whose organisation was created or changed by the publisher within the last N days.
  3. Make `risk_score` per programme or organisation so that clones inherit it.
- **Acceptance test.** Rerun the repro: all four checks hold.
- **Residual risk.** Two colluding editors could still publish a bad link. Server-side text scoring is heuristic.

### LOG-04 · Countdowns and "Closing this week" freeze at build time — Medium · CONFIRMED

- **Invariant.** docs/05 global rule: a countdown badge sits beside each date. Invariant 4: expired listings are not shown as active, and urgency must not be stated wrongly.
- **Evidence.**
  - `[slug].astro:8,30` and `OpportunityCard.astro:17–18` compute `countdownLabel(deadline, now)` at build time.
  - No script reads `data-countdown`. The test walks `apps/site/src` and finds none.
  - `.github/workflows/deploy.yml:3–6` builds only on push, dispatch or manual trigger. `db/cron.sql` has no periodic build. Builds happen only after publish, withdraw, quarantine or expiry.
  - The home page computes `closing` (the `browse(...closing:'week')` call) and `live` at build time.
- **Reproduction.** `pipeline.repro.test.ts` LOG-04: built on 10 Feb, the page still says "2 days left" on 12 Feb, when the correct label is "Closes today".
- **Impact.**
  - Users: a student reads "2 days left" on deadline day. The WAT date shown next to it is correct, but the badge is what people scan. "Closing this week" omits items that entered the window after the last build.
  - Commercial: low.
- **Alternatives.**
  1. Add a tiny client script that recomputes `[data-countdown]` with `countdownLabel` on load. **Recommended**, together with alternative 2.
  2. Add a daily scheduled build at 00:05 WAT.
  3. Render dates only, with no relative labels.
- **Acceptance test.** A page built at T and viewed at T+2d shows `countdownLabel(deadline, T+2d)`.
- **Residual risk.** Visitors with JavaScript off still see the build-time label, so keep the daily build.

### LOG-05 · `checkCatalogue` freezes the site on legitimate states and lets an empty catalogue through — Medium · CONFIRMED

- **Invariant.** docs/05 S1: an empty catalogue fails the build and "the old site stays". docs/02: one programme spans many cycles, and `programme.recurring` allows `biannual`. Withdrawals must reach the site.
- **Evidence.**
  - `scripts/lib.ts:29`: two published cycles that share a programme slug cause an error. `publish_cycle` allows this, and the error only surfaces in the GitHub build log.
  - `:34`: when the catalogue shrinks below half of a previous count of at least 20, the build fails. The previous count comes from the live site's `catalogue-meta.json`, which never updates while builds fail, and there is no override.
  - `:34`: when the previous count is `null` (a fetch failure is swallowed in `fetch-catalogue.ts:11`) or below 20, an empty `rows` array passes.
- **Reproduction.** `pipeline.repro.test.ts` LOG-05a/b/c. Note that the existing S-01 asserts the duplicate-slug refusal as desired behaviour.
- **Impact.** One legitimate publish, such as next year's intake opened while this year's is still open, or a seasonal archive wave, stops every later build. Withdrawn or expired listings then stay on the static site; `/go` is still blocked. A misconfigured key can ship an empty site.
- **Alternatives.**
  1. Enforce at most one published cycle per programme in `publish_cycle`, with a clear GB error. Make the shrink check compare against the database's own count of `published` rows plus an explicit `ALLOW_SHRINK` input. Fail when `rows.length === 0`. **Recommended.**
  2. Render multiple open cycles per programme page.
  3. Alert the admin through the outbox when a build is refused.
- **Acceptance test.** Duplicate published cycles are refused at publish, not at build. `checkCatalogue([], null)` returns an error. A shrink with an approved override passes.
- **Residual risk.** Build failures still need alerting (see LOG-21).

### LOG-06 · Unknown vocabulary becomes a definite verdict or a crash — High (latent) · CONFIRMED

- **Invariant.** Invariant 3: unknown never becomes invented fact, and missing information never makes someone ineligible automatically. docs/06 principle 2: "U (can't tell)". `REASON.UNKNOWN_OP` exists for unsupported rules.
- **Evidence** (`packages/eligibility/src/engine.ts`):
  - `:120` `LEVELS[ed.type] ?? 0`: an unknown credential becomes level 0. At `:123`, `level >= LEVELS[p.value]` with an undefined rule value is false, which gives F.
  - The taxonomy codes are `masters` and `phd` (`0004`), while `LEVELS` uses `master` and `doctorate`.
  - `:22–24, :122`: the PGD equivalence maps 4.5 down to 4 before comparing.
  - `:137`: an unknown `CLASS_RANK` gives F.
  - `:84`: an unknown `op` falls through to `between`, and with a single bound the result is F.
  - `:91–144`: the switch has no default, so an unknown field crashes with a TypeError.
  - `:161–166`: an unknown `kind` gives status `undefined`, which becomes `no_blockers_found`. `all([])` gives T, which becomes "meets".
  - The `/account` level options `final_year`, `graduate` and `nysc` overlap the `200L–600L` codes. A 400L student who picks "final year" gets F.
  - At `:104`, only the first licence record of a type is checked.
- **Reproduction.** `eligibility.repro.test.ts` LOG-06a–k: 11 failing tests, each showing the observed verdict.
- **Root cause.** Lookups that miss are treated as definite answers, and neither the rule nor the profile is validated.
- **Impact.**
  - Users, once verified rules ship: "Doesn't match your profile" for scholarships the student qualifies for, so they don't apply. Or a false "You meet the listed criteria". Or a broken panel.
  - Latent today, because no verified rules are produced yet (docs/06 lists the editor workflow as a later phase).
- **Alternatives.**
  1. Return `U/UNKNOWN_OP` for every lookup miss, unknown op, unknown field, unknown kind or empty group. Unify the level vocabulary with `study_level` codes and treat the profile's `final_year`/`graduate` as unknown for numeric levels. Validate `eligibility_spec.rule` with a JSON-schema CHECK constraint, or validate it at publish. Fix the PGD comparison to `max(own, equivalent)`. Use `some()` for licences. **Recommended.**
  2. Add only a publish-time rule validator.
  3. Fall back to "check the official page" whenever any leaf is unrecognised.
- **Acceptance test.** LOG-06a–k pass. A property test over random rules with unknown tokens never yields `not_eligible` or `meets_listed_criteria`.
- **Residual risk.** Semantic encoding errors by editors, such as wrong values, remain. Two-person verification is the control for those (see LOG-03c).

### LOG-07 · "Preferred" criteria are evaluated as TRUE — Medium · CONFIRMED

- **Invariant.** docs/06: preferred criteria "never block; reported as advantages". So removing a preferred leaf must not change the verdict.
- **Evidence.** `engine.ts:157` returns `T` for every preferred leaf, whatever its real value.
- **Reproduction.**
  - LOG-07a: `all(NG, not(preferred))` gives `not_eligible` with `failed=[]`, so the user sees "Doesn't match" with no reason.
  - LOG-07b: `any(GH citizen, preferred eng)` gives "meets listed criteria" for a Nigerian law student.
- **Root cause.** A neutral element is modelled as T, which is only neutral under AND.
- **Impact.** Both wrong exclusion and wrong inclusion, depending on how an editor nests the rule.
- **Alternatives.**
  1. Strip preferred leaves from the tree before evaluating, and evaluate them separately for "advantages". **Recommended.**
  2. Forbid preferred leaves anywhere except as direct children of the root `all`, using a validator.
- **Acceptance test.** For random trees, `verdict(tree) == verdict(tree without preferred leaves)`.
- **Residual risk.** None beyond LOG-06.

### LOG-08 · Age is checked against "today" unless `as_of` is set — Medium · CONFIRMED (spec gap)

- **Invariant.** The brief asks for age at the deadline. Typical rules read "under 25 as at the closing date" or "on 1 January". docs/06 makes `as_of` optional and says nothing more.
- **Evidence.** `engine.ts:110` uses `p.as_of ?? ctx.today`. `[slug].astro:95` passes `new Date().toISOString().slice(0,10)`, which is the UTC date (wrong between 00:00 and 01:00 WAT).
- **Reproduction.** LOG-08: the same listing and profile give "meets" on 1 Dec and `not_eligible` on 12 Feb.
- **Impact.** Verdicts depend on the day the page is opened, which produces false "meets" just before a birthday.
- **Alternatives.**
  1. Make `as_of` required for age predicates (validator), defaulting to the cycle's `deadline_at` in the snapshot. **Recommended.**
  2. Treat a missing `as_of` as U whenever the answer differs between today and the deadline.
- **Acceptance test.** For an age rule without `as_of`, the verdict is constant over [today, deadline].
- **Residual risk.** Organisers who state no reference date.

### LOG-09 · An unverified leaf that is true supports "meets" — Low · SUSPECTED

- **Invariant.** docs/06 principle 3: "Never claim more than the source says". The verdict table puts "unverified leaf" under `check_official_page`.
- **Evidence.** `engine.ts:153–154` neutralises unverified leaves only when they are F, or under strict re-evaluation, which runs only when the root is F (`:198`).
- **Reproduction.** LOG-09: `all(NG, unverified level=200L)` gives `meets_listed_criteria`.
- **Impact.** The strongest positive claim rests on evidence no second person checked. Low impact while `ui.ts` drops whole rules that are unverified (`ui.ts:9`).
- **Alternatives.**
  1. Downgrade T to `no_blockers_found` whenever the T depends on an unverified leaf: re-evaluate in strict mode when the root is T. **Recommended.**
  2. Clarify the spec that this is intended.
- **Acceptance test.** Rerun the repro.
- **Residual risk.** None.

### LOG-10 · "Doesn't match" reasons contradict the verdict — Medium · CONFIRMED

- **Invariant.** docs/05 S3: "Doesn't match: {labels}" accompanies `not_eligible` and names the unmet requirements.
- **Evidence.** `engine.ts:214` collects every leaf whose own value is F, including leaves under NOT, under a satisfied ANY branch, and in IF antecedents. `ui.ts:32` passes them on for every verdict. `[slug].astro:98` renders them whenever the list is non-empty.
- **Reproduction.**
  - LOG-10a: "You meet the listed criteria" appears together with "Doesn't match: degree".
  - LOG-10b: a UK resident told "Doesn't match your profile" gets no reason.
  - LOG-10c: a Nigerian resident is told "Doesn't match: Not resident in the UK".
- **Impact.** Contradictory or misleading copy on the safety-critical panel.
- **Alternatives.**
  1. Compute "blocking leaves" by polarity-aware tracing (a leaf blocks when its value is the one that made the root F), and render reasons only for `not_eligible`. **Recommended.**
  2. Render reasons only for `not_eligible`, and only for leaves whose value equals F at polarity +1.
- **Acceptance test.** Rerun the repro, plus: for every random tree with a root of F, flipping any listed reason leaf changes the root.
- **Residual risk.** None.

### LOG-11 · Late saves plan several reminders at once with false subjects — Medium · CONFIRMED

- **Invariant.** docs/07: `deadline_reminder` with dedupe `rem:{member}:{cycle}:{days}`. docs/05 S3: "We will remind you 7 days and 2 days before". Invariant 10: no duplicate notifications. Invariant 3: no invented facts.
- **Evidence.**
  - `0003:351`: the window is `p_now >= deadline - d AND p_now < deadline` with no lower bound, so every `d` larger than the time left qualifies at once.
  - `emails.ts:13`: `daysPhrase` prints the planned `d`, not the real time left.
- **Reproduction.** In `sql/10_reminders.sql` LOG-11, a save 5 hours before the deadline queues both `:7` and `:2`. In `pipeline.repro.test.ts` LOG-11, the subject renders as "Closes in 7 days: …".
- **Impact.** Two emails at once; one says 7 days are left when 5 hours are.
- **Alternatives.**
  1. Plan only the smallest `d` whose window has opened. Render the phrase from `deadline - sent_at`. Skip reminders whose window opened more than 24 hours ago. **Recommended.**
  2. Add an upper bound: `p_now < deadline - (d-1) days`.
- **Acceptance test.** A save at T-5h produces at most one reminder, and its copy says "Closes today".
- **Residual risk.** Dispatcher delay still affects freshness, so compute the phrase at send time.

### LOG-12 · Reminders are not re-planned when a deadline is corrected — Medium · CONFIRMED

- **Invariant.** Invariant 10 asks for reminder re-planning when the deadline changes. docs/07 `cycle_corrected` handles the change notice only.
- **Evidence.** The dedupe key `rem:{m}:{c}:{d}` (`0003:346`) does not include the deadline. A pending reminder keeps its old `days`.
- **Reproduction.** `sql/10_reminders.sql` LOG-12: after a published 30-day extension, `plan_reminders` at the new D-7 returns 0.
- **Impact.** Savers lose the reminder for the real deadline. A pending "Closes in 2 days" email can go out with the new, later deadline in its body.
- **Alternatives.**
  1. Include the snapshot `version_id` or the deadline epoch in the dedupe key, and skip pending reminders whose `deadline_at` differs from the current snapshot. **Recommended.**
  2. Have `publish_cycle` delete pending reminders and mark re-planning on deadline change.
- **Acceptance test.** Rerun the repro: one new reminder per offset for the new deadline, and no stale pending one.
- **Residual risk.** If a deadline moves earlier past an offset, that reminder is lost by design.

### LOG-13 · "Two independent reporters" can be one person — Medium · CONFIRMED

- **Invariant.** docs/02 GB032 and the quarantine rule: two independent scam reports quarantine a listing.
- **Evidence.** `apps/worker/src/index.ts:126` sends `ipHash(ip, secret, today())`, and the hash rotates daily (`platform/src/index.ts:24`). `0003:195` counts distinct hashes over all open reports, ever. `publish_cycle` does not resolve open reports.
- **Reproduction.**
  - `pipeline.repro.test.ts` LOG-13a: the same IP gives different hashes on consecutive days.
  - `sql/30_quarantine.sql` LOG-13b: two hashes from one person quarantine the listing.
  - LOG-13c: after an admin republishes, one new "typo" report re-quarantines it (3 open reports counted).
- **Impact.** One person, such as a competitor, can take any listing offline in two days. Students lose access, and editors and admins get churn. CGNAT also merges distinct students into one hash on the same day, which pushes the other way.
- **Alternatives.**
  1. Have `publish_cycle` by an admin on a quarantined cycle close its open reports. Require two reports within a window, at least one tied to a signed-in member or a stable reporter key, or an editor's triage. **Recommended.**
  2. Use a non-rotating keyed hash only for report dedupe, kept 30 days.
- **Acceptance test.** Rerun the repro: both checks hold.
- **Residual risk.** Determined attackers with many IPs. Turnstile and rate limits help.

### LOG-14 · Four-eyes blocks the legitimate second editor through the console — Medium · CONFIRMED

- **Invariant.** docs/02 GB034: a different editor must publish a cycle scored 20–39.
- **Evidence.**
  - `admin/index.astro:137`: [Publish] calls `save()` first, and `save()` always runs `update cycle …` (`:124–125`).
  - The audit trigger (`0002:59–70`) logs every UPDATE, even no-ops.
  - `0003:61–65` treats any `admin_event` by the publisher since the last approval as an edit.
  - In addition, `save()` re-submits `risk_score` from the reviewer's own source-text box, which is empty for the reviewer. That lowers the score, which fails with GB033.
- **Reproduction.** `sql/26_four_eyes.sql`: editor B, who changed nothing, gets GB034.
- **Impact.** The four-eyes path is impossible in the shipped console, so every medium-risk listing needs an admin. Admins become a bottleneck, and the pressure is to under-score risk (see LOG-03).
- **Alternatives.**
  1. Audit only changed columns: skip the `admin_event` when `changed` is empty, and ignore `last_checked_*`. Separate the console's Publish into "publish as reviewed" without saving. **Recommended.**
  2. Base GB034 on `encoded_by`/`created_by` instead of the audit log.
- **Acceptance test.** Rerun the repro: B publishes successfully, and A still cannot.
- **Residual risk.** None.

### LOG-15 · `/go` disagrees with the publishing decision — Medium · CONFIRMED

- **Invariant.**
  - docs/02 GB031: an admin can approve an off-domain link.
  - docs/05 S4: the interstitial appears when "a risky listing is under 72 hours old".
  - docs/02: risk = max(editor score, structural floor).
- **Evidence.**
  - `0003:67–70` lets an admin publish an off-domain link, but `/go` uses `host_allowed(target, official_domain, allowed_domains)` (`:181`). Publishing never checks or adds `allowed_domains`.
  - `0003:179` returns `c.risk_score` (the editor's score) rather than `greatest(score, structural_risk)`.
  - `published_hours_ago` uses `published_at`, which is set once (`:77`).
- **Reproduction.** `sql/40_go.sql`:
  - LOG-15a: a `forms.gle` link published by an admin gets `/go allowed=false`, which leads to a 410 "This link is no longer available".
  - LOG-15b: a fee-charging cycle (structural risk 50) published 0 hours ago reports risk 0, so it redirects directly.
  - LOG-15c: a link changed today reports `published_hours_ago=720`.
- **Impact.** A legitimate listing is unreachable (false negative). Risky or changed links skip the interstitial (false positive).
- **Alternatives.**
  1. At publish, when an admin overrides GB031, add the host to `allowed_domains` inside the snapshot. Return `greatest(risk, structural)` from `go_resolve`. Base "recent" on the latest `approved_at` when the target URL changed. **Recommended.**
  2. Read `allowed_domains` in GB031 and `structural_risk` so there is one source of truth.
- **Acceptance test.** Rerun the repro: all three checks hold.
- **Residual risk.** None.

### LOG-16 · The click ledger over-states human, delivered, sponsor-attributable clicks — Medium · CONFIRMED

- **Invariant.** Invariant 12; `commercial` DEFINITIONS: "filtered clicks: raw minus scanners, previews, bots, HEAD and repeats within 10 s". Sponsor reports must not over-claim.
- **Evidence.**
  - `0003:177–178` logs the click before the redirect decision. Clicks that are refused (410 withdrawn or closed) or end at the interstitial count as filtered, meaning human and delivered.
  - `click.placement_id` is never written, and `/go` has no placement parameter.
  - `platform/src/index.ts:43`: `/bot/i` matches the "CUBOT" Android brand.
  - `commercial/src/index.ts:27` buckets days by UTC.
  - `0003:172` records `filter_reason='browser'` for HEAD requests from browsers.
  - `Sec-Purpose: prefetch` is not detected, and scanners that use real browser user agents count as humans. This is a structural limit that the sponsor email copy over-claims ("filtered to remove link scanners").
- **Reproduction.** `pipeline.repro.test.ts` LOG-16a/b/c and `sql/40_go.sql` LOG-16d/e.
- **Impact.** Commercial: sponsor reports can't separate paid from organic, count clicks that never reached the sponsor, and misdate them. Product metrics are biased.
- **Alternatives.**
  1. Record the decision outcome on the click (redirected, interstitial, blocked, closed) and count only redirected clicks. Add `?p=<placement>` to sponsored links and write `placement_id`. Use word-boundary bot patterns. Bucket by Lagos day. Treat prefetch headers as filtered. Soften the copy to "known scanners". **Recommended.**
  2. Report only token-unique redirected clicks to sponsors.
- **Acceptance test.** Rerun the repros. A sponsor report over a fixture with organic and paid clicks counts only the paid, redirected ones.
- **Residual risk.** Undetectable scanners. State this in the report definitions.

### LOG-17 · Digest "New this week" and the thin-week threshold are wrong — Medium · CONFIRMED

- **Invariant.** docs/07: "cycles published in the last 7 days", and fewer than 5 items means no send (T17a). docs/05 S1 has "Recently added".
- **Evidence.** `0003:434–436` uses the `approved_at` of the latest version, so every republish (the re-check queue, typo fixes) makes a listing "new". `:439` sums the two list lengths, so an item that is both new and closing counts twice and is listed twice. `index.astro` `sort:'recent'` (version_id) has the same flaw.
- **Reproduction.** `sql/50_digest.sql` LOG-17a/b.
- **Impact.** A stale "new" list trains readers to ignore the digest, and the thin-week rule can be met with 3 distinct items.
- **Alternatives.**
  1. Use the first `approved_at` per cycle, or `cycle.published_at`, for "new". Exclude closing items from "new" and count distinct IDs. **Recommended.**
  2. Add a `first_published_at` column.
- **Acceptance test.** Rerun the repro.
- **Residual risk.** None.

### LOG-21 · Post-deploy verification is circular and can report success — Medium · CONFIRMED

- **Invariant.** ADR-14 and docs/02: confirm that each approved version is what the live site serves. A mismatch alerts the admin.
- **Evidence.**
  - `[slug].astro:17` copies `row.snapshot_hash` into `<meta name="gb-hash">`. Nothing derives the hash from the rendered content, so the check proves the build saw the row, not what the page shows.
  - `scripts/lib.ts:52` reports "not yet live" when the version never appears.
  - `verify-deploy.ts:13` exits non-zero only on `mismatch`.
  - Withdrawn cycles' last versions stay pending forever.
- **Reproduction.** `pipeline.repro.test.ts` LOG-21a: a stale body with an echoed hash is marked "live". LOG-21b: a version that never goes live leaves the job at exit 0.
- **Impact.** False assurance. Builds that silently fail or are refused (LOG-05) are never alerted.
- **Alternatives.**
  1. Hash a canonical projection of the rendered facts (deadline, URLs, fee) at build time, and recompute it from the live HTML. Fail when a version is still pending after N minutes. Exclude withdrawn cycles from `pending_versions`. **Recommended.**
  2. Fetch `catalogue.json` from the live site and compare hashes per version.
- **Acceptance test.** Rerun the repros, plus a timeout case.
- **Residual risk.** CDN caching windows.

### LOG-22 · Rolling cycles with a final date never close; past deadlines publish as open — Medium · CONFIRMED

- **Invariant.** Invariant 4. docs/05: "Rolling: applications reviewed as they arrive" versus "Closed".
- **Evidence.** `0003:362` contains `and not rolling`. The DB allows `rolling=true` together with `deadline_at` (`0001:88`). `countdownLabel` (`catalogue/src/index.ts:30`) shows "Rolling deadline" even when a date exists. GB024 (`0003:55`) does not check that the deadline is in the future.
- **Reproduction.** `sql/60_lifecycle.sql`:
  - LOG-22a: a rolling cycle 1 day past its final date stays `published`, and `/go` redirects.
  - LOG-22b: a cycle with a deadline 2 days in the past publishes OK.
- **Impact.** Expired listings shown and redirected as active. A just-published past cycle counts as "new" in the digest.
- **Alternatives.**
  1. Close any published cycle whose deadline has passed, rolling or not. Refuse to publish (with a new GB code) when the deadline is in the past, unless the cycle is published as closed for the record. **Recommended.**
  2. Forbid `rolling` together with `deadline_at` and add `final_deadline_at`.
- **Acceptance test.** Rerun the repro.
- **Residual risk.** None.

### LOG-18 · A second withdrawal is never told to savers — Low · CONFIRMED

- **Evidence.** `0003:30, :104`: the key `withdrawn:{m}:{c}:w` is constant per member and cycle.
- **Reproduction.** In `sql/60_lifecycle.sql` LOG-18, the sequence withdraw, reinstate, publish, withdraw ("now confirmed as a scam") gives `notified=0`.
- **Impact.** Savers miss the "do not pay anyone" warning on the scam withdrawal. The sequence is rare.
- **Fix.** Key on the blocklist `added_at` or an `admin_event` ID. **Recommended.**
- **Acceptance test.** `notified=1` on the second withdrawal.

### LOG-19 · Payments ignore currency and instalments — Low · CONFIRMED

- **Evidence.** `apps/worker/src/index.ts:196` ignores `data.currency`. `0003:397` compares single payments with the price.
- **Reproduction.** LOG-19 (Worker) and `sql/80_outbox_commercial.sql` LOG-19b.
- **Impact.** Campaigns paid in USD or in two parts stay `awaiting_payment` with no alert. Revenue is not lost, because the money is recorded, but the sponsor's placement never starts.
- **Fix.** Store the currency and reject or flag non-NGN payments. Activate on `sum(amount) ≥ price`. Notify the admin when a payment is recorded but not activated. **Recommended.**

### LOG-20 · A correction email can say "Rolling (no fixed deadline)" for a dated cycle — Low · CONFIRMED

- **Evidence.** `0003:422–425`: `email_context` for non-public cycles omits `deadline_at`. `emails.ts:14` maps a missing deadline to "Rolling". Only `deadline_reminder` is skipped for non-published cycles (`emails.ts:46`).
- **Reproduction.** `pipeline.repro.test.ts` LOG-20.
- **Fix.** Skip `cycle_corrected` when the cycle is no longer public. Never default a missing deadline to "Rolling"; use the snapshot `rolling` flag. **Recommended.**

### LOG-23 · The outbox is at-least-once, but docs claim "never double-send" — Low · CONFIRMED

- **Evidence.** `0003:332–336` re-queues `sending` rows after 15 minutes, whether or not the provider accepted them. `outbox_complete(false)` (`:315–321`) does not require `status='sending'`.
- **Reproduction.** `sql/80_outbox_commercial.sql` LOG-23a/b.
- **Impact.** A duplicate reminder or digest after a lost completion call. A late failure report turns a sent row back into pending.
- **Fix.** Guard the failure path with `status='sending'`. Pass the outbox ID as the provider's idempotency key. Correct the docs/07 wording to "claims are exclusive; sends are at-least-once". **Recommended.**

### LOG-24 · Active placements keep promoting a closed cycle — Low (latent) · CONFIRMED

- **Evidence.** `0002:117–121` uses `cycle_is_public`, which is true for `closed` (`0002:9–10`).
- **Reproduction.** `sql/80_outbox_commercial.sql` LOG-24.
- **Impact.** Latent, because the site does not render placements yet. Once it does, an expired opportunity would be advertised as Sponsored.
- **Fix.** Require `status='published'` in `v_active_placement` and rebuild at placement start and end. **Recommended.**

### LOG-25 · Programme pages disappear 30 days after close — Low · CONFIRMED (by reading)

- **Invariant.** Invariant 9 (historical programme records versus current cycles). docs/05 S3 closed banner: "usually runs every year … hear when it reopens".
- **Evidence.** `expire_cycles` archives cycles 30 days after the deadline (`0003:365`). `v_public_cycle` excludes `archived` (`0002:114`), and `bySlug` (`apps/site/src/lib/data.ts`) only sees public rows, so `/p/{slug}` returns 404 until the next cycle is published.
- **Impact.** Shared WhatsApp links and search results break. The "hear when it reopens" path vanishes.
- **Fix.** Keep a programme-level page sourced from the latest snapshot of any cycle, archived included, shown as closed. **Recommended.**

### LOG-26 · Catalogue fetch has no pagination — Low · SUSPECTED

- **Evidence.** `scripts/fetch-catalogue.ts:7` makes a single `select` with no `Range` or `limit`. Supabase's default `max_rows` is 1000. Results are sorted by deadline ascending, so truncation drops the furthest-future open listings, and the shrink check does not fire.
- **Status.** Not reproduced, because there is no PostgREST locally. It depends on project settings.
- **Fix.** Page with `Range` headers, compare against `count=exact`, and fail on a mismatch.

---

## Rules checked and found SOUND

Each was checked with an independent oracle (repro `SOUND` tests and SQL `SPEC-HOLDS` lines) or by reading the code against the spec.

- **Kleene logic.** AND, OR, NOT and IF with unknowns match a hand-written truth table (`SOUND Kleene …`). IF ≡ ¬A ∨ B.
- **Invariant 3 for supported fields.** A missing value for any of the 9 supported predicate fields gives `no_blockers_found`, never `not_eligible`. The failures are all lookup misses (LOG-06), not missing data.
- **Unverified evidence cannot exclude.** This holds for F leaves directly, under NOT and inside IF, through the strict re-evaluation. Rules not two-person verified, and source conflicts, always show "Check the official page" (`ui.ts:9`).
- **Equivalence and age by birth year.** A birth year alone decides only when every birthday in that year agrees. HND versus bachelor's is "check source" unless the organiser accepts HND. Partial or no completeness never yields "meets".
- **Invariant 2: payment never changes eligibility.** The engine has no sponsorship input. `v_public_cycle` carries no sponsor fields. `browse()` takes no placement input. The site renders no placements, so organic order is independent of sponsorship (invariant 13); that is vacuously true today and needs re-checking when placements ship.
- **`/go` fails closed.** Withdrawn, quarantined, blocklisted, closed, archived, in-review, unknown and unreachable listings never redirect (`decideRedirect`). The blocklist is checked before any rebuild (T09b). The target comes from the approved snapshot (T19, read against `0003:165–171`).
- **Outbox claims.** P0/P1 may use the whole remaining quota. P2–P4 are limited to `remaining − n_high − reserve` with a floor of 0. `reserveFor` = `min(cap, max(40, ⌈15%⌉))` matches docs/07. `FOR UPDATE SKIP LOCKED` gives exclusive claims (C1 passes). The dispatcher's `sentToday` uses Lagos midnight. Suppression and active-subscriber checks are re-applied at claim time.
- **Quotas.** `consume_quota` allows exactly the cap (sequential repro, plus concurrent C2).
- **Dates and time zones.** WAT display and countdown arithmetic are correct across the UTC-midnight boundary. The editor's `lagosToUtc` uses a fixed `+01:00`, which is correct because WAT has no DST. ICS times are UTC `Z`.
- **Consent and dedupe.** For reminders, the latest consent wins, with ties broken by ID. Dedupe holds within one deadline. The digest is idempotent per ISO week. The unsubscribe GET page does not unsubscribe.
- **Payments.** `record_payment` is idempotent on the reference.
- **Risk score.** GB033 blocks lowering a risk score directly on the same row (the clone bypass is LOG-03b).
- **Programme versus cycle.** Archived cycles cannot be republished (GB022), so a new intake needs a new cycle row. `bySlug` prefers the published cycle and falls back to the latest closed one.

## Existing tests judged circular or too narrow

| Test | Problem |
|---|---|
| distribution N-01, N-03 (`allocate`) | `allocate()` is not used in production. `dispatch.ts` never imports it, although its header says "used by the dispatcher". N-01 re-derives the T11b numbers in a duplicate model, so it validates the model, not the system. |
| eligibility P-04 (sponsorship invariance) | Tautological. `verdict()` reads only `opportunity.eligibility`, so adding fields cannot matter. It does not exercise the real data path (snapshot → `inputFromSnapshot`). |
| eligibility P-01..P-03 | The oracle is independent (enumerating completions), but the generator uses only 4 set-or-number fields: no preferred, education, grade, age, team or licence leaves. That is why LOG-06 and LOG-07 escaped. |
| scripts S-01 | Asserts the duplicate-slug refusal as desired behaviour, which pins LOG-05a. |
| scripts S-03 | Uses the same `H` for the page meta and the database. Because `gb-hash` is an echo of the database hash, the test cannot detect a stale page (LOG-21). |
| SQL T11b | Uses reserve 40 while production passes `reserveFor(300)` = 45, so it tests a parameter set production never uses. |
| SQL T07a, T15i | Exercise reminders and expiry only when the snapshot and live row agree, which is why LOG-01 went undetected. T07a also never saves late (LOG-11). |
| SQL T17b, T17c | Count digest rows only and never check their content (LOG-17). |
| commercial "report ladder" | Hand-sets `is_filtered`. It tests arithmetic, not the filtering or attribution (LOG-16). |
| worker W-01..W-04 | Fake `go_resolve` responses shaped like `decideRedirect` expects. Good for wiring, but they mirror the implementation and cannot find the DB versus decision mismatches in LOG-15. |

The independent ones worth keeping as models are the eligibility D-table (expected values written before running), catalogue "deadlines display in WAT", and the C1/C2 concurrency tests.

## Top fixes, in order

1. **LOG-02 and LOG-03**: close the single-editor and status-edit bypasses of the fraud controls (status transition whitelist, admin-only and audited org domain, server-side risk floor, enforced two-person `verified`).
2. **LOG-01 and LOG-22**: make expiry, reminders and the calendar read the approved snapshot, and close every past-deadline cycle, rolling ones included.
3. **LOG-06, LOG-07 and LOG-10**: make every engine lookup miss return U, validate rules at publish, strip preferred leaves, and render polarity-correct reasons only for `not_eligible`. Do this before any verified rule ships.

---

## Cycle 2 — R3 eligibility

This section independently verifies remediation R3, which was merged at `de50e92` (commits `2867bcb` and `e8bf4c1`) and touched `packages/eligibility/**` and docs/06. No product code was edited during this verification.

- **Repros.** The cycle-1 file `audit/repro/logic/eligibility.repro.test.ts` was re-run unchanged. The new probes are in `audit/repro/logic/eligibility-cycle2.repro.test.ts`. Both outputs are recorded in `audit/repro/logic/observed-cycle2.txt`.
- **Baseline.** `npm test` passes 115 of 115 after the merge.

### Re-run of the cycle-1 repro

23 of 24 tests pass, which matches R3's report. Only LOG-08 still fails.

| Finding | Verdict | Basis |
|---|---|---|
| LOG-06 unknown vocabulary | **VERIFIED for the reported cases**, with residual gaps (LOG-27) | LOG-06a–k pass. `evalSet` vocabulary gates, `normEdu`, `cmpRange` returning null, the `default:` case and `structural()` all give U. The PGD fix uses `max(own, equivalent)`. Licences use any valid record. `final_year` is ambiguous against numeric levels. |
| LOG-07 preferred criteria | **VERIFIED for NOT and ANY**; a new over-stripping defect is LOG-28 | LOG-07a and b pass. `stripPreferred` removes preferred leaves before evaluation. |
| LOG-09 unverified leaf supports "meets" | **VERIFIED** | `verdict()` now re-evaluates in strict mode for any definite status (`engine.ts:355`). The SOUND probe confirms an unverified leaf that does not decide the result does not downgrade a verified decision. |
| LOG-10 reasons contradict the verdict | **VERIFIED** | LOG-10a–c pass. The polarity-aware `culprits()` works, and `fitView` shows reasons only for `not_eligible`. An independent IF/NOT probe (SOUND) matches. |
| LOG-08 age reference date | **NOT VERIFIED** | See the next subsection. |

### LOG-08: verdict on R3's design

R3 measures age on `pred.as_of`, else `ctx.as_of` (the deadline, converted to its WAT date), else `ctx.today` (meant to be the WAT date). `validateRule` only *warns* (`age_without_as_of`).

**Verdict: not acceptable as shipped. It would be acceptable with two changes.**

1. **The product never takes the new path (C2-01).** `apps/site/src/pages/p/[slug].astro:95` still calls `fitView(e, completeness, profile, new Date().toISOString().slice(0, 10))`. That is a UTC date with no deadline, so the panel still flips with the visit date. `todayWAT` has no caller outside the package. The fix exists only as library capability.
2. **Defaulting to the deadline invents a fact (C2-02).** When the organiser states no reference date, the engine silently chooses the deadline. "Under 25" read at the deadline excludes a student who is 24 today and could apply today. Read at application time, they are eligible. This conflicts with principle 3 ("never claim more than the source says") and invariant 3.

The correct rule, derived from the spec:

- An age predicate on a dated cycle must carry `as_of`. `validateRule` should report a missing `as_of` as an **error** when the cycle has a deadline.
- At runtime, without `as_of`, evaluate at both `today` (WAT) and the deadline. Return the result if both agree; otherwise return **U** (`partial_profile_value`, "depends on the date the organiser measures age").
- For rolling listings with no deadline, "today" is the application date, so R3's fallback is right there.

**Acceptance test.** C2-01 and C2-02 pass, and a rolling listing still decides on today's WAT date.

### Attacks on the corrections

| ID | Severity | Status | Finding |
|---|---|---|---|
| LOG-27 | Medium | CONFIRMED | Principle 6 ("a lookup miss is U") is incomplete: citizenship, residence and enrolment status have no vocabulary, and only `final_year` overlap was handled |
| LOG-28 | Low | CONFIRMED | `stripPreferred` drops a *required* criterion that shares an IF (or NOT) with a preferred one |
| LOG-29 | Medium | CONFIRMED | `validateRule` exists, but no publisher calls it, so the docs/06 quality gate is not enforced anywhere |

#### LOG-27 · Missing vocabularies still turn unknowns into "Doesn't match" — Medium · CONFIRMED

- **Evidence.** `SET_VOCAB` (`engine.ts:33`) covers only `level`, `state_of_origin` and `field_of_study`. For `citizenship` and `residence_country` (`evalSet`, `:144–155`), and for `enrolment_status` (`:200–203`), a non-match is a definite F whatever the codes are.
  - `/account` stores citizenship as free text, upper-cased. A student who types "Nigeria" gets `NIGERIA`.
  - `nysc` against a `graduate` rule is still F.
- **Reproduction.** In `eligibility-cycle2.repro.test.ts`:
  - C2-03: `NIGERIA` against an NG rule gives `not_eligible`.
  - C2-04a: rule code `NGA` gives `not_eligible`.
  - C2-04b: rule `Undergraduate` against profile `undergraduate` gives `not_eligible`, and `validateRule` returns `[]`.
  - C2-06: `nysc` against `graduate` gives `not_eligible`.
- **Impact.** Users: a student who qualifies is told "Doesn't match your profile" on the most common rule of all, Nigerian citizenship. This is the class LOG-06 targeted.
- **Fix (recommended).**
  - Use ISO 3166-1 alpha-2 as the vocabulary for both country fields: any value that is not `^[A-Z]{2}$` gives U.
  - Make the `/account` citizenship field a code picker.
  - Add an `enrolment_status` code list to `vocab.ts` and `validateRule`.
  - Define the study-level overlaps (`nysc`, current `masters`/`phd` students against `graduate`) or treat them as U.
- **Acceptance test.** C2-03, C2-04a/b and C2-06 pass, and P-06's `CORRUPT` list gains country-code and enrolment cases.

#### LOG-28 · Preferred stripping removes required criteria — Low · CONFIRMED

- **Evidence.** `stripPreferred` (`engine.ts:242`) drops any NOT or IF that loses a child. With `if(preferred P, required R)`, the required consequent R is silently deleted. `validateRule` reports only a *warning* (`preferred_in_negation`).
- **Reproduction.** C2-05: `all(NG, if(pref eng, exp≥2))` with an engineering student who has 0 years of experience gives `meets_listed_criteria`.
- **Why the tests miss it.** P-05 is a neutrality property. It holds equally well for an implementation that deletes required criteria next to preferred ones, so it cannot detect this.
- **Fix (recommended).** Replace a stripped preferred child under NOT or IF with a U placeholder instead of deleting the parent, so `if(U, R)` gives `R ∨ U`. Make `preferred_in_negation` an **error**.
- **Acceptance test.** C2-05 passes, plus a property test: every required leaf of the original tree still appears in the trace.

#### LOG-29 · The publish-time validator is not wired — Medium · CONFIRMED

- **Evidence.** docs/06's contract says callers (the admin console and the catalogue check) "refuse to publish or verify a rule when any problem has `severity: 'error'`". A search of `apps/`, `scripts/` and `db/` finds no caller (C2-07). Neither `publish_cycle` nor `eligibility_spec` has a check.
- **Impact.** Rules with unknown codes, missing evidence, duplicate IDs or only preferred leaves can still be verified and published. The engine now degrades to U, but that turns a fixable authoring error into "Check the official page" for every visitor, and evidence-less leaves go out unflagged.
- **Fix (recommended).**
  - Run `validateRule` in the admin console before saving `eligibility_spec`, and refuse `verified=true` on errors.
  - Add a `checkCatalogue` rule that fails the build on any published rule with errors.
  - Optionally, add a DB trigger for the structural subset.
- **Acceptance test.** C2-07 passes, and a build with a malformed published rule fails.

### Independence of R3's new tests

| Test | Judgement |
|---|---|
| P-01, P-02 (extended generator) | Genuinely independent. The oracles are enumeration of completions and totality, and the generator now covers every predicate kind. Still blind to vocabulary the generator never emits: lower-case or alpha-3 countries, enrolment spelling, `nysc` (LOG-27). |
| P-03 (extended to "never meets") | Independent and correct. Confirmed by my own SOUND probe. |
| P-04 sponsorship invariance | Metamorphic, now run through the engine and the snapshot bridge, plus a mutant that reads `sponsored`. A valid regression guard, but structurally weak: the engine has no path that reads commercial fields, and it does not cover sponsorship entering through the rule JSON. Acceptable. |
| P-05 preferred neutrality | Independent but **insufficient**. It is satisfied by over-stripping (LOG-28). It needs a "required criteria preserved" companion. |
| P-06 corrupted leaf ≡ team leaf | Metamorphic and independent of the evaluation logic. However, "corrupt" is defined by the same `vocab.ts` the engine uses, so it checks consistency with the vocabulary, not its completeness. |
| 9 mutation controls | Genuine: each mutant edits real code and is killed. Four of the nine (verification gate, preferred, sponsorship, grade) are killed by **bespoke, name-keyed probes**, not by the general properties, which is weaker evidence of property strength. There are no mutants for the new risk surface: `culprits` polarity, `stripPreferred` parent removal, the `evalSet` vocabulary gates, `toDay`/WAT. |
| D-table | The input was changed from `medicine` to the taxonomy code `medicine_health`, and the expected verdicts were kept. Acceptable because docs/08 is the spec for codes, and this is not a regression for valid rules. |

**Valid rules unchanged.** AT-01…19 (`engine.test.ts`, unmodified) still pass. My SOUND probe re-checks AT-03, 05, 06, 10 and 13 and level membership: all keep their spec verdicts. Unverified-evidence guarantees are not weakened: the SOUND probe shows an unverified leaf can produce neither `not_eligible` nor `meets` when it decides the result.

---

## Cycle 2 — 0008 + 0009 (wave 3)

Independent re-verification by G3 of R2b's migration 0008 (lifecycle, notifications, privacy) as combined with F1's 0009, on `combo/wave3` (`109377c`), branch `audit/G3-wave3`. The security-side record, harness changes and the full reproduction list are in AUDIT-SECURITY.md, "Cycle 2 — 0008 + 0009 (wave 3)".

```bash
export PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres
AUDIT_DB=gb_g3_logic bash audit/repro/logic/sql/run-sql.sh     # recorded: audit/repro/logic/observed-wave3-sql.txt
node --test audit/repro/logic/*.test.ts                        # recorded: audit/repro/logic/observed-wave3-node.txt
```

- **Harness change:** `sql/00_setup.sql` lists `apply.example.org` for the fixture organisation. 0009 trusts unlisted subdomains no more, so every fixture publish failed with GB031 and most files stopped at line 7.
- **New file:** `sql/90_wave3.sql` re-tests LOG-22a/b, LOG-23a (with the dispatcher's handoff), LOG-11 and LOG-19, and adds LOG-40 and LOG-41.

### Re-run of the cycle-1 repros

| ID | Verdict | Evidence |
|---|---|---|
| LOG-01a/b/c/d | **VERIFIED** | `10_reminders.sql`: all SPEC-HOLDS. Expiry, reminders and the calendar follow the approved deadline in both directions. |
| LOG-11 | **VERIFIED** | `10_reminders.sql`: a save 5 h out gets one reminder (`:2`). `90_wave3.sql`: a save 3 days out with {7,2} gets only the 2-day reminder, at D-2. Node LOG-11: the subject is computed from the real time left. |
| LOG-12 | **VERIFIED** | `10_reminders.sql`: after a published extension, a new 7-day reminder is planned under the new deadline key, and the old pending one is skipped. |
| LOG-13b/c | **VERIFIED** (residual SEC-60) | `30_quarantine.sql`: one person on two days → published. After a release, one new report → published. The Node LOG-13a line still fails by design: the hash still rotates daily, and the SQL now requires the same UTC day instead. |
| LOG-17a/b | **VERIFIED** | `50_digest.sql`: a re-checked old listing is not "new"; an item closing this week is counted once. |
| LOG-18 | **VERIFIED** | `60_lifecycle.sql`: a second withdrawal after a republish notifies again (keys `…:w21`, `…:w22`). |
| LOG-19 | **VERIFIED** | Node: the Worker ignores a USD charge before any RPC (the test crashes on `calls[0]` because no call is made). SQL LOG-19b: instalments activate. `90_wave3.sql` LOG-19c/d: non-NGN, zero, unknown campaign, an already-active campaign and duplicates are flagged, not counted. |
| LOG-20 | **VERIFIED** | Node: `buildEmail` throws `skip: cycle is withdrawn` (the dispatcher skips the row), so no "Rolling" text is sent. A dated cycle with no deadline in context says "See the official page". |
| LOG-22a | **VERIFIED** | The cycle-1 repro now prints VIOLATION only because GB050 refuses its setup (publishing a past rolling cycle). `90_wave3.sql`: a rolling cycle with a final date 1 h out is published, and `expire_cycles(+2 h)` closes it; `/go` says closed. |
| LOG-22b | **VERIFIED** | `60_lifecycle.sql` showed GB034 because the fixtures now inherit risk by link. `90_wave3.sql` re-runs it as an admin and gets GB050. |
| LOG-23a | **VERIFIED, with the dispatcher's handoff**; residual LOG-40 | The cycle-1 repro still shows VIOLATION because it never calls `outbox_handoff`. `90_wave3.sql`: a handed row whose completion is lost is dead-lettered as "delivery unknown" and not re-claimed; a never-handed row is re-queued. `dispatch.ts` calls `handoff` before every send (wired in `supabase/functions/dispatcher/index.ts`). |
| LOG-23b | **VERIFIED** | `80_outbox_commercial.sql`: a late failure report leaves `sent`. |
| LOG-24 | **VERIFIED** | `80_outbox_commercial.sql`: 0 active placement rows once closed; `go_resolve` (0009) stores `placement_id = null` (`sec61` P7). |

The remaining Node failures (C2-01..06, LOG-08, LOG-21a/b, the stale `decideRedirect` SOUND test, which now fails closed without the hosts) belong to R3, R4 and G1d's scope and are unchanged by wave 3.

### New findings (wave 3)

| ID | Severity | Status | Title |
|---|---|---|---|
| LOG-41 | Low | CONFIRMED | A transient non-published state, or a reverted correction, cancels a reminder for good: the re-plan reuses the dedupe key of the skipped row |
| LOG-40 | Low | CONFIRMED | A provider call that throws after hand-off is re-sent; docs/07 claims "at most once after hand-off" |

#### LOG-41 · A transient state cancels a reminder for good — Low · CONFIRMED
- **Invariant:** invariant 10 (reminders follow the published deadline) and docs/07 "one offset at a time … a published correction re-plans".
- **Evidence:** `0008:111-115` skips every pending reminder whose cycle is not `published` with the same approved deadline. The re-plan at `0008:121-135` uses the key `rem:{m}:{c}:{d}:{deadline epoch}` with `on conflict do nothing`, so when the cycle returns with the *same* deadline, the skipped row blocks the new one.
- **Reproduction:** `90_wave3.sql` LOG-41.
  - A 7-day reminder is queued, then the listing is quarantined by two reports (one person can do this: SEC-60).
  - The hourly job skips the reminder.
  - An admin releases the listing with the same deadline.
  - Result: no reminder is ever sent (`skipped`).
  - The same happens for a correction that is reverted (deadline A → B → A): `skipped, skipped`.
- **Impact:** savers miss the reminder of a listing that is live again. An attacker can time a false quarantine to the reminder window. Before 0008 the pending reminder survived a transient state.
- **Fix:**
  1. **(Recommended)** On re-plan, revive a `skipped` reminder with the same key: `on conflict (dedupe_key) do update set status = 'pending', last_error = null where outbox.status = 'skipped' and outbox.last_error like 'deadline changed%'`.
  2. Alternatively, include the version id in the key only when the deadline changed.
- **Acceptance test:** both LOG-41 checks in `90_wave3.sql` print SPEC-HOLDS.

#### LOG-40 · A provider call that throws after hand-off is re-sent — Low · CONFIRMED
- **Invariant:** docs/07 rule 6, "Sends are therefore at most once after hand-off" (the LOG-23 fix).
- **Evidence:**
  - `packages/distribution/src/dispatch.ts:47-55`: `handoff` is called, then `sendEmail`. Any throw from the provider call, such as a network reset after Brevo accepted the request or a timeout, lands in the `catch`, which calls `complete(id, false, …)`.
  - `0008:402-410` turns a `sending` row back into `pending` on failure, whether or not it was handed.
- **Reproduction:** `90_wave3.sql` LOG-40: handoff, then `outbox_complete(false, 'fetch failed …')` gives `pending`, re-claimed in 2 minutes.
- **Impact:** a duplicate reminder or digest in a rare network condition. This is the LOG-23 residual the fix meant to remove, and the docs over-claim.
- **Fix:**
  1. **(Recommended)** In `outbox_complete(p_ok=false)`, dead-letter a row with `handed_at is not null` as "delivery unknown" unless the dispatcher marks the error as definitely not delivered (an HTTP 4xx or 5xx response, rather than a thrown error).
  2. Alternatively, pass the outbox id as Brevo's idempotency key, if supported, and keep the retry.
  3. Either way, correct the docs/07 wording.
- **Acceptance test:** LOG-40 in `90_wave3.sql` prints SPEC-HOLDS (status `dead`, last error "delivery unknown").

### Wave-3 logic verdict
Every LOG finding in R2b's scope (LOG-01, 11, 12, 13, 17, 18, 19, 20, 22, 23, 24) is **VERIFIED**. The two new Low findings (LOG-40, LOG-41) do not block a merge; LOG-41 should land with the SEC-60 fix, because SEC-60 makes it attacker-triggerable.
