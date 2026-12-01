# Issue register

One record per finding. IDs `GB-F-nnn` are assigned by the orchestrator when an audit or QA report is triaged.
Record format (all fields required for High/Critical): ID · Requirement/invariant · Severity · Evidence · Files/functions · Reproduction · Root cause · User / technical / commercial impact · Alternatives · Selected correction · Steps · Dependencies · Regression risk · Acceptance tests · Residual risk · Owner · Verification status.

| ID | Severity | Title | Source | Owner | Status |
|---|---|---|---|---|---|
| GB-F-001 | High | `npm run typecheck` failed (75 errors in test files) — CI would never go green | bring-up | orchestrator | VERIFIED (fixed in 7a8109d; typecheck exit 0) |
| GB-F-002 | Critical | `astro@5` carries critical/high advisories (XSS in define:vars, spread props; sharp, zod) | npm audit | D1 | IN_PROGRESS |
| GB-F-003 | Medium | deploy.yml runs on push to main and fails until secrets exist | bring-up | founder (X1) | BLOCKED |

## Detailed records

### GB-F-001
- Evidence: `npm run typecheck` → 75 × TS errors in packages/eligibility/test/*.ts and packages/distribution/test/dispatch.test.ts; app sources clean.
- Root cause: test helpers written as untyped JS; pack claimed "strict tsc clean" from the app-only config.
- Correction: type annotations only (no logic change). Acceptance: typecheck exit 0, 96/96 tests incl. 6 mutation controls still pass. Verified at 7a8109d.
