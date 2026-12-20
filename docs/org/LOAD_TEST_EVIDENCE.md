# Grantbase load rehearsal

The 20 December 2026 rehearsal used a new PostgreSQL 17.12 instance on a private Unix socket. Each script applied the release migrations to its own disposable database and used synthetic accounts and listings. The HTTP rehearsal ran on the same host with Node.js 24.22.3. It intercepted the Pages handler’s upstream request and executed the real resolver as the anonymous database role. The client inspected redirects without following them.

## Repeat the rehearsal

Use an isolated PostgreSQL instance with `PGHOST` set to its Unix socket directory. Set `PGPORT` and `PGUSER` if the instance needs them. Run the commands sequentially on an idle host to give each benchmark a comparable baseline and let the first script initialize the shared fixture roles before the second uses them.

```sh
bash scripts/test-student-load.sh
bash scripts/test-link-load.sh
bash scripts/test-link-load.sh --http
```

Both link runs target 50 operations per second for five minutes. The SQL run checks a published cycle and a draft in each transaction. The HTTP run schedules 15,000 requests against the staging Pages handler on loopback. It checks a published cycle’s exact redirect and a draft’s `410` response, including `GET` and `HEAD`. `--http-smoke` runs the same HTTP checks for five seconds to verify setup.

The student rehearsal inserts synthetic identities through the auth-user trigger and uses fixture identity claims for the authenticated catalogue, save retry, tracker and reminder consent paths. The script verifies a single private save per member after retry and queues reminders twice to check deduplication. It leaves email in the local outbox.

## Results

| Rehearsal | Verified outcome |
|---|---|
| Student database, 25 concurrent clients | 1,000 of 1,000 journeys with zero failures, 1,000 unique private saves and 1,000 queued reminders. The second planning pass added zero reminders. |
| Staging link resolver, PostgreSQL | 14,989 transactions in 300 seconds at 49.97 transactions per second with zero failures. Each transaction checked both fixture cycles. p95 155.24 ms and p99 293.14 ms, including scheduling delay. |
| Staging Pages `/go`, loopback HTTP | 15,000 requests over 300 seconds, with 13,500 correct redirects, 1,500 expected draft `410` responses and zero errors. p95 178.88 ms and p99 374.40 ms, including client scheduling delay. |

The SQL and HTTP measurements overlapped on the local host. Each used its own database. The scripts dropped the rehearsal databases after the runs.

## Staging resolver performance follow-up

The catalogue view and the resolver each joined the cycle and publication data. On a local fixture with 92 cycles and 541 approved versions, PostgreSQL’s original plan fetched the same latest snapshot 91 times for one lookup. Reading the latest approved snapshot directly reduced that to one indexed lookup and cut shared buffer hits from 2,551 to 76 in the sampled plan. The before and after functions returned identical results for all 92 fixture cycles.

| Matched local run | Before | After |
|---|---|---|
| PostgreSQL, target 50 transactions/s for 12 s per version | Mean 13.50 ms, p95 21.32 ms, p99 41.18 ms | Mean 4.63 ms, p95 8.41 ms, p99 22.42 ms |
| Pages loopback, 50 requests/s for 5 s per version | p95 424.30 ms, p99 541.54 ms | p95 351.81 ms, p99 426.81 ms |

Both runs had zero errors in each configuration. The loopback comparison ran during other local database tests and includes client scheduling delay. A separate smoke run of the updated resolver verified all 250 responses with p95 36.35 ms and p99 58.37 ms. The short comparisons measure local behavior.

The next change moved checks that only depend on an approved publication to a private table keyed by version and hash. Live checks still include verification, organisation domain, host policy, blocks, publication state, risk and deadlines. Reapplying the installer recalculates historical checks. All 92 local cycles and all 76 staging cycles, including drafts, returned the same decisions as before.

On a fresh matched anonymous RPC benchmark the warm database mean fell from 2.62 to 0.76 ms. At a target of 50 requests per second, client p95 fell from 6.99 to 4.36 ms with zero errors. The local Pages smoke run passed all 250 checks.

## Hosted application links on 20 December 2026

The staging exercise used five verified public cycles. Each request went from a hosted Supabase function to Cloudflare Pages, through the anonymous PostgREST resolver and back. The test required an exact 302 destination and never followed it to the organiser. No email, synthetic signup, student data or production traffic was involved. Each scheduled window stopped at 44 outstanding requests, on a wrong destination, on HTTP 429 or after three errors. A client timeout was 3.5 seconds. Already scheduled windows could still finish. Only aggregate measurements were retained.

| Staging run | Requests recorded | Errors | p95 | Result |
|---|---:|---:|---:|---|
| Initial timer | 14,400 | 0 | 98 ms | 48/s over five minutes. The timer skipped 600 slots. |
| Corrected timer | 3,931 | 59 | 169 ms | Stopped under load. |
| Reused the latest snapshot | 4,980 | 26 | 140 ms | Stopped under load. One scheduled window has no result. |
| Prechecked immutable fields | 14,985 | 0 | 92 ms | Completed 300 seconds at 49.95/s. 15 slots skipped. |

The final observed p50 was 62 ms and p99 was 167 ms. The run covered all 20 consecutive windows. The scheduler missed part of the exact 15,000-request target. A failed network request does not identify which upstream component caused the delay. The temporary test route was removed after the exercise.

This measures the staging redirect route from a hosted runner. It cannot establish throughput for concurrent signups, provider mail, the production click ledger or clients in Nigeria. Measure these separately before launch. The [operations guide](../09-operations.md) uses an alert threshold of p95 above 400 ms from Nigeria over one day.
