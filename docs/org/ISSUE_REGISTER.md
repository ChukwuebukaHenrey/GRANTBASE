# Issue register

One record per finding. IDs `GB-F-nnn` are assigned by the orchestrator when an audit or QA report is triaged.
Record format (all fields required for High/Critical): ID · Requirement/invariant · Severity · Evidence · Files/functions · Reproduction · Root cause · User / technical / commercial impact · Alternatives · Selected correction · Steps · Dependencies · Regression risk · Acceptance tests · Residual risk · Owner · Verification status.

| ID | Severity | Title | Source | Owner | Status |
|---|---|---|---|---|---|
| GB-F-001 | High | `npm run typecheck` failed (75 errors in test files) — CI would never go green | bring-up | orchestrator | VERIFIED (fixed in 7a8109d; typecheck exit 0) |
| GB-F-002 | Critical | `astro@5` carries critical/high advisories (XSS in define:vars, spread props; sharp, zod) | npm audit | D1 | INTEGRATED (Astro 7.4.13; audit 0 vulns; gates re-run, TEST_EVIDENCE §1) |
| GB-F-004 | Medium | Canonical URLs of non-home pages end in `.html` (e.g. /browse.html) though links use extensionless paths — split SEO signals | D1 report | F1 (wave 2) | READY |
| GB-F-010 | High | Status state machine: editors lift quarantine/withdrawal via draft/closed, insert cycles as published, withdrawn→closed resurfaces snapshot | SEC-01, SEC-10, LOG-02, A1 I19 | R1 | IN_PROGRESS |
| GB-F-011 | High | /go allowlist + structural risk fooled by `\\` and `user@` URLs → redirect to attacker host | SEC-02 | R1 (SQL) + R4 (Worker re-check) | IN_PROGRESS |
| GB-F-012 | High | One editor self-certifies safeguards: org domain edits unaudited (GB031 bypass), four-eyes bypass, risk floor copied, self-verified rules; GB034 blocks legitimate 2nd editor | SEC-07, LOG-03, LOG-14 | R1 | IN_PROGRESS |
| GB-F-013 | High | Unpublished deadline edits drive expiry, reminders, calendar; past-deadline/rolling cycles never close | LOG-01, LOG-22, SEC-10(cal), A1 I18 | R2 | IN_PROGRESS |
| GB-F-014 | High (latent) | Eligibility engine: unknown vocabulary → definite verdict or crash; preferred criteria evaluate TRUE; reasons contradict verdict; age vs today | LOG-06..10 | R3 | REMEDIATION — cycle 2 (G2): LOG-06/07/09/10 VERIFIED; LOG-08 NOT VERIFIED (redesign: validateRule error for dated cycles without as_of; runtime evaluates today-WAT and deadline, U if they disagree; site must pass WAT date + deadline) |
| GB-F-015 | Medium | JSON/JSON-LD on /p/{slug} breakable with `</script>` → HTML injection / meta-refresh redirect | SEC-08 | C2 (pages) + R4 (catalogue check rejects `<`) | IN_PROGRESS |
| GB-F-016 | Medium | Report-based quarantine abusable (two reports by one person; re-quarantine after clear) | SEC-04, LOG-13 | R2 | IN_PROGRESS |
| GB-F-017 | Medium | Editors read all outbox emails + raw confirmation tokens (double opt-in forgeable) | SEC-06 | R2 | IN_PROGRESS |
| GB-F-018 | Medium | Subscribe flood: no per-address limit; can exhaust daily email cap | SEC-12 | R2 | IN_PROGRESS |
| GB-F-019 | Medium | Open redirect `/auth/callback?next=/%09/evil`; login CSRF (suspected) | SEC-05 | C2 | IN_PROGRESS |
| GB-F-020 | Medium | Reminder planning: late saves queue 7d+2d at once; no re-plan on deadline correction; second withdrawal not told; correction email wording; resend on lost completion | LOG-11, LOG-12, LOG-18, LOG-20, LOG-23 | R2 | IN_PROGRESS |
| GB-F-021 | Medium | Metrics: refused clicks counted, no placement attribution, UA misclassification, unbounded click token, UTC days | LOG-16, SEC-16, A1 I12 | R1 | IN_PROGRESS |
| GB-F-022 | Medium | /go disagrees with publishing (admin-approved links blocked; interstitial ignores structural risk) | LOG-15 | R1 | IN_PROGRESS |
| GB-F-023 | Medium | Build pipeline: checkCatalogue freezes builds on legitimate states, passes empty catalogue; verify-deploy only echoes DB hash; no pagination | LOG-05, LOG-21, LOG-26, A1 I9 | R4 | REVIEW — merged; orchestrator: 147/147 tests, fixture catalogue now rejected (QA-01); awaiting G2 cycle-2 |
| GB-F-024 | Medium | Countdown / "Closing this week" frozen at build time; programme pages 404 30 days after close | LOG-04, LOG-25 | C2 | IN_PROGRESS |
| GB-F-025 | Medium | Digest "New this week" includes re-checked old listings; double-counted items | LOG-17 | R2 | IN_PROGRESS |
| GB-F-026 | Medium | SECURITY DEFINER `app.*` functions executable by anon (latent); shim lacks Supabase default privileges | SEC-03 | R1 | IN_PROGRESS |
| GB-F-027 | Low | Deletion/consent propagation gaps: outbox rows keep email; in-flight email still sent; consent recorded before verification; reminder consent-off doesn't cancel queued | SEC-09, SEC-19, A1 I11 | R2 | IN_PROGRESS |
| GB-F-028 | Low | Webhook/token hygiene: tokens in logged URLs, dispatcher `Bearer undefined`, non-constant-time compare, Paystack currency/id checks, Turnstile hostname/action, rate limiter fail-open | SEC-13..15, SEC-17, LOG-19 | R4 (+R2 for record_payment SQL) | REVIEW — Worker/dispatcher part merged (staging observability added by orchestrator); SQL part with R2; awaiting G1 cycle-2 |
| GB-F-029 | Low | Sponsored placements keep promoting closed cycles | LOG-24, A1 I1 | R2 | IN_PROGRESS |
| GB-F-030 | Medium | Public copy states facts not in data: empty levels shown as "Any level", "residents of", JSON-LD always online, "usually runs every year" | A1 I3 | C2 | IN_PROGRESS |
| GB-F-031 | Low | No HSTS; deploy does not wait for CI | SEC-18 | C2 (_headers) + orchestrator (workflow) | IN_PROGRESS |
| GB-F-032 | Medium | Circular/narrow tests: P-04 tautological, allocate() model unused, property generator excludes predicate kinds, S-03 copies hash | G2 | R3 (eligibility), R4 (scripts) | IN_PROGRESS |
| GB-F-033 | Medium | GB037 aggregator-evidence guard + publish backstop bypassed (www/apex, trailing dot, userinfo, backslash, :443, m.) | SEC-20 (G1b on 0006) | R1 | IN_PROGRESS |
| GB-F-034 | Low | Editor lifts GB037 by reclassifying an aggregator as primary | SEC-21 | R1 | IN_PROGRESS |
| GB-F-035 | Low | Aggregator registered at a public suffix (edu.ng) blocks all *.edu.ng evidence and republishing | SEC-22 | R1 | IN_PROGRESS |
| GB-F-036 | Low | Staff account deletion blocked by source/source_check FKs without ON DELETE (NDPA erasure) | SEC-23 | R1 | IN_PROGRESS |
| GB-F-037 | High (integration) | Worker now fails closed unless go_resolve returns official_domain/allowed_domains; until R1's 0007 lands every /go returns 410 on the integration branch (nothing deployed) | R4 report | R1 | IN_PROGRESS |
| GB-F-038 | Low | Turnstile widgets lack data-action; Worker accepts missing action until TURNSTILE_REQUIRE_ACTION=1 | R4 report | C2 | IN_PROGRESS |
| GB-F-039 | Medium | Citizenship/residence/enrolment have no code list: "Nigeria", "NGA", case variants, `nysc` vs `graduate` give definite not_eligible | LOG-27 (G2 cycle 2) | R3 | REMEDIATION |
| GB-F-040 | Low | Removing preferred criteria drops a whole IF incl. a required condition → false "You meet the listed criteria" | LOG-28 | R3 | REMEDIATION |
| GB-F-041 | Medium | validateRule has no caller: publish-time rule validation promised by docs/06 is not enforced | LOG-29 | R3 (checkCatalogue + export) + C2 (admin console refuses publish on errors) | REMEDIATION |
| GB-F-005 | Low | Web fetching from this session is blocked (only WebSearch works); design/vendor research rests on search excerpts, not page views | C1 report | founder (env allowlist) | BLOCKED |
| GB-F-003 | Medium | deploy.yml runs on push to main and fails until secrets exist | bring-up | founder (X1) | BLOCKED |

## Detailed records

### GB-F-001
- Evidence: `npm run typecheck` → 75 × TS errors in packages/eligibility/test/*.ts and packages/distribution/test/dispatch.test.ts; app sources clean.
- Root cause: test helpers written as untyped JS; pack claimed "strict tsc clean" from the app-only config.
- Correction: type annotations only (no logic change). Acceptance: typecheck exit 0, 96/96 tests incl. 6 mutation controls still pass. Verified at 7a8109d.

## Wave-1 audit evidence (independently re-run by the orchestrator on the integration branch, merge d232e9c)
- `bash audit/repro/security/run.sh` (SKIP_SITE_BUILD=1): 45 VULNERABLE checks across SEC-01..07, 09, 10, 12, 16 — matches G1's report.
- `bash audit/repro/logic/sql/run-sql.sh`: 29 VIOLATION / 4 SPEC-HOLDS; `node --test audit/repro/logic/*.test.ts`: 31 fail / 8 pass — matches G2's report.
- Full detail for every finding (evidence, repro, root cause, impact, alternatives, acceptance test, residual risk): docs/audit/AUDIT-SECURITY.md, docs/audit/AUDIT-LOGIC.md. This register tracks ownership and status; those files hold the per-finding records.
- Acceptance rule for every GB-F-01x: the corresponding repro line must flip from VULNERABLE/VIOLATION to secure/SPEC-HOLDS, verified by the ORIGINAL auditor (G1/G2), plus regression tests in db/test or package tests, plus all existing gates green.
