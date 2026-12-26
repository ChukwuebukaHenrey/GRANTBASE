# 09 · Operations: monitoring, environments, secrets, runbooks

Sized for a team of one to three people. Everything here is free-tier or already part of the stack.

## What to watch

| Signal | Source | Alert when | Who acts |
|---|---|---|---|
| Deploy verification | `deploy.yml` → `verify-deploy.ts` fetches each pending version's LIVE page, compares its served facts (name, deadline, official URL, fee) with the approved snapshot and polls up to `VERIFY_TIMEOUT_MS` (10 min). Exit 2 = mismatch, exit 3 = a version never went live or could not be verified | any non-zero exit | admin, same day: the live page differs from, or never reached, what was approved |
| Builds | GitHub Actions failure email | any failed `deploy` run | admin: catalogue check or build broke; old site keeps serving. `fetch-catalogue.ts` fails on an empty catalogue, a drop below 40 % of the live count, duplicate cycles, fixture or `example.*`/`.test` data, `<` in script-embedded fields, or a paged fetch whose rows do not equal the server's exact count. Deliberate cases: rerun with `ALLOW_SHRINK=1` or `ALLOW_EMPTY_CATALOGUE=1` |
| `/go` health | Worker observability (Cloudflare dashboard) | 5xx > 1 % over 15 min, or interstitial rate > 5 % (means DB unreachable) | admin |
| `/go` latency | Worker analytics | p95 > 400 ms from NG for a day | review topology (docs/01-runtime.md) |
| Dispatcher | `select status, count(*) from outbox group by 1` and Edge Function logs | dead rows, pending P0/P1 older than 30 minutes, repeated HTTP 503 or disabled budget | admin |
| Cron | `select jobname, status, return_message, end_time from cron.job_run_details order by end_time desc limit 20` | any `failed` | admin |
| Reports queue | admin console | open scam report > 24 h, any report > 2 working days | editor on duty |
| Re-check queue | admin console "Needs re-check" | > 20 items | editors |
| Email health | Brevo dashboard | bounce > 2 %, complaints > 0.1 % | admin: pause digest (`cron.unschedule('weekly-digest')`) |
| Database | Supabase dashboard + advisors | storage > 70 % of plan, any new security advisor warning other than the two intended views | admin |
| Uptime | free external monitor (e.g. UptimeRobot) on `/`, `/browse`, and `/go/{known id}` HEAD | down 2 checks in a row | admin |

Errors in the browser: optional Sentry (free tier) for the islands and the Worker via `SENTRY_DSN`; scrub emails and tokens in `beforeSend`. Not wired in code yet (next step 7 in docs/12-build-plan.md).

Logging rule everywhere: no raw IPs, no email addresses, no tokens in logs. Bearer tokens live in URLs (`/u/{token}`, `/cal/{token}.ics`, `/confirm?token=`, legacy `?key=`), so the Worker logs a redacted route label only and Cloudflare invocation logs (which record full URLs) are disabled in `wrangler.toml`; keep Logpush off for this Worker or redact the path and query. Prefer `X-Webhook-Key` over `?key=` for the email provider. The Worker logs nothing personal by construction; the dispatcher logs outbox ids only.

## Environments

See docs/01-runtime.md §Environments. Promotion path: PR → CI green → merge to `main` → deploy workflow (site + Worker). Database migrations are applied **before** the code that needs them: `supabase db push` to staging, smoke-test, then production, then merge.

## Secrets

| Secret | Lives in | Used by | Rotate | Rotation side-effects |
|---|---|---|---|---|
| Supabase service key | Worker secret, GitHub secret | Worker, verify job | yearly or on suspicion | redeploy Worker; update GitHub |
| Supabase service role key | auto-injected in Edge Functions | dispatcher | with the above | – |
| Supabase anon key | Pages build env, GitHub | browser, build | rarely | rebuild site |
| `TURNSTILE_SECRET` | Worker (optional vars: `TURNSTILE_HOSTNAMES`, `TURNSTILE_REQUIRE_ACTION`) | forms | yearly | none |
| `IP_HASH_SECRET` | Worker | click/report dedupe | yearly | same-day dedupe resets |
| `UNSUBSCRIBE_SECRET` | Worker **and** dispatcher (must match) | unsubscribe links | only if leaked | every existing unsubscribe link stops working; `/u` page then offers manual unsubscribe by email (add before rotating) |
| `PAYSTACK_SECRET` | Worker | webhook signature | per Paystack guidance | none if updated together |
| `EMAIL_WEBHOOK_SECRET` | Worker + Brevo Token authentication | bounces, complaints and opt-outs | yearly | update the provider token at the same time and keep it out of URLs |
| `BREVO_API_KEY` | Edge Function secret | dispatcher | yearly | none |
| `DISPATCH_SECRET` | Edge Function secret + Vault (**at least 32 characters**; the dispatcher answers 500 and does nothing if unset or shorter, and compares in constant time; deploy with `--no-verify-jwt`, this secret is the only gate) | cron → dispatcher | yearly | update both, then `select cron.schedule(...)` is unchanged (it reads Vault) |
| `GITHUB_DISPATCH_TOKEN` | Edge Function secret | trigger builds | 90 days (fine-grained PAT expiry) | builds stop silently if it expires: calendar reminder |
| `CLOUDFLARE_API_TOKEN` | GitHub | deploys | yearly | none |

Rules: secrets never in the repo (`.gitignore` covers `.env*`); a secret pasted in a chat, ticket or screenshot is rotated the same day; only admins can read production secrets.

## Supply chain

- Pin GitHub Actions to commit SHAs before launch (the workflows use tags today, marked in comments).
- `npm ci` with the lockfile only; Dependabot weekly; no `postinstall` scripts from new dependencies without review.
- The only browser dependencies are `@supabase/supabase-js`, Pagefind's UI and Turnstile.

## Backups and recovery

| What | How | Restore drill |
|---|---|---|
| Database | Supabase daily backups (plan-dependent retention). Weekly `pg_dump` of the catalogue tables to a private bucket via a GitHub Action (to add, step 8). | Quarterly: restore the latest dump into staging and run `scripts/db-test.sh`-style smoke queries. |
| Static site | Every deploy is immutable in Pages; roll back from the dashboard. | – |
| Worker | `wrangler rollback`. | – |

## Runbooks

**A scam listing is live.** Editor: Withdraw with reason "suspected scam" (blocks `/go` instantly, emails savers). Admin: check `click` for how many people went through since publication; if any, post a warning in the digest and the WhatsApp channels. Record in the incident log.

**The live site shows the wrong version (verify mismatch).** Check the deploy log for which page; re-run the deploy workflow. If it persists, compare the page's `gb-hash` with `publication_version.snapshot_hash`. A cache layer serving stale HTML is the usual cause: purge the URL.

**Database unreachable.** `/go` shows interstitials (fail closed) and forms return 503; the static site keeps working. Nothing to do at the edge. Check Supabase status; when back, the dispatcher catches up from the outbox.

**Email capacity.** As database owner, run `select * from app.mail_capacity()` and compare with the remaining Brevo Free credits. The dispatcher reserves up to 275 sends per rolling day, including at most 200 digests. It leaves 25 provider credits available for mail such as Supabase Auth. For repeated shortfalls, lower `DIGEST_DAILY_CAP` first. Setting it to 0 stops new digest claims. A 503 with `mail budget unavailable` means the free balance could not be verified. Check Brevo account read access and the free plan before retrying.

**Mail rollout on staging.** Apply migration 0026, then reapply `db/staging-reminder-delivery.sql`, `db/staging-digest-delivery.sql` and `db/staging-daily-digest.sql` in order before deploying the dispatcher. Delivery switches and consent are preserved. Confirm the `staging-daily-digest` cron job is active at 06:00 UTC. Route watchdog mail through the [signed relay](../ops/watchdog/README.md#owner-email-alerts).

**Paystack paid but campaign not active.** Find the reference in Paystack, then `select * from payment where reference = '…'`. If missing, replay the webhook from the Paystack dashboard (recording is idempotent).

**A member asks for their data or deletion.** Members can delete their account in Account. Log the request date and case number. Verify the requester through the signed-in account, confirm the member UUID and respond within 30 days.

For an access request, use a private `psql` session as the owner of `public.member` from the repository root. Disable terminal recording and use a protected workspace. Run the following in a single session, replacing the UUID with the verified member ID.

```sql
begin;
\i db/member-export.sql
select jsonb_pretty(pg_temp.member_export('00000000-0000-0000-0000-000000000000'::uuid));
rollback;
```

The temporary helper disappears on rollback. A null result requires manual review of identity and account status. The result covers the confirmed account, directly linked profile fields, saves, stages, reminders, consent, calendar dates and activity history. Review separately any relevant private fields such as grade data, provider records, subscriptions, forms and enquiries. An email match alone cannot prove ownership. Browser-only preferences stay on the member's device. Remove third-party information before delivery.

Return the reviewed copy through a secure channel to the verified requester. Record completion against the case number and remove working copies. Keep the export out of logs, tickets and source control.

## Static site headers

`apps/site/public/_headers` (served by Pages): `nosniff`, strict referrer, no camera/mic/location, and a CSP of `script-src 'self' 'wasm-unsafe-eval' https://challenges.cloudflare.com` (Pagefind needs WebAssembly; Turnstile needs its origin), `connect-src 'self' https://*.supabase.co`, `frame-ancestors 'none'`. Astro is configured never to inline scripts (`assetsInlineLimit: 0`), so no `'unsafe-inline'` is needed for scripts. JSON-LD and the eligibility data block are non-executable `<script type="application/…json">` and are not affected. `/admin`, `/saved` and `/account` are `no-store`.
