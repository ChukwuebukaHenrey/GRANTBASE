# Handoff — continuation state

**20 December 2026** · The current staging branch is `feat/automated-source-collection`. Use [the staging handoff](../14-staging-handoff.md), [owner decisions](LAUNCH_DECISIONS.md) and [release checks](STAGING_RELEASE.md) for current work. Earlier build notes below are historical.

## Earlier integration notes

> **Latest (2 Dec 2026, later):** wave 3 merged — migrations 0008 (lifecycle/notifications/privacy) and 0009 (pre-launch security) verified by independent audit G3 (MERGE WITH FOLLOW-UPS). Before-launch queue: GB-F-056..059 (SEC-65, 66, 60+LOG-41, 61) and privacy GB-F-065 (needs counsel). Then R3 round 2 (eligibility).
>
> **Earlier (2 Dec 2026):** founder priorities 1 and 2 are DONE and merged: (1) browser suite re-pointed at the approved design — strict run 823 passed / 0 failed (TEST_EVIDENCE §4); (2) migration 0007 publishing integrity merged after independent cycle-2 audit G1d ("MERGE WITH FOLLOW-UPS") — 300 DB assertions, /go contract restored (TEST_EVIDENCE §5). Next queue (founder to choose): pre-launch follow-ups GB-F-045..049 and 053 (Medium); R2 lifecycle/notifications/privacy (draft on fix/R2-lifecycle); R3 round 2 eligibility (GB-F-014 LOG-08, 039, 040, 041 checkCatalogue part). Run at most 2 agents at once.


Last updated: 1 Dec 2026 ~21:00 UTC by the orchestrator. Integration branch: `ccr-c76c623e-m374yp` (pushed). Commit rule: no attribution trailers.

## Objective
Turn the Grantbase engineering pack into a verified, launch-ready MVP through parallel agent teams (founder directive, 1 Dec 2026), implementing the founder-approved design (package + Framer project PoIh9qwfE4lTIa3Wtzbq).

## Integrated and verified (orchestrator re-runs; see TEST_EVIDENCE.md)
- Wave 1: pack import, D1 platform (Astro 7, 0 vulns), B1 research, C1 design research, A1 canonical spec + decision log, E1 source registry (0006), G1/G1b security audit, G2 logic audit, H1 browser suite (657 pass).
- Wave 2 merged: R3 eligibility (cycle 2 found LOG-08 not fixed + LOG-27..29 → back with R3), R4 edge/build/dispatcher (147/147 Node tests; Worker fails closed on /go until R1 lands go_resolve contract, GB-F-037).

## Stopped by the founder (1 Dec ~21:xx UTC) — not resumed; work preserved on local branches
| Agent | Branch | Saved state |
|---|---|---|
| R1 | fix/R1-publishing-integrity | WIP commit 37d3e5d: 0007_integrity.sql draft (untested, saved by orchestrator) |
| R2 | fix/R2-lifecycle | 4 commits: 0008 draft (f5fe027), test alignments (3a6fd86), GB050 copy (e876708), distribution copy/skip logic (0fcbe60) — untested as a whole |
| R3 round 2 | fix/R3-eligibility | nothing new saved (round 1 already integrated) |
| G1c | audit/security | commit 79182a7: cycle-2 verification of R4, new SEC-30, SEC-32 (not yet merged) |
Pushed to GitHub at the founder's request (1 Dec): fix/R1-publishing-integrity, fix/R2-lifecycle, audit/security. Not merged, no PRs. Only C2 continues (founder decision); everything else stays stopped until the founder says otherwise.

## In flight (before the stop)
| Task | Branch | Notes |
|---|---|---|
| R1 publishing integrity + SEC-20..23 + go_resolve contract | fix/R1-publishing-integrity | restarted after losing unsaved work; migration 0007, GB040–049 |
| R2 lifecycle/notifications/privacy | fix/R2-lifecycle | restarted after losing unsaved work; migration 0008, GB050–059 |
| R3 round 2: LOG-08 redesign, LOG-27/28/29 | fix/R3-eligibility | also owns scripts/lib.ts for LOG-29 |
| C2 approved design + site fixes + QA findings + validateRule in console + Turnstile data-action | feature/C2-approved-design | has committed display helpers (c74c916) |
| G1c cycle-2 re-verify of R4 | audit/security | |

## Next actions
1. Merge each report only after: base check, merge, re-run of all gates (npm test, typecheck, check-openapi, test:db, test:e2e, repro runners), record in TEST_EVIDENCE.md.
2. Cycle 2: every R*/C2 fix re-verified by the original auditor (G1 for SEC, G2 for LOG). G2's context is very large: spawn a FRESH logic auditor with docs/audit/AUDIT-LOGIC.md as input instead of resuming it.
3. Cycle 3: integrated verification on the integration branch (full repro runners + e2e re-pointed at C2's routes by H1).
4. Then: release-readiness report (implemented+verified / unverified / deferred / blocked / rejected), founder handoff.

## Founder decisions pending
R1 accounts/keys · R2 earlier research docs · R6/ADR-38 Supabase Pro · ADR-24 under-18 policy · ADR-26 no ad networks · R11 Overtake template licence · R12 font licences (C2 checking) · GB-F-005 research hosts in network policy · E1 questions (who may set source permission; re-check interval 14 days; automated collection never/when).

## Operational notes
- The account hits its 5-hour API limit with ~5 parallel agents; agents must commit after each step (lost work once).
- Postgres 16 stops when the worker restarts: `pg_ctlcluster 16 main start`.
- Agent worktrees are created from `main` (old static site); every brief must start with `git checkout -B <branch> ccr-c76c623e-m374yp`.
