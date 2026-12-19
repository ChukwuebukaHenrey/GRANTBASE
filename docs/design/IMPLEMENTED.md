# Grantbase design

## Staging redesign, 19 December 2026

The homepage and Discover now follow the desktop and phone layouts reviewed directly in the Grantbase Framer project (`PoIh9qwfE4lTIa3Wtzbq`). We used the project as a read-only reference. The site keeps its locally hosted Stack Sans Headline, accessible controls, real navigation and catalogue data.

- Home uses a centred ivory hero, inline arrow, highlighted subtitle, category tiles and the soonest-closing spotlight above the search and featured cards. Field shortcuts below the cards use the same open-listing options as Discover. Empty catalogues omit those shortcuts.
- Discover uses a full-width search bar, wrapping type filters and one column of results. The desktop sidebar becomes a filter dialog on phones so listings stay within reach. Save remains on the detail page.
- Discover updates results and counts as the visitor types. Each type total includes all other filters. The fully funded filter (`funded=1`) requires an explicit full award. The fee filter remains independent. The level selector appears when there are known levels.
- Remove individual filters without losing search or sort. The Discover breadcrumb restores same-origin search parameters when the browser sends a referrer.
- Each open listing groups the deadline, Apply and Save actions. Date-only and undated listings never imply a precise cutoff.
- To check the staging build, search for “scholarships”, remove a filter, then return from a listing using the Discover breadcrumb. Repeat at 320 and 1280 px.

## Original approved design implementation (task C2, 1 December 2026)

Inputs: the founder-approved design package of 1 Dec 2026 (IMPLEMENTATION_HANDOFF.md "Latest approved-direction revision", DESIGN_QA.md, tokens.json, assets) and the Framer reference project `PoIh9qwfE4lTIa3Wtzbq` (read-only; existing screenshots plus one attribute read of text styles, colour styles and the Button component; no new screenshots were taken). Behaviour, states and copy follow docs/05-screens.md, docs/CANONICAL_SPEC.md and docs/DECISION_LOG.md where they differ from the reference. Token mapping: [../11-visual-handoff.md](../11-visual-handoff.md). ADR-41: the design is implemented as Grantbase's own code; no Framer template code, demo content, template attribution or sample records are reused.

## Implemented

| Area | What shipped | Files |
|---|---|---|
| Tokens and base components | Palette from tokens.json, fluid type scale, 4 px spacing, 18/24/30 px radii, pill buttons with arrow icon, badges, chips, form fields (≥ 44 px), focus ring, reduced-motion switch | `apps/site/src/styles/tokens.css` |
| Shell | White top bar (wordmark, Discover · How we check listings · Saved · Sign in/Account, CTA "Explore opportunities" → /discover); `<details>` menu on phones (works without JS); forest footer panel with "Your next move starts here." CTA, trust line, link list, dark wordmark; favicon, Apple touch icon, OG/Twitter image; extensionless canonical (GB-F-004); no supabase-js (A1 I17) | `layouts/Base.astro`, `scripts/auth-label.ts` |
| Home (S1) | Homepage contract: ivory hero (headline, highlighted subtitle, Explore + How it works, labelled search), 2×2 category browser → `/discover?type=…`, forest spotlight (soonest-closing open listing), up to 3 featured cards (`homeSelection`: open, published, organic only, mixed types, spotlight not repeated), optional labelled `home_featured` sponsored slot, digest link card; honest empty states | `pages/index.astro`, `packages/catalogue/src/display.ts` |
| Discover (S2) | ADR-40 route, labelled search + submit, type chips, filter sidebar (desktop) / modal dialog with applied count, Clear all, focus trap and focus restore (phones), sort, live count and live empty state, `?q=` runs the search (QA-05), `?sort=recent` (QA-08), options from live data (QA-06), sponsored `browse_inline` slot separate from organic results, URL state restored on back navigation; filter predicate shared with `browse()` | `pages/discover.astro`, `public/_redirects`, `packages/catalogue/src/index.ts` (`matchesFilters`, `compareListings`) |
| Opportunity card | Type/fee/funding pills, whole-card link, organisation, 2-line summary clamp (QA-04), recorded restrictions only, WAT deadline + countdown, "Checked {date}" footer | `components/OpportunityCard.astro` |
| Detail (S3) | Header card with status and countdown, official-source primary action through `/go`, Save (a real link without JS, supabase-js only on tap), facts with "No source quote" uncertainty labels, "Who can apply" with labels (QA-09, GB-F-030), fit panel (J_YHwhw30 mapped to engine verdicts, `todayWAT` + deadline, advantages, no-JS text), evidence quotes, report form with lazy Turnstile (`data-action="report"`), Sending/offline/403/429 copy (QA-10), safe JSON-LD and data block (SEC-08), honest closed banner (LOG-25, GB-F-030) | `pages/p/[slug].astro` |
| Islands | Saved: signed-out prompt as static default (QA-11); Account: no-JS explanation, state-of-origin select, storage-blocked message; Auth callback: `safeNextPath` (SEC-05) and "signed in as {email}" confirmation with "This isn't me – sign out" (login-CSRF mitigation) | `pages/saved.astro`, `pages/account.astro`, `pages/auth/callback.astro`, `packages/catalogue/src/web.ts` |
| Forms | Subscribe, Submit, Partner (S9–S11) restyled; Turnstile `data-action` per Worker route (GB-F-038); 403/429/503/offline copy (QA-13) | `components/TurnstileForm.astro`, `scripts/forms.ts`, `pages/{subscribe,submit,advertise}.astro` |
| Content pages | How we check listings, legal pages (tables scroll inside the page at 320 px, QA-15), 404 | `pages/about/*`, `pages/{privacy,terms,404}.astro` |
| Admin | Forest "Staff workspace" sidebar with the queue buttons; publish refused while `validateRule` reports errors, each problem listed by path (GB-F-041); logic otherwise unchanged | `pages/admin/index.astro` |
| Headers | HSTS `max-age=31536000; includeSubDomains` (GB-F-031); immutable caching for `/fonts/*` | `public/_headers` |
| Countdown freshness | Badges recomputed in the browser from `data-countdown`; cards past their deadline hidden on Discover (GB-F-024, QA-20); copy "Closes in N days" / "Rolling" / "Deadline not announced" (QA-02, QA-03) | `scripts/countdown.ts`, `countdownLabel` |

## Verdict mapping (Framer J_YHwhw30 → engine → repo copy)

| Framer label | Engine verdict | Shipped badge (VERDICT_COPY) | Token |
|---|---|---|---|
| Likely eligible | `eligible_as_listed` | "You meet the listed criteria" | citron |
| (none) | `no_blockers_found` | "Nothing rules you out" | ivory |
| Needs confirmation | `check_source` | "Check the official page" | clay |
| Not eligible | `not_eligible` | "Doesn't match your profile" + reasons | danger |

## Fonts

- **Stack Sans Headline** (body): SIL Open Font License 1.1 (Google Fonts family; licence text shipped at `public/fonts/OFL-stack-sans-headline.txt`, taken from `@fontsource/stack-sans-headline@5.3.0`, npm licence `OFL-1.1`). Self-hosted Latin WOFF2, weights 400 (18.5 KB, preloaded) and 600 (18.6 KB, loaded on use), `font-display: swap`, metric-adjusted Arial fallback (size-adjust 103.3 %, measured in Chromium). No `package.json` change: the two files were copied from the npm tarball.
- **Switzer** (headings): Fontshare / Indian Type Foundry "ITF Free Font License". Secondary sources disagree on whether self-hosting a modified (subset) web font is allowed without written consent, and fontshare.com is not reachable from this environment, so the licence text could not be read. Switzer is **not** shipped. Headings use `'Switzer', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif` (a locally installed Switzer is used if present; nothing is downloaded). Founder decision needed to adopt Switzer (read the FFL in the Fontshare download kit, or use the Fontshare CSS API, which adds a third-party origin to the CSP).

## Assets (copied unchanged; SHA-256 matches ASSET_MANIFEST.json)

| Published path | Source | SHA-256 |
|---|---|---|
| `favicon.svg` | assets/favicon.svg | `de0b175f974b20d3a43ce8a200dc67acf6894f10e2d2d95fba27d47a5a4988a8` |
| `favicon-48.png` | assets/favicon-48.png | `ef7e6a4f27795325f4671981f47d0204fbe26459daf619086b9f5c6d095930b1` |
| `apple-touch-icon.png` | assets/apple-touch-icon.png | `1628ccd66853d603a7dafe2ede57d6610dcf2341684298ae56df725a7cebbce0` |
| `social-share.png` | assets/social-share.png | `78768e88f81dff62ed2e10acc440a66c6e805d28cf24159b6abfe74223e5542c` |
| `brand/grantbase-wordmark-light.svg` | assets/grantbase-wordmark-light.svg | `d8424b0be548f9398e13c8f367802b0510e52859fd1394272694de78b85fba24` |
| `brand/grantbase-wordmark-dark.svg` | assets/grantbase-wordmark-dark.svg | `a5fe734c68b1b2f92521f0a612771aa0ff60b3a07e3fc4ebc9398055f04016b8` |
| `brand/grantbase-symbol-dark.svg` | assets/grantbase-symbol-dark.svg | `cc7565c8564b5a519c6df741f1b7d5145f17b028f1cb8627f31ead8c11c66fea` |

Not used: `editorial-hero.webp` (optional, not part of the revised hero), `hero-pathways.svg` (hidden in the approved revision), symbol light/white/monochrome and wordmark monochrome/white variants, `apple-touch-icon.svg`, `social-share.svg` (PNG preferred for previews).

## Deferred or not built (out of MVP scope or not approved)

Applications, Tracker, Calendar, Preferences and Notifications workspace screens; Framer's demo newsletter form (the digest uses the real `/subscribe`); About/Resources/FAQ/For-organisations marketing pages (no repo pages; not linked); Location (Nigeria/Remote/International) filter (no data field); bookmark icon on cards (Save lives on the detail page as a labelled control); editorial review and administrative publishing checklist screens (`Zi84232DJ`, `E2f9AqTVS`) beyond the light admin restyle; appear animations.

## Screenshots

Local, not committed (`apps/site/.screenshots/`, gitignored), fixture catalogue, Chromium, deviceScaleFactor 1: `home-360.png`, `home-1280.png`, `discover-360.png`, `discover-1280.png`, `discover_q_siwes-*.png`, `p_fixture_open_scholarship-360/1280.png`, `p_fixture_closed_grant-360/1280.png`, `saved-*`, `account-*`, `privacy-*`, `about_verification-*`, `subscribe-*`, `404-*`. No horizontal overflow at 320, 360 or 1280 on any of them.

## Page weight (first load, cold cache, same-origin bytes over the wire, fixture build, 360 × 640)

Measured with Chromium CDP `encodedDataLength` (gzip from the local test server; Turnstile is third party and blocked locally). Budget 150 KB for listing and discovery pages.

| Page | KB | Notes |
|---|---|---|
| `/` | 53.4 | includes both font files (37 KB) |
| `/discover` | 56.4 | Pagefind (≈ 15 KB js + index) loads only when a search runs (`/discover?q=…` ≈ 71 KB) |
| `/p/{slug}` open | 64.7 | eligibility engine for Check my fit; supabase-js only on Save |
| `/p/{slug}` closed | 64.5 | |
| `/privacy` | 52.3 | |
| `/saved`, `/account` | 108.5, 110.8 | supabase-js (session pages) |

Before C2, every page carried ≈ 57 KB of supabase-js from the shell (QA-H1 weight table).

## Differences from the Framer reference that remain

1. Headings render in the system grotesk (Arial/Liberation, Roboto, SF or Segoe depending on the device), not Switzer, so letterforms and widths differ; the hero headline wraps to 4 lines at 1280 px (3 in Framer).
2. Hero H1 is 40 px on phones (Framer 52 px) so the CTAs and the search box stay near the first screen at 360 × 640; the hero also carries a labelled search form (spec S1) that Framer does not have; the pill reads "Free for students, always" instead of "The opportunity platform".
3. Spotlight heading is "Closing soonest" and shows a real listing (Framer: "A look at what's inside." with an illustrative record and a "Design example" tag).
4. Cards: no green "Sample listing · Explore more" bar and no heart icon; an ivory "Checked … against the official page" footer, a summary and a countdown badge were added.
5. Navigation: Discover, How we check listings, Saved, Sign in (Framer: Home, Discover, About, Pages, Resources); the CTA is "Explore opportunities", never "Book an audit".
6. Footer: link list instead of three titled columns; no oversized wordmark, no "Contact details coming soon", no template credit.
7. Discover filters are selects plus one checkbox (Framer: checkbox lists including Location); chips scroll horizontally on phones instead of wrapping.
8. Detail and eligibility use the public top bar, not the workspace forest sidebar (used only in the admin console); the fit panel shows the engine's verdict, reasons, advantages and profile gaps rather than Framer's per-requirement ✓/?/— table.
9. No appear/stagger animations (hover transitions only).
10. The supplied wordmark SVGs set "Grantbase" as `<text>` in Arial, so the logotype varies slightly by device until the text is outlined (handoff note).

## Original handoff questions (historical)

- Switzer licence (above).
- Hero headline: the shipped H1 is the design's "Find the next opportunity that moves your future forward."; docs/05 previously used "Find opportunities you can actually apply for."
- Confirm on staging that Cloudflare Pages keeps the query string on `/browse → /discover`.
