# GrantBase staging watchdog

Deploy `worker.mjs` as the main ES module of a separate Cloudflare Worker named `grantbase-staging-watchdog`. Include `recovery.mjs` in the upload. The dispatcher bundle includes `alert-email.mjs`. Set each module's content type to `application/javascript+module` and the compatibility date to `2025-10-01`. Enable the Worker's `workers.dev` address and add the Cron Trigger `*/15 * * * *` in UTC. Bind a dedicated Workers KV namespace as `STATE`. Enable Workers Logs and Traces. The authenticated recovery upload has its own [bindings and setup](../../docs/staging-offsite.md).

The scheduled handler checks the staging Pages catalogue metadata, the Discover HTML route and the dispatcher uptime endpoint. Each probe has a six-second deadline. Redirects are rejected and JSON bodies are capped at 4 KiB. The catalogue check requires a positive count and a valid build timestamp no more than five minutes ahead. Staging rebuilds on demand, so catalogue age alone does not degrade availability. The dispatcher must return HTTP 200 with `{"ok":true}`.

`GET /health` and `HEAD /health` read the last KV snapshot. A recent healthy run returns HTTP 200. Degraded, stale and unknown snapshots return HTTP 503. A snapshot becomes stale after 35 minutes and keeps the last observed results. The evidence contains fixed status codes and labels, check and build timestamps, and the public catalogue count. Without a `STATE` binding, the schedule still probes and logs, and `/health` reports `unknown`.

## Owner email alerts

Set the Worker's encrypted `ALERT_WEBHOOK_URL` to the staging dispatcher's `/functions/v1/dispatcher?alert=watchdog` endpoint and `ALERT_WEBHOOK_TOKEN` to the same 64-character secret as `grantbase_staging_watchdog_token` in Vault. Apply `db/staging-watchdog-alerts.sql`. The dispatcher uses `MAIL_FROM` as both sender and recipient. This address must be a verified Brevo sender and a confirmed staging admin.

The Worker signs UTF-8 bytes of `<Unix seconds>.<raw JSON body>` with HMAC-SHA-256. It sends the lower-case hexadecimal digest in `X-Watchdog-Signature` and the decimal timestamp in `X-Watchdog-Timestamp`. The relay derives the Brevo idempotency key from the signed event ID and reserves a slot in the shared mail budget. Direct email from the Worker is disabled. If the relay is unavailable, a recovery email includes the previous failing check.

The first degraded run and each change between degraded and healthy can send an email. The Worker retries a timeout, network error, HTTP 408, HTTP 429 or server error once, within 25 minutes and while the same condition holds. It limits regular delivery attempts to four per rolling two hours and uses KV receipts plus the provider idempotency key to deduplicate. KV is eventually consistent, so cross-location deduplication is best effort. Logs include bounded status labels and codes. Provider response details and email addresses stay out of logs and public health responses. A log entry without a delivery provider is visible only in Workers Logs.

For a one-time delivery check, temporarily set `ALERT_TEST_ID` to a new 8–64 character alphanumeric or hyphenated value starting with a letter or digit. The next cron queues one marked test using the configured provider and records its attempt in KV. Check Workers Logs for `watchdog_alert_accepted` with `alertEvent` set to `test`, then verify the message in the owner inbox and remove the binding. Use a fresh ID for a repeat. Acceptance in Workers Logs means the receiver accepted the request. Public HTTP routes cannot trigger test or transition emails.

Run `node --test ops/watchdog/*.test.mjs` from the repository root for the offline tests.
