# Test evidence (executed results only)

## §0 Baseline — commit 7a8109d, 1 Dec 2026, Node 22.23.5, Postgres 16
| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 (after GB-F-001 fix) |
| `npm test` | 96 tests, 96 pass, 0 fail |
| `PGHOST=localhost PGUSER=postgres npm run test:db` | 85 `ok -` assertions; ALL SQL / CONCURRENCY / CRON TESTS PASSED; X1 index usage ok |
| `python3 scripts/check-openapi.py` | openapi ok: 20 paths, 24 operations |
| `npm run check -w @grantbase/site` | 0 errors, 0 warnings, 0 hints (14 files) |
| `npm run build -w @grantbase/site` | 14 pages, Pagefind indexed 14 pages (empty catalogue) |
| `wrangler deploy --dry-run` | bundle 19.74 KiB / gzip 7.07 KiB; RATE_LIMITER binding accepted |
| `npm audit` | 1 critical, 3 high, 1 low — all via astro@5 (GB-F-002) |
