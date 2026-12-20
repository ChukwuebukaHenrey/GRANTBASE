# 10 · Testing

## Commands

| Command | Runs | Needs |
|---|---|---|
| `npm test` | 96 Node tests: domain packages, Worker handlers, email rendering, build/verify scripts | Node ≥ 22.23.4 (native TypeScript), nothing else |
| `npm run test:db` | 85 database assertions: schema, RLS, functions, concurrency, cron, index usage | `psql` + a Postgres 16 server (`PGHOST`, `PGUSER`, optional `TEST_DB`) |
| `npm run typecheck` | `tsc` strict over packages, Worker and scripts | `npm ci` (TypeScript, @types/node) |
| `python3 scripts/check-openapi.py` | spec parses, `$ref`s resolve, Worker routes ⇔ spec, RPCs exist in SQL | Python 3 + PyYAML |
| `npm run check -w @grantbase/site` | `astro check` for pages and islands | `npm ci` |
| `npm run emails:preview` | renders every email to `emails/preview/` for eyeballing | Node |

CI (`.github/workflows/ci.yml`) runs all of them on every PR against a Postgres 16 service container.

## What is covered

### Database (`db/test/10_tests.sql`, `20_concurrency.sh`, `25_cron_stub.sql`, `30_explain.sql`)

| Area | Tests |
|---|---|
| Publishing gates | T01–T03 nothing public before publishing, members can't publish, status can't be set directly · T04a evidence required · T20a off-domain link needs admin · T20b quarantine needs admin · T22 editors can't lower risk; fee listings need admin · T23 four-eyes for medium risk |
| Public read model | T04b–e published cycles public, unpublished edits invisible, internal fields hidden |
| Members | T05 saves only own + published · T06 18+ gate · T21 settings and consent ledger privacy |
| Reminders | T07 consent required, no duplicates |
| `/go` | T08 allowlist (subdomains, listed hosts, suffix tricks), scanner and burst filtering, unpublished cycles unresolvable · T19 redirect follows the approved snapshot, not edits |
| Withdrawal | T09 blocklist before rebuild, savers notified, admin-only reinstate |
| Reports | T10 duplicates, two-reporter quarantine |
| Outbox | T11 priorities, reserve, suppression, retries, dead-letter · T18 skip |
| Subscriptions | T12 double opt-in, token single use, unsubscribe, suppressed can't resubscribe |
| Deploy verification | T13 hash mismatch fails the version, match marks it live |
| Placements | T14 sponsored slots live in their own read model; organic catalogue identical with and without them |
| Quotas, payments, calendar, deletion, expiry | T15 |
| Privilege boundary | T16 anon/authenticated cannot call service functions |
| Digest, email context, verification queue | T17 |
| Concurrency | C1 12 parallel claimers never double-claim · C2 200 parallel quota spends stop at exactly 50 |
| Cron | CR1 all 7 scheduled commands execute against the real schema; file is idempotent |
| Indexes | X1 burst filter, quota count and saver lookup use their indexes |

### Node

| Suite | Highlights |
|---|---|
| eligibility (27) | 19 acceptance cases, 4 property tests on random trees (6 mutants killed, 9-row decision table), 4 UI tests (no verdict promises eligibility; unverified rules never decide) |
| catalogue (10) | deadline formatting in WAT, countdowns, risk scoring, browse filters, type labels = DB seed (C-TAX) |
| platform (8) | tokens, SHA-256 equal to Postgres, redirect decision table, user-agent classes, every GB error code has copy (P-ERR scans migrations) |
| distribution (20) | allocation mirrors SQL, template escaping, compliance gate, dispatcher retry/skip/quota paths, every template rendered with real data |
| worker (12) | `/go` fail-closed and block paths, Turnstile, validation, enumeration-safe subscribe, scanner-safe unsubscribe, Paystack HMAC, bounce webhook, ICS validity, security headers |
| scripts (3) | catalogue sanity gate, version meta parsing, deploy verification marks live only on match |
| commercial | sponsor report metric ladder and cost per click |

## Not covered here (and why)

| Gap | Why | Covered by |
|---|---|---|
| Astro pages and islands render | `npm` packages not installable in the authoring environment | `astro check` in CI; manual QA script below; add Playwright smoke tests (build plan step 4) |
| Real Supabase (Auth, PostgREST quirks, Vault, pg_cron) | tests use plain Postgres + a shim | staging smoke test after each migration |
| Brevo and Paystack APIs | external | staging with sandbox keys |
| Load | – | `/go` is one RPC; check p95 in staging with 50 rps for 5 minutes before launch |

## Manual QA before launch (staging)

1. On a phone, sign up with a new email, confirm adulthood, copy the code from Gmail and verify that it opens the correct account. Test any compatibility link separately and check that the callback asks before continuing.
2. Try signing up without ticking 18+: the form refuses; via API the trigger refuses (GB001).
3. Save a listing; confirm the reminder arrives when the deadline is moved to 2 days out and `plan_reminders` runs.
4. Publish a correction to a saved listing; confirm the "Updated" email.
5. Withdraw it; confirm `/go` is blocked within seconds and the "Removed" email arrives.
6. Report a listing from two different networks; confirm quarantine.
7. Subscribe, confirm, receive a digest, unsubscribe from the Gmail "Unsubscribe" header link.
8. Pay a test Paystack charge; confirm the campaign activates once even if the webhook is replayed.
9. Run Lighthouse on `/`, `/discover` and one `/p/*` with Slow 4G throttling. Require performance ≥ 90 and accessibility = 100.
10. Use a disposable account. Save a dated listing, rotate its calendar link and verify the latest URL returns the event. Delete the account. Confirm the saves are gone and that the same URL returns no events.

## Regenerating generated docs

`scripts/gen-taxonomy-doc.sh` rebuilds docs/08-taxonomy.md from a database with the migrations applied (run it right after `npm run test:db`, which leaves the test database in place).
