# Grantbase staging release protocol

## Operating brief

Act as release lead for Grantbase. Deliver every reversible change within existing approval on the staging branch. Assign a lead for each independent area. Pair implementation with a separate reviewer who can reproduce failures. Reuse earlier approvals only for the same action, scope and recipient. When an action needs an owner decision, prepare the shortest option with the exact link, consequence and verification step. Continue independent work while waiting.

Assign a small model to bounded lookups and routine checks, a mid-sized model to scoped implementation and regressions, and a larger model to complex integrations, safety decisions and release review. Escalate ambiguous findings to the lead. Keep mailbox lookups read-only unless a specific send is authorised.

For each failure, record the observed behaviour, add a regression, fix the cause and test again. Use isolated accounts, a disposable database, mock providers and synthetic traffic for failures and load. Keep real staging checks small and read-only except for approved deployments and editorial drafts. Keep permissions, consent checks, two-person review and publication history intact. Require a real staff session for editorial decisions. Keep production, spending, new external messages and missing credentials separate. Report passed, failed, skipped and unverified checks separately.

## Roles and checks

| Lead | Engineering work | Independent verification |
|---|---|---|
| Product | Student flows, deadlines, saved items, account changes | Test a slow response after logout, a second tab, a replaced bookmark, midnight WAT and a listing expiring while open |
| Platform | Database, reminders, consent and delivery | Simulate two concurrent reports, repeated callbacks, two overdue offsets, provider timeout and a lost acknowledgement |
| Forms | Submission, reports, enquiries and verification | Test duplicate taps, edited data during a request, invalid responses, offline retries and challenge errors |
| Editorial | Source permissions, official evidence and organiser checks | Compare published facts, fees, date precision and links with approved versions, then check the primary source |
| Operations | Builds, backups, monitoring and access requests | Verify isolated restore, count agreement, missed jobs, data minimisation and failure recovery |

## Repeatable release checks

1. In a clean checkout run `npm ci`, `npm audit --omit=dev --audit-level=high`, `npm run typecheck`, `npm test` and `python3 scripts/check-openapi.py`.
2. Use an isolated PostgreSQL instance with a throwaway `TEST_DB`. Run `npm run test:db` and `bash scripts/test-restore.sh`. The database suite recreates its test database. With a local Unix socket, run `bash scripts/test-student-load.sh` and `bash scripts/test-link-load.sh`. The latter runs 50 transactions per second for five minutes, checking one public link and one draft each time. Both tests run entirely locally.
3. Run `npm run check -w apps/site` with an empty or fixture catalogue. Use `npm run test:e2e:build` followed by `npm run test:e2e:strict`. The suite uses synthetic sessions, provider mocks, three widths and three catalogue states. Run `bash scripts/bundle-dispatcher.sh`, then `deno run --allow-env --node-modules-dir=manual tests/dispatcher-smoke.ts` with an isolated environment.
4. Deploy the reviewed changes only to staging. Confirm the Cloudflare deployment commit matches the branch. Check the served catalogue, listing facts, sign-in, Saved, admin, application links and feature flags. For live challenges and mailbox interactions use the [staging handoff](../14-staging-handoff.md). Record any untested real services.
5. Recheck [MVP launch criteria](../CANONICAL_SPEC.md#83-release-1--mvp-launch-futoowerri). For the target of 60–100 relevant, evidenced opportunities count only active listings. Hold unanswered or declined publishers out of the scheduled collector.

## Troubleshooting

- Pause a failing release by rolling Pages back to the prior successful staging build. Restore the previous staging Worker version separately if a handler regressed. Keep mail paused during investigation.
- For a delayed delivery, check consent, saved offsets, date, account state, suppression and any earlier provider handoff. A delivery with unknown outcome requires checking provider history before requeueing.
- The owner can run `select app.staging_health();` in staging. Investigate a catalogue mismatch, a missed dispatcher or daily source check and overdue or dead rows. A successful scheduler tick does not establish receipt. Verify provider delivery, unsubscribe and bounce suppression independently.
- The temporary member export helper is documented in [operations](../09-operations.md). Restrict its use to verified requests.
