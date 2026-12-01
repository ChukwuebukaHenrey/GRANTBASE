# 01 · Runtime topology

How each part runs, which credential it holds and how it reaches the database. If a box is not on this page, it does not exist in production.

## Components

Supabase Auth (magic links) sits beside PostgREST and is called directly by the browser; it is omitted from the diagram for clarity.

```mermaid
flowchart TB
  V["Visitor's browser<br/>static pages + islands"]
  P["Cloudflare Pages<br/>static site"]
  W["Edge Worker<br/>holds service key"]
  R["Supabase PostgREST<br/>RLS enforced"]
  DB[("Postgres<br/>RLS + functions + pg_cron")]
  F["Dispatcher<br/>Edge Function"]
  G["GitHub Actions<br/>build + verify"]
  X["Brevo · Paystack"]
  V -- "pages" --> P
  V -- "/go /api /u /cal" --> W
  V -- "anon key + user JWT" --> R
  W -- "RPC, service key" --> R
  R --> DB
  DB -- "cron every 5 min" --> F
  F -- "claim / complete" --> R
  F -- "send email" --> X
  F -- "site_build" --> G
  G -- "read catalogue,<br/>verify live" --> R
  G -- "deploy" --> P
  X -- "webhooks" --> W
```

| Component | Runs on | Holds | Reaches the DB as | Never does |
|---|---|---|---|---|
| Static site (`apps/site`) | Cloudflare Pages | nothing secret | not at all at runtime; built from `v_public_cycle` | render unapproved data |
| Islands (saved, account, admin) | the visitor's browser | anon key, the user's session | PostgREST with RLS (`authenticated` role) | call service functions (they are not granted; T16) |
| Edge Worker (`apps/worker`) | Cloudflare Workers | service key, Turnstile, Paystack, IP-hash, unsubscribe and email-webhook secrets | PostgREST RPC with the service key | expose the key; redirect without a database answer |
| Dispatcher (`supabase/functions/dispatcher`) | Supabase Edge Functions (Deno) | service role key, Brevo key, unsubscribe secret, GitHub token | supabase-js RPC with the service key | send a marketing email that fails the compliance check |
| Scheduler (`db/cron.sql`) | pg_cron inside Postgres | dispatch secret (Vault) | directly (it is inside the DB) | hold state outside Postgres |
| Build + verify (`.github/workflows/deploy.yml`) | GitHub Actions | anon key (build), service key (verify), Cloudflare token | PostgREST | deploy a catalogue that fails `checkCatalogue` |

## Why the Worker uses PostgREST and not a direct Postgres connection

The Worker makes at most one or two short calls per request. PostgREST over HTTPS needs no connection pool, no Hyperdrive and no driver in the Worker bundle, and keeps every privileged action inside a tested SQL function. A direct connection would let Worker code run arbitrary SQL with the service role, which is the thing the function layer exists to prevent. Revisit only if `/go` p95 latency from Lagos exceeds 400 ms (measured, docs/09-operations.md).

Each RPC call has a 2.5 s timeout. A timeout on `/go` produces the interstitial (fail closed): the visitor sees the official link with a warning instead of being redirected blind.

## Request flows

**Publishing (editor → live page).** Editor saves draft (RLS `staff_rw`) → `publish_cycle` checks and writes `publication_version` + outbox `site_build` row → dispatcher (≤ 5 min) sends `repository_dispatch` → Actions: `fetch-catalogue` (anon key) → `checkCatalogue` → `astro build` + Pagefind → `wrangler pages deploy` → `verify-deploy` fetches each changed `/p/{slug}`, compares `gb-version`/`gb-hash` meta, calls `mark_version_live`. A mismatch fails the job and alerts.
Expected time from Publish to live: 5–12 minutes. Builds are debounced (one per 2-minute bucket) and serialised (`concurrency: deploy-production`).

**Withdrawal (the urgent path).** `withdraw_cycle` writes `edge_blocklist` first, in the same transaction as the status change. `/go` checks the blocklist on every request, so outbound links stop **immediately**, before any rebuild. Savers are emailed at P1. The page itself disappears on the next build.

**Outbound click.** `GET /go/{id}` → Worker classifies the user agent, hashes the IP with a daily key → `go_resolve` logs the click and returns the approved target from the latest snapshot → `decideRedirect` → 302 / interstitial / 410.

**Email.** SQL functions insert outbox rows (dedupe keys make every producer idempotent) → dispatcher claims with `FOR UPDATE SKIP LOCKED`, keeping a P0/P1 reserve inside the provider's daily cap → renders (`packages/distribution/src/emails.ts`) → sends → `outbox_complete` (retry with backoff, dead after 5).

**Payment.** Paystack → `POST /webhooks/paystack` → signature verified on the raw body → `record_payment` (idempotent by reference) activates the campaign.

## Environments

| | Local | Staging | Production |
|---|---|---|---|
| Site | `astro dev` | `staging.grantbase.ng` (Pages preview branch `staging`) | `grantbase.ng` |
| Worker | `wrangler dev` | `wrangler deploy --env staging` | `wrangler deploy` |
| Database | `supabase start` (local stack) or `scripts/db-test.sh` (plain Postgres + shim) | separate Supabase project | Supabase project, region closest to Lagos offered (currently eu-west; check) |
| Email | preview files only (`npm run emails:preview`) | Brevo sandbox / internal recipients only | Brevo |
| Payments | none | Paystack test keys | Paystack live keys |

Staging and production never share a database, keys or email list. Data never flows from production to staging; staging uses seed data.
