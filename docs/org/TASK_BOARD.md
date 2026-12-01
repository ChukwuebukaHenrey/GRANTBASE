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
| A1 | A Architecture | Canonical spec, scope tiers, invariant→enforcement matrix, conflicts | arch-A1 | `architecture/canonical-spec` | docs/CANONICAL_SPEC.md, docs/DECISION_LOG.md | – | IN_PROGRESS |
| G1 | G Audit | Adversarial security/privacy audit of DB, RLS, functions, Worker, dispatcher, site islands | audit-G1 | `audit/security` | docs/audit/AUDIT-SECURITY.md, audit/repro/security/** | – | IN_PROGRESS |
| G2 | G Audit | Adversarial logic audit of business rules (eligibility, publishing, expiry, /go, outbox, sponsorship, metrics) | audit-G2 | `audit/logic` | docs/audit/AUDIT-LOGIC.md, audit/repro/logic/** | – | IN_PROGRESS |
| H1 | H QA | Independent browser tests: journeys, states, 360px/320px, a11y (axe), page weight | qa-H1 | `test/H1-e2e` | tests/e2e/**, playwright config, test fixtures, package.json scripts/devDeps | – | IN_PROGRESS |
| D1 | D Platform | Clear npm audit (Astro major upgrade), pin Actions, Dependabot, CI e2e job slot | platform-D1 | `feature/platform-hardening` | apps/site/package.json, package-lock.json, .github/** | – | INTEGRATED (d55286e..7f9fe0c) |
| E1 | E Data | Opportunity source registry, check cadence, duplicate-candidate detection (deterministic, no AI) | data-E1 | `feature/source-registry` | db/migrations/0006_*, db/test/40_*, docs/13-sources.md, scripts/db-test.sh (append only) | – | IN_PROGRESS |
| B1 | B Research | Competitors, vendor limits/pricing/terms verification, source landscape across disciplines | research-B1 | `research/market` | docs/research/** | – | INTEGRATED (c681b26; vendor facts via official doc search; competitor UX unmeasured) |
| C1 | C Design | Design reference board, IA/sitemap, journeys, component inventory (no final visuals) | design-C1 | `design/research` | docs/design/** | – | INTEGRATED (51aff13; refs graded S/U — no page actually viewed) |
| I* | I Remediation | Fix verified wave-1 findings, one branch per finding | – | `fix/GB-F-nnn` | per finding | G1, G2 | READY (waits) |
| J1 | J Integration | Merge wave-1 branches, run full gates, record evidence | orchestrator | integration | – | all wave 1 | READY (waits) |
| F1 | F Growth | SEO foundations (sitemap.xml, canonical, JSON-LD, OG) | – | `feature/seo` | apps/site (non-visual) | D1 | READY (wave 2) |
| D2 | D Platform | Recovery: weekly catalogue dump Action, member_export, manual unsubscribe fallback | – | `feature/recovery` | migration 0007+, .github | D1, E1 | READY (wave 2) |
| X1 | founder | Accounts, keys, environments (build plan step 1) | founder | – | – | – | BLOCKED (founder) |
| X2 | founder | Creative direction approval | founder | – | – | C1 | BLOCKED (founder) |
