# Grantbase staging watchdog

Deploy `worker.mjs` as the main ES module of a separate Cloudflare Worker named `grantbase-staging-watchdog`. The file is dependency-free. Upload the module as `application/javascript+module` and set the compatibility date to `2025-10-01`. Enable the Worker's `workers.dev` address and add the Cron Trigger `*/15 * * * *` in UTC. Bind a dedicated Workers KV namespace as `STATE`. Enable Workers Logs and Traces for the initial log-only deployment.

The scheduled handler checks the staging Pages catalogue metadata, the Discover HTML route and the dispatcher uptime endpoint. Each probe has a six-second deadline. Redirects are rejected and JSON bodies are capped at 4 KiB. The catalogue check requires a positive count and a valid build timestamp no more than five minutes ahead. Staging rebuilds on demand, so catalogue age alone does not degrade availability. The dispatcher must return HTTP 200 with `{"ok":true}`.

`GET /health` and `HEAD /health` read the last KV snapshot. A recent healthy run returns HTTP 200. Degraded, stale and unknown snapshots return HTTP 503. A snapshot becomes stale after 35 minutes and keeps the last observed results. The evidence contains fixed status codes and labels, check and build timestamps, and the public catalogue count. Without a `STATE` binding, the schedule still probes and logs, and `/health` reports `unknown`.

The optional `ALERT_WEBHOOK_URL` secret accepts an HTTPS endpoint that handles JSON POSTs. With `STATE` in place, the Worker sends an initial degradation alert and subsequent changes between healthy and degraded. A failed delivery is retried on the next run while the same condition holds. Consumers can deduplicate retry copies with the `Idempotency-Key` header. KV is eventually consistent, so newly written evidence may take a minute or more to appear in another location, and transition deduplication is best effort. When the secret is absent, the Worker records transitions in its logs.

Run `node --test ops/watchdog/worker.test.mjs` from the repository root for the offline tests.
