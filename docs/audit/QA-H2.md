# QA-H2: browser suite re-pointed at the approved Grantbase design

Branch `test/H2-repoint` (from integration `ccr-c76c623e-m374yp`, 41ab4e4). Team H, independent of the frontend work. Oracle: `docs/05-screens.md`, `docs/11-visual-handoff.md`, `docs/CANONICAL_SPEC.md`, ADR-40/41 (not the page output). Selectors and routes were updated freely; an expected value changed only where those documents give the new value (table at the end). Nothing under `apps/**`, `packages/**`, `db/**` or `scripts/**` was edited.

## Results (actual)

| Run | Passed | Failed | Skipped | Total |
|---|---|---|---|---|
| `npm run test:e2e` (builds three fixture sites, known deviations marked) | 823 | 0 | 158 | 981 |
| `npm run test:e2e:strict` (markers disabled) | 820 | 3 | 158 | 981 |

The 3 strict failures are one finding (QA-21) at three viewports. Skips are by design (weight, Slow-4G and touch checks run at phone widths only, viewport-independent tests run once, dialog tests are phone-only). Before this work: 350 passed, 99 skipped, 307 failed or not run, of 756.

## What changed in the harness

- `tests/e2e/scripts/serve.mjs` reads `apps/site/public/_redirects` (the file Cloudflare Pages reads) and answers `/browse` and `/browse.html` with 301 and the query string kept, so ADR-40 is exercised for real. The old hang came from the server answering `/browse` with 404.html and the filter script never settling.
- Timeouts: 30 s per test, 15 s navigation, 10 s action, 25 min global (`playwright.config.ts`).
- `build-site.mjs` now builds three variants: default fixture (`.site-dist`, port 4321), empty catalogue (`.site-dist-empty`, 4322: honest empty states) and fixture plus two paid placements (`.site-dist-sponsored`, 4323: the labelled slots). It always restores `apps/site/src/data/catalogue.json` (original content, or `[]` if there was none), removes `placements.json`, and leaves no backup. Guard tests check this.
- Fixture: one row's summary now carries hostile characters (`</script><script>…`, `<img onerror>`) to prove SEC-08; one closed row has `recurring: annual` to exercise the closed-banner sentence. The fixture is still unmistakably fictional and the guard tests are unchanged in force.

## Original findings re-checked (QA-01 to QA-20; QA-19 was never used)

Each FIXED row means the `known()` marker was removed and the assertion now passes genuinely in `test:e2e:strict`.

| ID | Sev | Status | Evidence |
|---|---|---|---|
| QA-01 | Med | FIXED | `checkCatalogue(fixture)` now returns "fixture or reserved-domain test data … (invariant I14)" per row; guard test passes without a marker |
| QA-02 | Med | FIXED | cards, spotlight and detail badge read "Closes in N days" / "Rolling" (home, discover, detail, clock specs) |
| QA-03 | Med | FIXED | no-deadline, non-rolling listing reads "Deadline not announced", never "Rolling" |
| QA-04 | Low | FIXED | summary height ≤ 2 lines at 360, 320 and 1280 |
| QA-05 | High | FIXED | `/discover?q=Hackathon` keeps `q`, fills the box and filters the cards; home search lands with `?q=` intact |
| QA-06 | Low | FIXED | Level options equal the levels in live listings |
| QA-07 | Low | FIXED | `#empty` wrapper is a live region (`role=status`) |
| QA-08 | Med | FIXED | `?sort=recent` orders newest version first |
| QA-09 | Low | FIXED | "Level: …", "State of origin: Lagos, Ogun" (no codes); "Last checked" = "N Mon yyyy against the official page" |
| QA-10 | Med | FIXED | report form shows "Sending…" and the offline copy, keeps answers |
| QA-11 | High | FIXED | no-JS /saved shows the sign-in prompt, /account explains JavaScript is needed, detail Save is a real link, fit panel has its fallback text |
| QA-12 | Low | FIXED | home and discover search labels are visible (not clipped) |
| QA-13 | Med | FIXED | 403, 429 and 503 copy on all three forms |
| QA-14 | Low | FIXED | no overflow on /discover at 320 with the long-token fixture |
| QA-15 | Med | FIXED | /privacy fits at 320 to 1280 (no horizontal page scroll) |
| QA-16 | Med | FIXED | axe `target-size` clean on signed-in /account (marker file emptied) |
| QA-17 | High | FIXED | header (inside the phone Menu) and footer links ≥ 44 px on every page |
| QA-18 | Med | FIXED | inputs, selects, chips, checkbox rows, `<summary>` ≥ 44 px |
| QA-20 | Med | FIXED | with the clock moved forward the badges recompute and past-deadline cards are hidden on /discover |

One measurement note for QA-17/18: card title links are 24 px tall by themselves but are stretched over the whole card by an absolutely positioned `::after` (docs/05 "whole card is the click target"). `touch.spec.ts` measures that pseudo-element box for card links, which is the real tap area.

## New findings

| ID | Severity | Spec | Observed | Expected | Test |
|---|---|---|---|---|---|
| QA-21 | Medium (axe: serious) | WCAG 2.2 AA 4.1.2; docs/05 Accessibility | When /discover shows the "No open opportunities match…" state, axe reports `aria-prohibited-attr` on `<div id="results" aria-labelledby="results-h">`: `aria-labelledby` is not allowed on a `div` without a role | no axe violations in any state; give the list a role (for example `role="region"`/`list`) or drop the attribute | `a11y.spec.ts` "axe: discover empty state" (marked via `known-a11y.json`, 3 viewports) |

Not defects, for the record: the spec's "Spotlight H2" for the normal state is not defined in docs/05, so the test checks only the kicker "Opportunity spotlight" and which listing is shown. Cloudflare Pages preserving the query on the `_redirects` 301 is exercised against the local shim only; confirm on staging (already listed under "Founder input needed" in IMPLEMENTED.md).

## New coverage for the design contract

Home category tiles link to `/discover?type=<type>`, the type chip is selected after navigation and restored on Back from a card; spotlight is the open listing closing soonest; featured cards are real open fixture rows, at most 3, distinct types, spotlight not repeated; empty catalogue gives the exact honest copy with zero cards; the "Sponsored" label appears only in the separate `.sponsored-slot` (home and discover) and never inside organic lists; no "Sample", "Design example", "Book an audit", "Powered by Framer", "Contact details coming soon" and no "framer" in any page markup; mobile filter dialog (modal role, focus trap in both directions, Esc and Close and Show results return focus to the button, "(n applied)", Clear all); desktop has the sidebar and no dialog; 44 px targets (also with the dialog and Menu open); no horizontal scroll at 320, 360, 390, 810 and 1280 on every page; supabase-js bundle and Supabase requests absent on `/`, `/discover`, `/p/*`, `/subscribe` (detector proven on `/saved`); JSON-LD and JSON script blocks contain no raw `<` and the hostile fixture payload never runs (SEC-08); auth callback refuses `//evil`, `/\evil`, `/%09/evil` (encoded and literal), absolute URLs, `javascript:` and double-encoded variants (SEC-05), keeps a safe `next`, shows "You are signed in as {email}." with Continue and "This isn't me – sign out", plus the incomplete and expired states; ADR-40 redirects (301, query kept, both `/browse` and `/browse.html`); axe on discover with search results, empty state, open dialog, open Menu, closed banner and callback confirmation.

## Expectations changed, with the spec line that justifies each

| Test expectation | Old | New | Source |
|---|---|---|---|
| Home H1 | "Find opportunities you can actually apply for." | "Find the next opportunity that moves your future forward." | docs/05 S1 wireframe (H1); IMPLEMENTED.md "Founder input needed" |
| Home count line, "Closing this week", "Recently added" sections | present | removed; spotlight + featured + category tiles | docs/05 S1 homepage contract |
| Home search placeholder / action | "Try “engineering scholarship”…" / `/browse` | "e.g. law scholarship" / `/discover` | docs/05 S1 "Search placeholder", ADR-40 |
| Route | `/browse` | `/discover` (301 from `/browse`) | docs/05 inventory S2, ADR-40 |
| Countdown copy | "N days left", "Rolling deadline" | "Closes in N days", "Rolling", "Deadline not announced" | docs/05 Global "Dates" |
| Urgent / danger colours | #8A4B00 text, #A1260D | clay #E9B6A2 badge background; danger text #8E1F0B | docs/11 token table and contrast line |
| Web fonts | none allowed | at most one family, WOFF2, self-hosted, ≤ 40 KB | docs/05 Weight budget; docs/11 `font.family` |
| Card layout | "Scholarship · Org" line | type pill, org, summary, "Checked … against the official page" | docs/05 Card |
| Detail breadcrumb / badges | "Browse › Scholarship"; badge in the Deadline row | "Discover › Scholarship"; countdown in the header card | docs/05 S3 layout |
| Closed banner | "…usually runs every year. Get the weekly digest to hear when it reopens." | "…This page shows a past cycle ({label}). Its deadline was {d Mon yyyy}.[ usually runs every year, only if annual] Get the weekly digest to hear about new opportunities like this one." | docs/05 S3 "Closed banner" |
| Who can apply / Last checked | raw codes tolerated | "Level: …", "State of origin: …", "{d Mon yyyy} against the official page" | docs/05 S3 |
| Filters | selects incl. Type; Pagefind UI | type chips (radio), Field of study / Level / Closing / No application fee / Clear all, labelled search | docs/05 S2 |
| Empty state | `#empty` text only | `#empty` live wrapper with `#empty-body`; search-only copy "No matches for “{q}”." | docs/05 S2 states |
| Header nav | Browse · Saved · Weekly digest | Discover · How we check listings · Saved · Sign in, in a Menu on phones | docs/05 S1 header |
| /saved empty-state link | `/browse` | `/discover` | ADR-40 |
| No-JS /saved, /account, Save | dead states marked QA-11 | prompt, explanation, link | docs/05 Global "Offline / slow", S6, S7 |
| Auth callback | not tested | confirmation step and `next` guard | docs/05 S8, SEC-05 |
