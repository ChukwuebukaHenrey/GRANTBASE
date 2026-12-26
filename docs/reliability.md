# Release and mail safety

This phase ships code and isolated tests. It does not change either hosted project.

## Rollout after review

1. Check that every existing publication snapshot has its own cycle UUID and a valid programme slug. Migration 0027 validates historical records and stops on bad data. Repair any discrepancy against approved evidence before continuing.
2. Apply 0026 through 0028 in order. On staging, reapply staging-reminder-delivery.sql, staging-digest-delivery.sql and staging-daily-digest.sql in that order. Existing opt-ins and switches survive. The new dispatcher needs the database RPCs before sending. During the upgrade pause the existing dispatcher cron, then restore its previous schedule after step 3.
3. Bundle with `bash scripts/bundle-dispatcher.sh`, deploy the dispatcher to the intended Supabase project with its internal bearer checks, then apply staging-release.sql and staging-operations.sql **on staging only**. Check cron and the operational incident list. Rebuild the site and Worker together. Historical /p/slug links still work, while all new links use /p/slug/cycle-uuid.
4. Keep PAID_PLACEMENTS_ENABLED=false in Pages, the Worker and Edge Functions. Enquiries stay open. No production placement export, sales or billing is enabled by this change.
5. Verify the approved page, sitemap, saved item and calendar all open the same intake. An accepted hook is only a handoff. Every five minutes a scoped one-use ticket checks up to five unresolved public versions against the served page. Mismatches and releases pending for 30 minutes open an incident. A successful recheck clears the failure. The production workflow also compares the live build metadata to the deployed artifact when no publications are pending.

## Sending controls

Use Brevo Free with account read and transactional-send access. Unknown or paid plan data stops automated mail. The SQL lock covers 275 GrantBase mail slots per rolling day, including up to 200 digests. Both limits can be lowered. Sign-in SMTP is independent. Leave 25 provider credits available for sign-ins and reduce the automated cap before a signup drive. Use the signed watchdog relay and remove old direct-send credentials. See the watchdog setup instructions.

## Regression evidence

The 15 audit groups cover SQLSTATE and evidence isolation, production fixture scans, font origins, positive timing samples, parallel reports, real staging flags, placement restoration, generated JSON and workspace coverage, fixture clocks, actual queue and domain effects, concurrent claims and retries, independent signature and age failures, Worker error behavior, executed route parity and eligibility traces.

Run `npm ci`, `npm audit --omit=dev --audit-level=high`, `npm run typecheck`, `npm test` and `python3 scripts/check-openapi.py`. Use a disposable local PostgreSQL database for `npm run test:db`, `bash scripts/test-restore.sh` and `npm run test:backup`. Follow CI for Astro checks, output scan, fixture builds and the strict browser shards. The Deno smoke test uses synthetic mail and build sinks with no network permission.
