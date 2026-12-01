# Grantbase

Verified scholarships, internships, fellowships and competitions for Nigerian students. Free for students; paid for by organisations that want to reach them.

**Start here:** [docs/00-index.md](docs/00-index.md). **What is tested vs only written:** [docs/12-build-plan.md](docs/12-build-plan.md).

## Repository layout

```
db/
  migrations/        0001 core · 0002 security (RLS, triggers, views) · 0003 functions · 0004 taxonomy seed · 0005 indexes
  cron.sql           pg_cron schedule (applied per environment; reads Vault)
  test/              shim (TEST ONLY), SQL assertions, concurrency, cron stub, index checks
packages/            UI-independent domain logic, tested in Node
  eligibility/       three-valued rule engine + verdict copy
  catalogue/         deadlines (WAT), risk scoring, browse filters, type labels
  platform/          tokens, hashing, /go decision, user-agent classes, DB error copy
  distribution/      outbox allocation, email templates + rendering, dispatcher loop
  commercial/        sponsor report metric ladder
apps/
  worker/            Cloudflare Worker: /go, public forms, email links, calendar, webhooks
  site/              Astro static site + islands + editor console (/admin)
supabase/functions/dispatcher/   Deno wrapper around packages/distribution
scripts/             db-test, catalogue fetch + checks, deploy verification, email previews, OpenAPI check, taxonomy doc
emails/              Supabase magic-link template; rendered previews (generated)
docs/                specs 01–12, OpenAPI, legal drafts
legacy/resource-hub/ the original static FUTO Resource Hub page (reference only; see its README)
.github/workflows/   ci.yml, deploy.yml
```

## Quick start

Requirements: Node ≥ 22.23.4 (see `.nvmrc`; runs TypeScript natively, Astro 7 needs it), Postgres 16 client + server for DB tests, Python 3 + PyYAML for the OpenAPI check.

```bash
npm ci
npm test                                   # 96 domain, Worker, email and script tests
PGHOST=localhost PGUSER=postgres npm run test:db   # 85 database assertions (creates/drops grantbase_test)
npm run typecheck
python3 scripts/check-openapi.py
npm run emails:preview                     # writes emails/preview/*.html
```

Local site: copy `.env.example` to `.env.local`, start a local Supabase (`supabase start`), apply migrations, then `npm run dev -w @grantbase/site` and `npm run dev -w @grantbase/worker`.

## Rules for contributors

1. Business rules go in SQL functions or `packages/*` with a test, never only in a page.
2. Migrations are append-only. Every new `GBnnn` error code needs copy in `packages/platform/src/errors.ts` (a test enforces it).
3. Visual values only through tokens (`apps/site/src/styles/tokens.css`, `EMAIL_TOKENS`). See docs/11.
4. No personal data in logs. No secrets in the repo.
5. Sponsored content is a separate model and always labelled "Sponsored".
