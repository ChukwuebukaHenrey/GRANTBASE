# GrantBase staging operations

[Daily approvals](https://grantbase-staging.pages.dev/admin?queue=daily) · [Public status](https://grantbase-staging-watchdog.chukwuebukahlove.workers.dev/health) · [Cron history](https://supabase.com/dashboard/project/gucafmihsysrqftdeico/integrations/cron/jobs)

GrantBase runs on Pages, a dedicated Cloudflare Worker, Supabase and Brevo. These jobs use no ChatGPT subscription, interactive session, Codex environment variables or paid AI API. Keep the hosting accounts active and monitor provider quotas.

## One morning review

Sign in as a GrantBase administrator. Resolve urgent service and link alerts, check submissions and review matching opportunities. Use the organiser's current rules to verify eligibility for Nigerian applicants, cost, dates and the official application destination. Only an authorised reviewer can approve a publication. A fresh page response cannot renew a registration or confirm eligibility.

| Lagos time | Operation | How to verify |
| --- | --- | --- |
| 04:05 and 04:25 | Encrypted recovery point, with retry | Check the most recent verified copy below |
| 06:05 and 06:25 | Check approved official links, retry interrupted claims | Inspect link flags and manual application links |
| 06:15 | Fetch the approved Hack Club feed | Compare the last successful import and lead count |
| 06:18 | Check [CNCF, Microsoft and GitHub Skills](13-sources.md#staging-opportunity-apis) | Review Source feeds for failures and Collected leads for new items |
| 06:35 | Capture today's review counts | Open Daily approvals for current items |
| 07:00 | Daily digest for confirmed daily subscribers, skipped if empty | Inspect planner history and outbox counts |
| Every 15 minutes | Expire passed deadlines and stale seven-day registrations | Review expiry history and the external status page |
| Every 5 minutes | Dispatch on the five-minute mark, sample the live catalogue two minutes later and check operations four minutes after dispatch | Confirm both the queue run and its HTTP response |

The feed is deduplicated against existing listings. Other feeds remain subject to their existing permissions. Restricted sites are excluded. Add new approved pages to the exact URL list in `link-checks.ts` only after permission review. No redirects are followed. Missing pages and possible quote changes need review. A separate application URL needs a manual check. Inconclusive responses surface after two consecutive failures.

## Deployment order

Use only the designated staging project. Apply the regular schema and the existing staging dispatch, cron, Hack Club and health scripts first. Apply `db/staging-link-checks.sql`, `db/staging-snapshots.sql`, `db/staging-offsite.sql`, then `db/staging-operations.sql` and `db/staging-daily-review.sql` in that order. Apply the last pair together. Deploy the bundled dispatcher with its existing internal ticket authentication, then the staging site and [standalone watchdog](../ops/watchdog/README.md). Apply [staging-api-sources.sql](../db/staging-api-sources.sql) after the current daily review script and dispatcher. The production site hides the staging queue.

The watchdog checks the public routes from Cloudflare. A stale or missing snapshot fails closed. Its public health endpoint reads the cached result and cannot start any work. Supabase records incidents in the private admin queue. The watchdog can send degradation and recovery messages to the approved owner inbox through the signed staging relay and Brevo. If the relay was unavailable during the incident, the recovery email includes the earlier failing check. The [watchdog setup](../ops/watchdog/README.md) covers the bindings and one-time delivery test.

## Operator checks

Run in the staging SQL editor as the project owner. These checks return only counts, job times and health signals.

```sql
select app.staging_health(), app.link_check_health(), public.ops_heartbeat();
select generated_at, counts from app.daily_review_summary;
select code, opened_at, resolved_at from app.operation_incident order by opened_at desc limit 10;
select created_at, verified_at, offsite_verified_at, relations, records, bytes from app.recovery_point order by created_at desc limit 3;
```

For a failed job, inspect Edge logs and the latest cron execution. Correct the underlying error first. Retry one operation at a time and check the result after the transaction commits.

```sql
select app.enqueue_staging_operation('links');
select app.enqueue_staging_operation('backup');
select app.capture_daily_review();
select app.refresh_staging_operations();
```

## Recovery boundary

Staging uses one private Storage bucket, `grantbase-staging-recovery`. The daily job encrypts the 29 allowlisted tables with a dedicated Vault key, uploads once, reads the object back, checks its SHA-256 digest, decrypts and reconstructs each typed row in isolation. Only exact round trips are marked verified. No live tables are overwritten. The 30-day cleanup requires a recent verified snapshot and preserves the latest two verified copies.

The snapshot covers application and editorial records, including saved opportunities and consent. It excludes managed identities, live sessions, calendar tokens, payment payloads, delivery jobs, analytics, secrets and infrastructure configuration. The plaintext size ceiling is 16 MB and the ciphertext ceiling is 3 MB. Move to a dedicated backup service before the dataset outgrows these limits.

To recover from an accidental edit, first stop affected writers. Have the project owner download the selected private object and verify its SHA-256 against the manifest. In a protected, isolated recovery environment, decrypt it with GnuPG using the matching `grantbase_snapshot_v1` Vault passphrase through the interactive prompt. Never paste the key into chat, logs or a command. The JSON data object maps qualified relation names to rows. Load into a clean schema matching the snapshot, reconcile managed identity IDs, deletions, opt-outs and newer changes, then review the diff before applying any repair. Never replay email deliveries.

Storage and Vault share the project's failure boundary. Configure and verify the [offsite Cloudflare copy and independent key escrow](staging-offsite.md) before relying on project-loss recovery. Use the [independent PostgreSQL archive](backup-recovery.md) for a separate recovery location. This requires a dedicated host, encryption recipient, database access and an isolated restore test against a hosted archive. Protect a separate copy of all recovery material. No production changes are part of this procedure.

## Email rollout

Install `db/staging-daily-digest.sql` after the existing digest delivery scripts and `db/staging-watchdog-alerts.sql` before the watchdog. The signing credential is distinct from the backup key and from the Brevo callback token. Keep matching values in Vault as `grantbase_staging_watchdog_token` and in the watchdog as `ALERT_WEBHOOK_TOKEN`. The signed relay is the staging dispatcher with the query `?alert=watchdog`. It sends only to the verified sender with an active admin account. Delivery depends on Supabase and Brevo availability.

Use the current dispatcher bundle, then deploy the staging edge Worker and Pages build. Run `app.enqueue_staging_digest_check()` for four Brevo sandbox checks. Confirm the staging queue, then set `app.staging_mail_controls.digest_enabled` and `PUBLIC_STAGING_DIGEST_ENABLED` to true on staging. To pause, disable the database switch first, then turn off the staging Pages flag and rebuild. Reminders have an independent switch. Existing weekly consent never grants daily access.

Run `npm run emails:preview` for eight local HTML and text samples. Every production template needs its public images on the same approved origin before launch.
