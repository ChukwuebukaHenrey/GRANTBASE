# Third-party licence review

30 December 2026. Reviewed dependency metadata and scoped release obligations. This is a software inventory, not a legal opinion. It covers the [application lock](../../package-lock.json), [CI workflow](../../.github/workflows/ci.yml), [staging mobile check](../../.github/workflows/staging-mobile.yml), [automation imports](../../supabase/functions/automation/deno.json), [dispatcher imports](../../supabase/functions/dispatcher/index.ts) and the [channel and typeface inventory](../../LICENSES.md).

## Scope and reproducibility

The checked lock has SHA-256 `846adaaa8e68e2e1cb8a724d911f1c1709cf55fa918cca975242e6d8b7f3b5d3`. All 715 external package paths had both licence and integrity metadata. There were 693 distinct package/version pairs. Five unlicensed entries in the raw file are first-party workspace roots or local links, covered by the [project MIT licence](../../LICENSE). The lock itself is the per-package, per-version ledger and includes optional platform packages.

In an isolated directory we copied the lock and three manifests, pinned all four proposed npm versions for a compatibility projection and ran `npm install --package-lock-only --ignore-scripts --no-fund --no-audit`. A separate fresh lock used the three explicitly versioned CI tools below. The projection is a point-in-time trial. The pending PRs omit updated locks. Rebase each, regenerate the final lock and repeat this check before any merge. No package was installed in the application as part of this inspection.

| Licence expression | Current paths | Proposed trial | CI tools trial |
| --- | ---: | ---: | ---: |
| MIT | 583 | 409 | 105 |
| Apache-2.0 | 40 | 61 | 11 |
| LGPL-3.0-or-later | 20 | 20 | 0 |
| ISC | 14 | 14 | 9 |
| MPL-2.0 | 13 | 13 | 1 |
| BSD-2-Clause | 10 | 10 | 1 |
| BSD-3-Clause | 8 | 5 | 6 |
| Apache-2.0 AND LGPL-3.0-or-later | 6 | 6 | 0 |
| MIT OR Apache-2.0 | 6 | 5 | 0 |
| 0BSD | 6 | 6 | 1 |
| Apache-2.0 AND LGPL-3.0-or-later AND MIT | 3 | 3 | 0 |
| BlueOak-1.0.0 | 3 | 3 | 1 |
| CC0-1.0 | 3 | 3 | 0 |
| Python-2.0 | 0 | 0 | 1 |
| (MIT OR CC0-1.0) | 0 | 0 | 1 |
| **Total** | **715** | **558** | **137** |

## Pending pull requests

All six remained open during inspection. For actions, we read both exact commits’ licence files. For npm packages, we checked the current lock declaration, the registry record for the target and the isolated dependency resolution. Each row retains the same top-level licence.

| PR | Current and proposed | Licence | Decision |
| --- | --- | --- | --- |
| [2](https://github.com/ChukwuebukaHenrey/GRANTBASE/pull/2) | actions/checkout [4.4.0](https://github.com/actions/checkout/blob/11d5960a326750d5838078e36cf38b85af677262/LICENSE) to [7.0.1](https://github.com/actions/checkout/blob/3d3c42e5aac5ba805825da76410c181273ba90b1/LICENSE) | MIT | CI only. Review new runner requirements and pinned action. |
| [4](https://github.com/ChukwuebukaHenrey/GRANTBASE/pull/4) | axe-core 4.11.0 to [4.14.1](https://registry.npmjs.org/axe-core/4.14.1) | MPL-2.0 | Keep in test harness. Compare changed accessibility results. |
| [5](https://github.com/ChukwuebukaHenrey/GRANTBASE/pull/5) | @playwright/test 1.63.0 to [1.65.1](https://registry.npmjs.org/@playwright%2Ftest/1.65.1) | Apache-2.0 | Check browser revisions and separate component terms. |
| [7](https://github.com/ChukwuebukaHenrey/GRANTBASE/pull/7) | TypeScript 5.9.3 to [7.0.2](https://registry.npmjs.org/typescript/7.0.2) | Apache-2.0 | **Hold.** npm reported a peer conflict. @astrojs/check 0.9.12 supports TypeScript 5 or 6. Resolve the incompatibility before switching compilers. |
| [8](https://github.com/ChukwuebukaHenrey/GRANTBASE/pull/8) | @types/node 22.20.7 to [26.6.11](https://registry.npmjs.org/@types%2Fnode/26.6.11) | MIT | Ensure types match the supported runtime. The project still tests Node 22. |
| [9](https://github.com/ChukwuebukaHenrey/GRANTBASE/pull/9) | actions/setup-node [4.4.0](https://github.com/actions/setup-node/blob/49933ea5288caeca8642d1e84afbd3f7d6820020/LICENSE) to [7.2.0](https://github.com/actions/setup-node/blob/8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce/LICENSE) | MIT | CI only. Validate runner and cache behaviour separately. |

## Release obligations

- Preserve copyright and licence notices for distributed dependencies, including code inside JavaScript and WebAssembly bundles. Supply any required Apache NOTICE material. Meet each requirement in an AND expression. Record the chosen branch of an OR expression. The server deployment and the downloadable browser code have different distribution boundaries.
- The 29 current paths with an LGPL condition are Sharp/libvips variants. The 13 MPL paths cover axe-core and Lightning CSS. Keep testing tools and native binaries out of the browser bundle. If distributing these tools or modified files, review source availability, relinking and associated licence obligations before release. Pagefind's generated client and the Supabase browser client need a notice check too.
- Knip [5.83.1](https://registry.npmjs.org/knip/5.83.1) is ISC, Deno [2.9.9](https://registry.npmjs.org/deno/2.9.9) MIT and Lighthouse [13.9.1](https://registry.npmjs.org/lighthouse/13.9.1) Apache-2.0. Their isolated npm resolution includes argparse 2.0.1 under Python-2.0. The workflow also uses [PyYAML](https://github.com/yaml/pyyaml/blob/main/LICENSE), [Node](https://github.com/nodejs/node/blob/main/LICENSE) and [PostgreSQL](https://www.postgresql.org/about/licence/). Keep system packages and browser binaries in the managed test environment. The exact transitive system image and bundled third-party action code remain outside the application lock.
- The automation imports ultrahtml 1.7.0 and fast-xml-parser 5.12.1 under MIT. The dispatcher's Supabase major-version import can drift from the site's locked MIT version 2.120.0. Record deployed versions and licences every release. Audit the [Stack Sans OFL notice](../../apps/site/public/fonts/OFL-stack-sans-headline.txt) alongside the two distributed fonts.
- This check covers declared licences. It does not establish that every package's bundled assets have the same terms or that every notice survives minification. A fresh install and artifact-level notice review remain required. Never approve a product release based only on package metadata.
