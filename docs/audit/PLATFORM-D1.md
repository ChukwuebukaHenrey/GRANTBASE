# PLATFORM-D1: dependency security and CI hardening (GB-F-002)

Branch `feature/platform-hardening`. Owner: Team D (Platform).

## What changed

| Area | Before | After |
|---|---|---|
| astro | 5.18.2 (`^5.0.0`) | 7.4.13 (`^7.4.13`) |
| @astrojs/check | 0.9.12 | 0.9.12 (range raised to `^0.9.12`; already latest, supports TS 5 and 6) |
| sharp (via astro) | 0.34.5 | 0.35.6 |
| zod (via astro) | vulnerable (<4.6.6) | 4.6.7 |
| esbuild (site toolchain) | 0.27.3 | 0.28.2 (via `npm audit fix`, lockfile only) |
| Node pin | engines `>=22.18`, CI `22.18` | engines `>=22.23.4`, `.nvmrc` = `22.23.5`, CI reads `.nvmrc` |

Astro 7.4.13 declares `engines.node >=22.23.4`, so the Node floor had to rise; the old CI pin (22.18) would have failed `npm ci` or the build. Both workflows now use `node-version-file: .nvmrc`, so there is one place to change the version.

Code change in `apps/site`: one line in `src/layouts/Base.astro`. With `build.format: 'file'`, Astro 7 reports the home page path as `/index.html` (Astro 5 reported `/`). That made the home page canonical `https://grantbase.ng/index.html`. The layout now maps `/index.html` back to `/`, so the output is identical to before. No other source change was needed.

`astro.config.mjs` was left unchanged: `output: 'static'`, `build.format: 'file'`, `trailingSlash: 'never'`, `vite.define` for `PUBLIC_*`, and `assetsInlineLimit: 0` all still work. The JSON import in `lib/data.ts`, the client `<script>` blocks (still bundled to external `/_astro/*.js`, no inline scripts, so the CSP `script-src 'self'` still holds), and the Pagefind post-build step work as before. There are no content collections and no use of `astro:assets`.

sharp: Astro 7 still lists sharp as a dependency, and the site does not use image optimisation. It is no longer vulnerable (0.35.6), so it was not excluded; removing it would mean fighting Astro's own dependency tree for no gain.

I could not reach docs.astro.build from this session (DNS blocked), so the v6/v7 migration guides were not read. Compatibility was established empirically instead: type check, both builds, and a before/after diff of the generated output (below). Someone with network access should skim the v6 and v7 upgrade guides once.

## npm audit

Before (`astro@5.18.2`): 5 vulnerabilities (1 low, 3 high, 1 critical).

```
astro  <=7.4.6   critical  (define:vars XSS, spread attrs XSS, server-island replay, 10 more advisories)
esbuild 0.27.3 - 0.28.0   low
sharp  <=0.35.5-rc.1      high
zod    <4.6.6             high
  zod-to-ts <=1.2.0       (depends on vulnerable zod)
5 vulnerabilities (1 low, 3 high, 1 critical)
```

After the Astro upgrade only the esbuild low remained; `npm audit fix` bumped it (lockfile only):

```
$ npm audit
found 0 vulnerabilities
$ npm audit --omit=dev --audit-level=high
found 0 vulnerabilities
```

## Verification

| Command | Result |
|---|---|
| `npm run check -w @grantbase/site` | 0 errors, 0 warnings, 0 hints (14 files) |
| `npm run typecheck` | passes |
| `npm test` | 96 tests, 96 pass, 0 fail |
| `npm run build -w @grantbase/site`, empty catalogue (`[]`) | succeeds (exit 0) |
| same build, 2-row catalogue (one published, one closed) | succeeds (exit 0) |

`apps/site/src/data/catalogue.json` is gitignored and was restored to `[]` afterwards.

## Output comparison, Astro 5.18.2 vs 7.4.13

Both builds were run for both catalogues and every HTML file was compared after normalising asset hashes and whitespace. Pages compared include `/` (index.html), `/browse`, `/p/demo-scholarship`, `/p/old-fellowship`, `/privacy` and all others.

- All 14 empty-catalogue pages: identical.
- 2-row catalogue: `privacy`, `terms`, `saved`, `submit`, `subscribe`, `account`, `admin`, `404` and the others are identical. `index`, `browse` and `p/*` differ only by trimmed whitespace around text (for example `" 212 days left"` inside a span, and a trailing space after a date). There are no markup, attribute, meta (`gb-version`, `gb-hash`), JSON-LD or link differences.
- `/` canonical: regressed to `/index.html` in a raw upgrade; fixed in `Base.astro` (see above), now identical.
- Asset names: every hashed `/_astro` file got a new hash. CSS is now emitted as `Base.<hash>.css` instead of `advertising-policy.<hash>.css` and is minified differently (lower-cased hex colours, `*,:before,:after`, reordered declarations). The rules are equivalent. Pagefind index/fragment files also changed hash, as expected.
- `_headers` (CSP and cache headers) is byte-identical.

Pre-existing issue, not changed: canonical links on every non-home page end in `.html` (for example `https://grantbase.ng/browse.html`) because the layout uses `Astro.url.pathname` with `build.format: 'file'`, while Cloudflare Pages serves the extensionless URL. Worth a decision from whoever owns SEO.

## CI supply chain

- `actions/checkout` and `actions/setup-node` are pinned to full SHAs with version comments, resolved with `git ls-remote` (both tags are lightweight, so tag SHA equals commit SHA):
  - `actions/checkout@11d5960a326750d5838078e36cf38b85af677262` (v4.4.0)
  - `actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020` (v4.4.0)
- `.github/dependabot.yml`: weekly updates for npm (root, covering both workspaces; Astro packages grouped) and github-actions.
- `permissions: { contents: read }` kept at workflow level; the new guard job uses `permissions: {}`.
- CI additions: `npm audit --omit=dev --audit-level=high` (fails on high or critical in production dependencies) and a site build against an empty catalogue, next to the existing Astro check.
- `e2e` job slot in `ci.yml`: runs after `test`; it detects a `test:e2e` script in the root `package.json`. If the script is absent it posts a notice and passes; if present it sets up Node, runs `npm ci`, then `npm run test:e2e`. QA (H1) can add a browser install step where marked.

### Deploy guard (decision)

`deploy.yml` now has a `guard` job that checks the secrets the deploy needs (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, plus `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY` for the site). The `site` and `worker` jobs depend on it.

- `push` to main with secrets missing: the deploy is skipped with a `::notice` naming the missing secrets, and the run is green. This keeps merges quiet before production is configured.
- `workflow_dispatch` or `repository_dispatch` with secrets missing: the guard fails with an `::error`. Someone asked for a deploy on purpose, so a silent skip would hide a failure.
- The guard declares `environment: production` because the secrets live in that environment and are not visible otherwise. If the environment gets required reviewers, the guard will also wait for approval; move the secrets to repository level if that is unwanted.
- Risk to know about: a push deploy that is silently skipped looks green. The notice appears on the run summary, but nothing alerts. Once production is live, consider turning the notice into a failure.

## Remaining items for others

- `README.md` (line 33) and `docs/10-testing.md` (line 7) still say Node >= 22.18; I did not edit them (not owned). They should say >= 22.23.4.
- `docs/09-operations.md` supply chain section: the "pin Actions to SHAs" bullet is now done.
- Read the Astro v6/v7 upgrade guides when network access allows (see above).
