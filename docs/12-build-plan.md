# 12 · Status and build plan

## What is in this pack, and how sure we are of it

| Part | Status | Evidence |
|---|---|---|
| Database schema, RLS, functions, cron, indexes (`db/`) | **Runs and is tested** | 85 assertions on Postgres 16, incl. concurrency, cron execution and index use |
| Domain packages (`packages/*`) | **Runs and is tested** | 96 Node tests, strict `tsc` clean |
| Edge Worker (`apps/worker`) | **Logic tested; never deployed** | 12 handler tests with a mocked database; Cloudflare runtime not exercised |
| Email templates + rendering | **Tested; previews rendered** | 8 tests; `emails/preview/` |
| Build and deploy-verification scripts | **Logic tested** | 3 tests; real network calls not exercised |
| OpenAPI contract | **Checked** | `scripts/check-openapi.py` (routes ⇔ Worker, RPCs ⇔ SQL) |
| Dispatcher Edge Function (Deno wrapper) | **Written, not run** | All logic it calls is tested in Node; the wrapper itself is ~50 lines of wiring |
| Astro site + admin console (`apps/site`) | **Written, not compiled** | Could not install npm packages in the authoring environment. Expect small compile fixes on first `astro check`. |
| CI and deploy workflows | **Written, YAML-valid, not run** | – |
| Specs (docs 01–11), legal drafts | Complete for v1 | Legal drafts need counsel |
| Visual design | **Deliberately open** | Slots in docs/11 waiting for references |

## Repository bring-up check (1 Dec 2026)

Run in a clean checkout after importing the pack (Node 22.23, Postgres 16, npm lockfile now committed):

| Check | Result |
|---|---|
| `npm ci` / `npm install` | OK; `package-lock.json` added so CI's `npm ci` works |
| `npm run typecheck` | **Was failing** (75 errors, all in test files: untyped helpers in `packages/eligibility/test/*` and one in `packages/distribution/test/dispatch.test.ts`). Fixed with type annotations only; no test logic changed. Now clean. |
| `npm test` | 96 / 96 pass (incl. the 6 mutation controls) |
| `npm run test:db` | 85 / 85 assertions, concurrency, cron and index checks pass on Postgres 16 |
| `python3 scripts/check-openapi.py` | OK: 20 paths, 24 operations |
| `npm run check -w @grantbase/site` | `astro check`: 0 errors, 0 warnings (14 files), so the site does compile |
| `npm run build -w @grantbase/site` | Builds 14 pages + Pagefind index against an empty catalogue (seeded build is still step 3) |
| `wrangler deploy --dry-run` | Worker bundles (19.7 KiB); the `[[ratelimits]]` binding is accepted by wrangler 4.169 (vendor check 1) |
| `npm run emails:preview`, `scripts/bundle-dispatcher.sh` | OK (Deno and the Supabase CLI are not installed here, so the dispatcher itself is still not run) |

Open items found during bring-up:

- `npm audit`: 1 critical + 3 high, all via `astro@5` (XSS advisories, plus bundled `sharp`/`zod`). The only fix is Astro 7 (a major upgrade). Decide before launch.
- `deploy.yml` runs on every push to `main`; it will fail until the GitHub secrets in `.env.example` exist (step 1).
- The old static page moved to `legacy/resource-hub/`; its Vercel project needs its Root Directory changed (see that README).

## Things to verify against current vendor docs before go-live

1. Workers rate-limit binding syntax in `wrangler.toml` (`[[ratelimits]]`).
2. Brevo transactional send request shape (`brevoSender`) and webhook event names (`/webhooks/email`).
3. Supabase: `token_hash` magic-link template variables, Edge Function bundling of files outside the function folder (we copy them with `scripts/bundle-dispatcher.sh`), Vault and `pg_net` availability on the chosen plan.
4. Paystack webhook IP allowlist (optional extra check) and live-mode signature key.

## Build order for the team

| # | Step | Owner | Estimate | Done when |
|---|---|---|---|---|
| 1 | Create accounts and environments: Supabase staging + prod, Cloudflare zone + Pages project, Brevo sender domain (SPF/DKIM/DMARC), Paystack test keys, GitHub secrets | lead | 1 day | `.env.example` fully populated in each place it says |
| 2 | Apply migrations to staging (`supabase db push`), run `db/cron.sql` after creating Vault secrets, bundle + deploy dispatcher, deploy Worker to staging | backend | 0.5 day | cron history shows green runs; `/go/{id}` on staging returns 404 for a random uuid |
| 3 | `npm ci`, `astro check`, fix compile errors in pages and islands; build against a 20-listing seed | frontend | 1–2 days | `npm run build -w @grantbase/site` green in CI |
| 4 | Playwright smoke tests: browse filters, listing → /go, save (signed in), sign-in via magic link (Supabase inbucket/mailpit locally), subscribe, report, admin publish/withdraw | frontend | 2 days | runs in CI against `astro preview` + local Supabase |
| 5 | Editorial seed: 60–100 real, verified FUTO/Owerri-relevant listings through the admin console | editors | 2 weeks part-time | `checkCatalogue` passes; each has evidence |
| 6 | Visual pass from the references (docs/11 process) | design + frontend | 3–5 days | token PR with screenshot diffs |
| 7 | Monitoring: Sentry (optional), uptime monitor, Actions pinned to SHAs, Dependabot | lead | 0.5 day | alerts reach a phone |
| 8 | Recovery: weekly catalogue `pg_dump` Action; `member_export(uuid)` saved query; manual-unsubscribe-by-email fallback on `/u` before any secret rotation | backend | 0.5 day | restore drill done once on staging |
| 9 | Legal: counsel reviews docs/legal; fill entity details; decide digest age policy | founder + counsel | external | drafts lose the "DRAFT" banner |
| 10 | Staging QA (docs/10 §Manual QA) and launch checklist; switch DNS | all | 1 day | all 10 QA steps pass |

Total engineering before launch: about **9–12 working days** for one full-stack developer, plus editorial seeding in parallel, excluding legal turnaround.

## Later phases (schema or hooks already present)

| Feature | Ready in the schema | Needs |
|---|---|---|
| Two-person eligibility encoding UI | `eligibility_spec.encoded_by/second_encoded_by/verified` | editor UI + diff view |
| Telegram weekly post | `outbox.channel = 'telegram'` | bot token, template, dispatcher branch |
| Sponsor reports by email | `sponsor_report` template, `packages/commercial` metric ladder | monthly job that builds rows per campaign |
| Partner boards | `placement.slot`, `v_active_placement` | page template |
| Server-side "fits you" emails | `profile` table, `profile_matching` consent purpose | NDPA s.37 review, matching job |
| Per-listing OG images | – | build-time image generation within the page-weight budget |

## Known limitations (accepted for v1)

- The magic-link email always returns to `/saved`; the `?next=` the visitor came from is not preserved through email.
- The admin console is a single page with plain forms: fine for 1–3 editors, not for a large team.
- Browse filters run client-side over pre-rendered cards; past ~1,500 live listings switch to Pagefind filters or paginate.
- Rate limiting at the edge is approximate by design; the database holds the real limits.
