# Repository checks

Before configuration, Knip 5.83.1 reported 29 files, 22 exports and 31 types. The expectation is that actual entry points and deployment copies explain the apparent unused files except for CategoryIcon. A remaining unresolved route, an import of a removed declaration, or a deliberately unused module passing the check would disprove that expectation.

- Cloudflare routes under `functions/` and Supabase `index.ts` files start outside Node. The compose worker and its client are dynamic esbuild entries in `ops/compose/build.mjs`.
- `Base.astro`, the listing and the email preview load scripts with HTML tags. The archived resource hub has its own HTML script tag.
- `scripts/check-openapi.py`, `scripts/test-link-load.sh`, Playwright and CI start separate executables. The fixture generator, audit scripts, Telegram registration, manual Hack Club import and screenshots are documented command-line tools.
- `scripts/bundle-dispatcher.sh` copies the alert module and distribution sources into a gitignored Deno bundle. Keep its actual imports when checking exports.

The first run with entry points left one file, 20 exports and 31 exported types. Verify that the commercial definitions remain part of the sponsor report and that the real Deno preview renderer omits closed listings and unsubscribe credentials while retaining the email colours. A failed test, dropped documented contract, or changed rendered content would block cleanup. Search source, inline HTML, deployment scripts, test imports and dynamic paths before removing a symbol.

## Results

The active listing pages use `Artwork.astro`. Neither an import nor a dynamic component selector referred to `CategoryIcon.astro`. Removed it, the unreferenced `LEVELS` alias, the unused profile `relevance()` scorer, a duplicate `CycleContext` type and an unused fixture re-export. Kept internal declarations local. The real search logic in `packages/catalogue/src/discover-search.ts` is unchanged.

`npx --yes knip@5.83.1 --include files,exports,types,duplicates` and `npm run typecheck` exited 0. The 28 targeted commercial and email tests passed. In a separate clean copy without a dispatcher bundle, adding one unused module and one unused export made Knip fail with exactly those two findings. The configuration uses no ignore rules or public annotations.

## Full dependency pass

The wider check should fail for any accidental transitive import. It did flag three imports of Playwright's transitive implementation. Use the declared test package and axe-core's own source export, then compare a browser scan. Two root-only resolver exceptions cover the Deno npm scheme (checked by Deno) and the wrangler executable (declared in apps/worker/package.json and locked at the root). These exceptions do not skip any project files, symbols or tests. Run the unfiltered check in CI.
