# Test evidence (executed results only)

## §0 Baseline — commit 7a8109d, 1 Dec 2026, Node 22.23.5, Postgres 16
| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 (after GB-F-001 fix) |
| `npm test` | 96 tests, 96 pass, 0 fail |
| `PGHOST=localhost PGUSER=postgres npm run test:db` | 85 `ok -` assertions; ALL SQL / CONCURRENCY / CRON TESTS PASSED; X1 index usage ok |
| `python3 scripts/check-openapi.py` | openapi ok: 20 paths, 24 operations |
| `npm run check -w @grantbase/site` | 0 errors, 0 warnings, 0 hints (14 files) |
| `npm run build -w @grantbase/site` | 14 pages, Pagefind indexed 14 pages (empty catalogue) |
| `wrangler deploy --dry-run` | bundle 19.74 KiB / gzip 7.07 KiB; RATE_LIMITER binding accepted |
| `npm audit` | 1 critical, 3 high, 1 low — all via astro@5 (GB-F-002) |

## §1 Integration checkpoint 1 — D1 + C1 merged (1 Dec 2026)
Run by the orchestrator on the integration branch after `npm ci` (independent re-run, not the agent's claim).
| Command | Result |
|---|---|
| `npm audit` | found 0 vulnerabilities (was 1 critical, 3 high, 1 low) — GB-F-002 |
| `npm run typecheck` | exit 0 |
| `npm test` | 96 pass, 0 fail |
| `npm run check -w @grantbase/site` (Astro 7.4.13) | 0 errors, 0 warnings |
| `npm run build -w @grantbase/site` | 14 pages built; Pagefind indexed 14 pages |
| `python3 scripts/check-openapi.py` | openapi ok: 20 paths, 24 operations |
| `TEST_DB=gb_integ npm run test:db` | exit 0; 85 `ok -` assertions |
| YAML parse of workflows + dependabot.yml | ok |
Not verified here: GitHub Actions runs (no runner access from this session); Astro v6/v7 upgrade guides could not be read (docs.astro.build unreachable) — compatibility rests on check + build + D1's HTML diff.

## §2 Integration checkpoint 2 — wave-1 complete (A1, E1, G1, G1b, G2, H1 merged), 1 Dec 2026
Re-run by the orchestrator on the integration branch:
| Command | Result |
|---|---|
| `npm test` | 96 pass, 0 fail |
| `npm run typecheck` | exit 0 |
| `python3 scripts/check-openapi.py` | openapi ok: 20 paths, 24 operations |
| `TEST_DB=gb_integ2 npm run test:db` | exit 0; 154 `ok -` assertions (85 pack + 69 source registry) |
| `bash audit/repro/security/run.sh` (SKIP_SITE_BUILD=1) | 45 VULNERABLE lines (SEC-01..07,09,10,12,16) — reproduces G1 |
| `bash audit/repro/logic/sql/run-sql.sh` | 29 VIOLATION / 4 SPEC-HOLDS — reproduces G2 |
| `node --test audit/repro/logic/*.test.ts` | 39 tests: 8 pass / 31 fail — reproduces G2 (expected until remediation) |
| `npm run test:e2e` (fixture build, Chromium, 3 viewports) | 657 passed, 99 skipped (by design), 0 unexpected failures; known deviations marked `known('QA-nn')` |
Event: all wave-2 agents stopped on the account's 5-hour API limit (~18:xx UTC); resumed 20:08 UTC. R1/R2 had not yet written files to disk; R3/R4 had uncommitted changes; C2 had committed display helpers (c74c916).

## §3 Integration checkpoint 3 — R3, R4, C2 merged (2 Dec 2026, ~01:30 UTC)
Re-run by the orchestrator on the integration branch:
| Command | Result |
|---|---|
| `npm ci` / `npm audit` | 0 vulnerabilities (after ws override, GB-F-043) |
| `npm test` | 159 pass, 0 fail |
| `npm run typecheck` | exit 0 |
| `python3 scripts/check-openapi.py` | ok: 8 RPCs found in SQL, 20 paths, 24 operations |
| `npm run check -w @grantbase/site` | 0 errors, 0 warnings |
| `npm run build -w @grantbase/site` | 14 pages (empty catalogue) |
| `wrangler deploy --dry-run` (prod + staging) | 26.41 KiB |
| `node --test audit/repro/logic/eligibility.repro.test.ts` (after R3) | 23/24 pass; LOG-08 open |
| `npm run test:e2e` (fixture build, 3 viewports, 20.4 min) | 350 passed, 99 skipped; the other 307 of 756 failed or did not run (exact split not captured). Expected: H1's specs still target /browse, old selectors and old copy; C2 listed every change. Re-pointing the suite (H1) has not been done because the QA agent was stopped. Not yet evidence of correct or incorrect behaviour of the new pages. |
| `TEST_DB=gb_r1_orch db-test.sh` on fix/R1-publishing-integrity (not merged) | exit 0, 154 assertions with 0007 applied |
| security repros on fix/R1-publishing-integrity | secure: SEC-01, 02, 03, 20, 21, 22; still vulnerable: SEC-04, 06, 09, 12 (R2 scope), SEC-10 calendar + save repoint, SEC-16 burst; sec07 script aborts at GB040 (the fix) so its later checks did not run |

## §4 Integration checkpoint 4 — H2 re-pointed suite merged + QA-21 fixed (2 Dec 2026)
Re-run by the orchestrator on the integration branch:
| Command | Result |
|---|---|
| `node tests/e2e/scripts/build-site.mjs` + `E2E_STRICT=1 npx playwright test --trace off` (strict: every spec deviation fails; 3 builds: fixture, empty, placements; viewports 320/360/1280) | first run 822 passed, 1 failed, 158 skipped — the failure was a harness race (parallel workers sharing tests/e2e/artifacts/weight.json); fixed by writing one file per page; re-run: **823 passed, 0 failed, 158 skipped** (skips by design: phone-only or viewport-independent tests) |
| known() markers remaining | none (QA-21 fixed in apps/site/src/pages/discover.astro: role=region) |
| `npm test` / `npm run typecheck` | 159 pass / exit 0 |
QA-01..18, 20 verified FIXED by H2 with genuinely passing strict tests (docs/audit/QA-H2.md); QA-21 found by H2 and fixed by the orchestrator.

## §5 Integration checkpoint 5 — migration 0007 merged (R1b + G1d), 2 Dec 2026
Re-run by the orchestrator on the integration branch after merging fix/R1b-integrity and audit/G1d-0007:
| Command | Result |
|---|---|
| `npm ci` / `npm audit` | 0 vulnerabilities |
| `npm test` / `npm run typecheck` | 160 pass, 0 fail / exit 0 |
| `python3 scripts/check-openapi.py` | ok: 8 RPCs, 20 paths, 24 operations |
| `npm run check -w @grantbase/site` | 0 errors |
| `wrangler deploy --dry-run` | 26.51 KiB; TURNSTILE_REQUIRE_ACTION="1" bound |
| `TEST_DB=gb_integ4 npm run test:db` | exit 0, 300 `ok -` assertions (154 + 146 in 50_integrity.sql) |
| e2e build + `E2E_STRICT=1 playwright test` | 823 passed, 0 failed, 158 skipped |
| `bash audit/repro/security/run.sh` (updated harness) | secure: SEC-01 (23), 02 (16 live), 03, 05 (live), 07 (14), 08, 10 (10), 13 (8), 14, 15, 16, 17, 20 (16), 21, 22, 23, 40 (73 hostile URLs), legit flows; still VULNERABLE: R2 scope SEC-04, 06, 09, 10 calendar, 12; follow-ups SEC-30, 32, 42..49, SEC-13 legacy ?key=, SEC-17 (closed now by config); stale scripts sec02_host_parse.mjs/sec20_source_hosts.mjs (copy the pre-0007 regex and pre-C2 filter; superseded by sec40_host_live.mjs and the H2 e2e SEC-05 tests) |

## §6 Integration checkpoint 6 — wave 3 merged: 0008 (R2b) + 0009 (F1), audited by G3 (2 Dec 2026)
| Command | Result |
|---|---|
| combined branch combo/wave3 (109377c): `npm test` / typecheck / check-openapi / site check / worker dry-run | 175 pass / 0 / ok / 0 errors / 28.43 KiB |
| combined branch: `npm run test:db` | 461 ok (300 + 80 in 60_lifecycle + 81 in 70_prelaunch); one fixture adjusted for 0009 subdomain rule |
| combined branch: e2e build + strict run | 823 passed, 0 failed, 158 skipped |
| G3 independent audit | MERGE WITH FOLLOW-UPS; all in-scope findings VERIFIED except SEC-13 ?key= (unchanged); new SEC-60..67, LOG-40/41, privacy P-1..P-10 |
| integration after merge (20aa50f): npm audit / npm test / typecheck / check-openapi / test:db | 0 vulns / 175 pass / 0 / ok / 461 ok |
