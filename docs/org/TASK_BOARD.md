# Task board

Baseline commit: `7a8109d` (pack imported, all gates green — see TEST_EVIDENCE.md §0).

## Execution capability (disclosed)

- Real sub-agents: yes (Claude Code `Agent` tool, background, each in its own git worktree). Parallelism is bounded by cost, not by the platform: wave 1 runs 7 agents.
- Web: harness WebSearch/WebFetch work; direct outbound HTTP from the container is blocked except package registries. No Docker daemon, so no local Supabase stack: DB work uses Postgres 16 + `db/test/00_supabase_shim.sql`.
- No credentials for Supabase, Cloudflare, Brevo, Paystack or the GitHub Actions runner (founder step 1). Nothing is deployed.
- Agents do not keep running between sessions. State lives in these files.

## Dependency graph (wave 1 → wave 2)

```
A1 canonical spec ─────────┐
G1 security audit ─────────┼──► I* remediation (wave 2) ──► G re-verify ──► H regression ──► J integrate
G2 logic audit ────────────┘                                   ▲
H1 e2e + a11y + weight tests ── (independent oracle from docs/05) ┘
D1 platform hardening (Astro upgrade, CI pinning) ──► J integrate
E1 source registry + dedupe (migration 0006) ──► G re-audit ──► J integrate
B1 market/vendor research ──► A1 decision log updates (wave 2)
C1 design research board ──► founder creative approval (BLOCKED on founder)
```
Wave 1 tasks are mutually independent by file ownership. Migrations: only E1 may add `0006_*` in wave 1; remediation takes `0007+` in wave 2.

## Events

- 1 Dec ~13:00 UTC: worktrees were created from `main` (c007f29) instead of the integration branch; all agents were corrected to rebase onto it before producing work (verified per merge with `git merge-base --is-ancestor 7ab0924`).
- 1 Dec ~14:xx UTC: A1, G1, G2, H1, E1 stopped on the account's 5-hour API usage limit; resumed 15:02 UTC with their uncommitted work intact.

## Tasks

| ID | Team | Objective | Owner (agent) | Branch | Files owned | Depends on | Status |
|---|---|---|---|---|---|---|---|
| A1 | A Architecture | Canonical spec, scope tiers, invariant→enforcement matrix, conflicts | arch-A1 | `architecture/canonical-spec` | docs/CANONICAL_SPEC.md, docs/DECISION_LOG.md | – | INTEGRATED (3bb8093) |
| G1 | G Audit | Adversarial security/privacy audit of DB, RLS, functions, Worker, dispatcher, site islands | audit-G1 | `audit/security` | docs/audit/AUDIT-SECURITY.md, audit/repro/security/** | – | INTEGRATED (047314d; repros re-run by orchestrator) |
| G2 | G Audit | Adversarial logic audit of business rules (eligibility, publishing, expiry, /go, outbox, sponsorship, metrics) | audit-G2 | `audit/logic` | docs/audit/AUDIT-LOGIC.md, audit/repro/logic/** | – | INTEGRATED (ba47036; repros re-run by orchestrator) |
| H1 | H QA | Independent browser tests: journeys, states, 360px/320px, a11y (axe), page weight | qa-H1 | `test/H1-e2e` | tests/e2e/**, playwright config, test fixtures, package.json scripts/devDeps | – | IN_PROGRESS |
| D1 | D Platform | Clear npm audit (Astro major upgrade), pin Actions, Dependabot, CI e2e job slot | platform-D1 | `feature/platform-hardening` | apps/site/package.json, package-lock.json, .github/** | – | INTEGRATED (d55286e..7f9fe0c) |
| E1 | E Data | Opportunity source registry, check cadence, duplicate-candidate detection (deterministic, no AI) | data-E1 | `feature/source-registry` | db/migrations/0006_*, db/test/40_*, docs/13-sources.md, scripts/db-test.sh (append only) | – | REVIEW (4a2bdc7 integrated; 154 DB assertions green; awaiting G1 re-audit of 0006) |
| B1 | B Research | Competitors, vendor limits/pricing/terms verification, source landscape across disciplines | research-B1 | `research/market` | docs/research/** | – | INTEGRATED (c681b26; vendor facts via official doc search; competitor UX unmeasured) |
| C1 | C Design | Design reference board, IA/sitemap, journeys, component inventory (no final visuals) | design-C1 | `design/research` | docs/design/** | – | INTEGRATED (51aff13; refs graded S/U — no page actually viewed) |
| I* | I Remediation | Fix verified wave-1 findings, one branch per finding | – | `fix/GB-F-nnn` | per finding | G1, G2 | READY (waits) |
| J1 | J Integration | Merge wave-1 branches, run full gates, record evidence | orchestrator | integration | – | all wave 1 | READY (waits) |
| F1 | F Growth | SEO foundations (sitemap.xml, canonical, JSON-LD, OG) | – | `feature/seo` | apps/site (non-visual) | D1 | READY (wave 2) |
| D2 | D Platform | Recovery: weekly catalogue dump Action, member_export, manual unsubscribe fallback | – | `feature/recovery` | migration 0007+, .github | D1, E1 | READY (wave 2) |
| X1 | founder | Accounts, keys, environments (build plan step 1) | founder | – | – | – | BLOCKED (founder) |
| X2 | founder | Creative direction approval | founder | – | – | C1 | BLOCKED (founder) |

## Wave 2 (launched 1 Dec ~16:30 UTC after the founder supplied the approved design)

| ID | Team | Objective | Branch | Files owned | Findings | Status |
|---|---|---|---|---|---|---|
| R1 | I Remediation (opus) | Publishing integrity: status transitions, URL validation, four-eyes/org-domain/risk floor, /go consistency, click logging, app.* grants | fix/R1-publishing-integrity | db/migrations/0007_integrity.sql, db/test/50_integrity.sql, shim, errors.ts (append GB040–049), docs/02 | GB-F-010, 011(SQL), 012, 021(SQL), 022, 026 | IN_PROGRESS |
| R2 | I Remediation (opus) | Lifecycle & notifications: snapshot-driven expiry/reminders/calendar, reminder planning, reports, outbox privacy, subscribe limits, digest, deletion/consent, payments, placements | fix/R2-lifecycle | db/migrations/0008_lifecycle.sql, db/test/60_lifecycle.sql, packages/distribution, cron.sql, errors.ts (append GB050–059), docs/07 | GB-F-013, 016, 017, 018, 020, 025, 027, 028(SQL), 029 | IN_PROGRESS |
| R3 | I Remediation (sonnet) | Eligibility engine: unknown→U, validateRule, preferred, age in WAT, reason consistency, real invariance/property tests | fix/R3-eligibility | packages/eligibility, docs/06 | GB-F-014, 032 | IN_PROGRESS |
| R4 | I Remediation (sonnet) | Worker redirect re-check, UA classes, catalogue checks (empty/fixture/`<`), paginated fetch, real deploy verification, webhook/token hygiene, check-openapi RPC check | fix/R4-edge-and-build | apps/worker, dispatcher, scripts (not db-test.sh), packages/platform (not errors.ts), packages/commercial, docs/03, docs/09 | GB-F-011(edge), 015(build), 021(UA), 023, 028 | IN_PROGRESS |
| C2 | C Frontend (opus) | Implement approved design (tokens, fonts per licence, Home/Discover/Detail/islands/admin restyle) + site-side fixes | feature/C2-approved-design | apps/site, packages/catalogue, docs/11, docs/05, docs/design/IMPLEMENTED.md | GB-F-004, 015(pages), 019, 024, 030, 031(headers) | IN_PROGRESS |
| J2 | J Integration (orchestrator) | deploy.yml: code gate before deploy + daily 23:05 UTC rebuild | integration | .github/workflows/deploy.yml | GB-F-031, GB-F-024 | INTEGRATED |
| G1b/G2b | G Audit | Re-verify R1–R4/C2 corrections with the original repros (cycle 2), then integrated verification (cycle 3) | audit/* | docs/audit | all | READY (waits for R*) |
| H1 | H QA | Browser/a11y/weight suite (still running from wave 1; will be re-pointed at C2's design) | test/H1-e2e | tests/** | – | IN_PROGRESS |

Decisions recorded by the orchestrator (ordinary engineering, not founder-level):
- ADR-40: `/discover` is the canonical discovery route (approved design + handoff); `/browse` 301 → `/discover` with query preserved. No public site exists yet, so the rename is free.
- ADR-41: The approved design is implemented as Grantbase's own code from the founder's tokens and layouts; Framer template code, demo content, template attribution and sample records are not reused (see R11).
