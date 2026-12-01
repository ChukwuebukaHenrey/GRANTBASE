# Reference board (Team C, task C1)

Status: research input. Nothing here is a design decision. The founder has not approved a creative direction (see CREATIVE_DIRECTION_OPTIONS.md).

## 0. Read this first: how much of this was actually seen

This session had **no direct web access**. Every `WebFetch` and `curl` to an external host failed (DNS failure or proxy 403: the hosts are outside the session's allowed network domains), and no browser was available. Only `WebSearch` worked, and it returns titles, URLs and short text excerpts, not pages.

So no page below was viewed as a page. Each entry carries an evidence grade:

| Grade | Meaning | How to use it |
|---|---|---|
| **S** | Search-excerpt evidence: the search tool returned the URL and a text excerpt or description that supports the specific claim in the note. The page itself was not rendered. | A reasonable basis for the pattern note. Confirm visually before it drives a design. |
| **U** | Unverified: the search returned nothing usable (or the product was not searched). The note is a hypothesis from general knowledge and may be out of date. | A prompt to go and look, not a finding. |

Totals: 32 references. **Grade S: 22. Grade U: 10. Fetched and viewed as pages: 0. Not reachable by direct fetch: 32 of 32.** The founder or a designer with a browser should open every URL at 360 px width on a throttled connection before relying on any note. Hosts that failed direct fetch and need allow-listing if this research is repeated: afterschoolafrica.com, opportunitydesk.org, opportunitiesforafricans.com, myschool.ng, scholarshipregion.com, scholarshipsads.com, youthop.com, grants.gov, design-system.service.gov.uk.

Where a note says "attributed to a third party", the source was a scraper page, blog or generated description, not the product itself.

Surface names used below: landing, navigation, discovery/browse, listing cards, opportunity detail, search & filtering, personal workspace/saved, calendar/reminders, admin interface, advertising/sponsored placement, footer, email digest.

Grantbase constraints these notes are judged against (docs/05-screens.md): 360x640, 150 KB first-load budget for listing/browse, no web font until a direction is chosen, static pages work without JS, 44 px targets, WCAG 2.2 AA, "Sponsored" must be a word, fit verdicts must never promise eligibility, deadlines always in WAT.

---

## A. Direct competitors (Nigerian and African opportunity sites)

### R01 AfterSchoolAfrica, Nigeria scholarship directory (grade S)
URL: https://www.afterschoolafrica.com/scholarship/by-country/nigeria/
Evidence: search returned the directory title "Scholarships for Nigerians", at least 37 paginated pages (`/page/37/`), a description covering undergraduate, postgraduate and international awards, and example titles tagged with years (e.g. "2026/2027").
Informs: discovery/browse, listing cards, SEO category pages.
- ADOPT: a by-country URL that is a real, crawlable, shareable category page. Grantbase has no equivalent for discipline, type or state (IA doc gaps G1 to G3).
- ADOPT: the year in the title ("2026/2027"), because that is how students search. Grantbase has cycle labels ("2027 intake"); put the cycle in the H1 and page title.
- AVOID: dozens of numbered pages as the only route to older items. The search summary itself warned some are probably closed. Separate open from closed so students never wade through dead listings.

### R02 Opportunity Desk (grade S)
URL: https://opportunitydesk.org
Evidence: search returned dated roundup posts ("50 scholarships, grants, fellowships and other opportunities currently open, October 22, 2026"; "40 ... closing before January 2026") and a description of navigation: scholarships split by undergraduate / masters / PhD / postdoctoral; fellowships, grants and internships as separate sections.
Informs: landing, navigation, discovery/browse, email digest.
- ADAPT: "closing soon" and "currently open" roundups. Time-boxed lists are what people share. Grantbase's "Closing this week" and the weekly digest are the same idea; make each a stable, linkable page (PROPOSAL: `/closing`).
- ADAPT: level split (undergraduate / masters / PhD) as primary navigation. Grantbase has 17 study levels (docs/08); category pages should group them into a handful.
- AVOID: roundups as hand-written dated posts that go stale. Grantbase's equivalent must be computed from live data.

### R03 ScholarshipsForAfricans (grade S, negative example)
URL: https://scholarshipsforafricans.com/tag/opportunities-for-nigerians
Evidence: search summary said the Nigeria tag page's visible results are mostly from 2021.
Informs: discovery/browse, trust.
- AVOID: tag pages that keep showing expired items. This is the failure Grantbase's "verified, current" promise must not repeat. Category pages list open items only; any closed archive is labelled and separate.

### R04 MySchool.ng scholarships (grade U)
URL: https://www.myschool.ng/scholarships
Evidence: none obtained (fetch blocked; search returned nothing for it).
Informs: listing cards, discovery/browse, advertising. Hypothesis only: a Nigerian student portal with scholarship lists and ads. Verify on a real phone: how ads are separated from content, what a card shows, page weight.

### R05 YouthOp (grade U)
URL: https://www.youthop.com
Evidence: none obtained.
Informs: discovery/browse, listing cards, search & filtering. Hypothesis only: a global opportunities aggregator with category and country filters. Verify.

### R06 Opportunities for Africans (grade U)
URL: https://www.opportunitiesforafricans.com
Evidence: none obtained.
Informs: landing, navigation, advertising. Hypothesis only: a blog-style aggregator. Verify how it labels sponsored posts, since unlabelled advertorial is the pattern Grantbase's Sponsored rule exists to differ from.

### R07 ScholarshipRegion and ScholarshipsAds (grade U)
URL: https://www.scholarshipregion.com , https://www.scholarshipsads.com
Evidence: none obtained.
Informs: advertising/sponsored placement, footer. Hypothesis only: ad-supported aggregators. Use them to capture how ad density affects reading on a 360 px screen.

---

## B. Adjacent products: jobs, grants, competitions

### R08 Grants.gov (grade S)
URL: https://www.grants.gov/search-grants (also https://simpler.grants.gov/search)
Evidence: official help text and NIH/EPA pages returned by search describe an **Opportunity Status** filter with four values (forecasted, posted, closed, archived), plus keyword search and filters for funding instrument, eligibility and agency; saved searches exclude closed and archived. Simpler.grants.gov URLs carry the query in the URL (`/search?query=...`).
Informs: search & filtering, opportunity detail, calendar/reminders.
- ADOPT: an explicit status vocabulary. Grantbase's countdown already has Closes in N days / Rolling / Closed. Add "Opens soon" only if forecast listings are ever published (PROPOSAL).
- ADOPT: filter state in the URL (already in docs/05; keep it).
- ADAPT: eligibility as a first-class concept, but as Grantbase's personal fit check, not a hard filter, so it never implies eligibility.
- AVOID: agency jargon in labels ("funding instrument").

### R09 Devpost, hackathon listings (grade S, attributed to a third party)
URL: https://devpost.com/hackathons
Evidence: only via third-party scraper descriptions: status open/upcoming/ended, prize totals on listings, sort by deadline, prize or recency, a human-readable time-left countdown, online vs in-person with city. Devpost's own filters were not confirmed.
Informs: listing cards, search & filtering.
- ADAPT: prize or funding as a prominent, scannable card fact (Grantbase: "Fully funded", plus a naira amount where known).
- ADAPT: online vs in-person as a visible fact for competitions and hackathons (PROPOSAL: add to card for those types).
- AVOID: sort by prize as a default; it would rank sponsor-friendly large prizes above closing-soon items.

### R10 Kaggle competitions (grade S, dated third-party sources)
URL: https://www.kaggle.com/competitions
Evidence: older third-party write-ups say active competitions show by default and completed ones sit behind a control; some competitions have non-cash prizes ("Kudos", "Knowledge") and beginner ones have no fixed deadline. Current UI not confirmed.
Informs: discovery/browse, listing cards.
- ADOPT: active by default, completed one deliberate step away.
- ADAPT: state "no cash prize" and "rolling" as normal facts. Grantbase hides funding when unknown; consider "Funding not stated" instead (PROPOSAL, a docs/05 change).

### R11 Candid / Foundation Directory (grade S)
URL: https://candid.org , https://candid.org/candid-search/features/grants-data
Evidence: library guides and Candid pages describe funder profiles, grants data, linked IRS 990 filings, a search-result "snapshot" with counts of grantmakers, grants and recipients, and a paid access model.
Informs: opportunity detail (evidence), organisation pages, admin interface.
- ADAPT: an organisation profile that gathers what one funder has offered over time. Supports Grantbase's "usually runs every year" line and an organisation page (PROPOSAL, IA gap G2).
- ADOPT: provenance as visible structure, matching "Where this information comes from".
- AVOID: paywalled depth and dense data tables on mobile.

### R12 Wellfound (grade S)
URL: https://wellfound.com
Evidence: help centre says the role filter picks from 50 predefined roles; compensation filters (salary, equity); remote preference; the blog says keyword search is for what structured filters miss; salary transparency is required on postings. No result described the card layout.
Informs: search & filtering, listing cards.
- ADOPT: structured filters first, keyword as the fallback (Grantbase: filters plus Pagefind).
- ADAPT: required-field transparency (salary there; fee and funding here).
- AVOID: needing a profile and sign-in before the first screen is useful.

### R13 Welcome to the Jungle, formerly Otta (grade S)
URL: https://www.welcometothejungle.com
Evidence: search excerpts say listings show salary as a tag at the top; matching uses salary, language and self-reported must-haves; a listing can say "We don't have enough data yet to provide salary benchmarks" instead of inventing one.
Informs: listing cards, opportunity detail, fit check.
- ADOPT: saying "we don't have enough data" in plain words. This is the right register for the "Check the official page" verdict.
- ADAPT: one key fact as a tag at the top of the detail page (deadline for Grantbase).
- AVOID: any match score or percentage. A number reads as a promise; Grantbase verdicts are words.

### R14 Indeed mobile (grade U)
URL: https://www.indeed.com/mobile
Evidence: search found the Indeed mobile page and app listings but nothing on a lite variant or UI. Do not assume a lite version exists.
Informs: search & filtering, personal workspace. Hypothesis only: a two-field search, recent searches, a saved-jobs list. Verify.

### R15 University and campus opportunity portals, incl. FUTO (grade U)
URL: none identified (not searched).
Informs: landing, trust, footer. Hypothesis: campus career and SIWES pages are plain lists on slow sites, the baseline Grantbase must beat. Action: someone at FUTO supplies 2 or 3 real URLs (SIWES office, student affairs) for the founder to compare.

---

## C. Best-in-class outside the industry

### R16 GOV.UK Design System, Notification banner (grade S)
URL: https://design-system.service.gov.uk/components/notification-banner
Evidence: search returned guidance that the banner sits immediately before the page h1 and has the same width as the page content.
Informs: status messages, closed banner, listing detail.
- ADOPT: status and closed banners directly above the H1 at content width, not floating toasts. Fits "Applications have closed." and "Your account has been deleted."
- AVOID: toasts that disappear; slow connections and screen-reader users miss them.

### R17 GOV.UK Design System, Warning text (grade S)
URL: https://design-system.service.gov.uk/components/warning-text
Evidence: described (by mirrors) as a bold statement with a prominent "!" icon for serious consequences.
Informs: scam warnings, fee notices, interstitial.
- ADAPT: one text-led warning style for scam and fee notices. Words carry the meaning; the icon only supports.
- AVOID: using it for routine information, which would dull its signal.

### R18 GOV.UK Design System, Details (grade S, thin)
URL: https://design-system.service.gov.uk/components/details
Evidence: the sitemap listing puts it under reveal / progressive disclosure / show and hide. Markup details not seen.
Informs: "Check my fit", "Delete my account", report form.
- ADOPT: native `<details>`/`<summary>` so these open without JavaScript. Matches the "works without JS" rule.

### R19 GOV.UK, Check answers, Exit this page, Cookie banner (grade S, thin)
URLs: https://design-system.service.gov.uk/patterns/check-answers , /components/exit-this-page , /components/cookie-banner
Evidence: search returned the pages and short descriptions; the cookie banner reportedly documents a no-JavaScript fallback; nothing on low bandwidth.
Informs: forms (Submit, Partner), account, footer.
- ADAPT: Check-your-answers only if editors need it for Submit or Partner enquiries; too heavy for a four-field form. PROPOSAL.
- AVOID: Exit-this-page; not a risk context here.
- ADAPT: the cookie banner approach (shown until a choice, works without JS) only if analytics consent is ever required.

### R20 Monzo writing principles and tone of voice (grade S)
URL: https://monzo.com/tone-of-voice/
Evidence: guidance to avoid idioms and jargon for non-native English readers; terms rewritten shorter; a Help redesign after card sorting and tree testing; a third-party claim of a 57% drop in queries after rewording one description (unverified).
Informs: all UI copy, privacy and terms, help.
- ADOPT: plain, idiom-free copy as the review standard. Many students read English as a second or third language.
- ADOPT: card-sort filter and help labels with real FUTO students before locking them.

### R21 Wise help and pricing pages (grade U)
URL: https://wise.com/help
Evidence: search returned nothing about Wise content design.
Informs: opportunity detail ("cost to apply"), footer. Hypothesis only: itemised fee breakdowns in plain language. Verify before citing.

### R22 Linear changelog (grade S)
URL: https://linear.app/changelog
Evidence: commentary pages describe a clean timeline, categorised and labelled entries, a custom image per entry.
Informs: email digest, "Recently added", admin audit view.
- ADAPT: a dated vertical timeline with small text labels. For Grantbase: date plus type label on "Recently added".
- AVOID: a custom illustration per entry (page weight, effort).

### R23 Stripe docs and changelog (grade S for changelog, U for docs layout)
URL: https://docs.stripe.com , https://docs.stripe.com/changelog
Evidence: commentary says each API changelog entry uses the same five sections (description, old behaviour, new behaviour, migration steps, affected endpoints). No result described the docs layout.
Informs: opportunity detail structure, evidence quotes.
- ADAPT: a fixed, repeated section order on every listing (facts, what you get, who can apply, cost, evidence). Matches S3.
- U: persistent left-nav and TOC; unverified, and would not fit 360 px. Do not adopt.

### R24 Are.na (grade S, low reliability)
URL: https://www.are.na
Evidence: only a generated third-party description: bare grey and orange, one Helvetica-class sans, hairline borders. Not the product itself.
Informs: creative direction (restraint), personal workspace.
- ADAPT (mood only): hairline-bordered, text-first boards for Saved. Do not copy the orange.

### R25 Readwise and Readwise Reader (grade U)
URL: https://readwise.io
Evidence: none obtained.
Informs: personal workspace, email digest. Hypothesis: a daily review email and an inbox / later / archive triage model. Verify. If true, Saved could gain Saved / Applied / Skipped states (PROPOSAL).

### R26 Paystack website (grade U)
URL: https://paystack.com
Evidence: none obtained; no successful search for it.
Informs: landing, trust, footer. Hypothesis only: a Nigerian-built product with a clear value statement, trust signals and sober colour. Verify. Relevant as a reference for how a local brand earns trust with Nigerian users.

### R27 Jumia PWA case study and engineering write-up (grade S)
URL: https://web.dev/case-studies/jumia , https://tech.jumia.com/a-journey-to-progressive-web-apps/
Evidence: web.dev: Jumia Travel's PWA used 80% less data than the native app and 25x less storage; PWA traffic exceeded the native app's by more than 12x; bounce rate fell 50%. Jumia's write-up: the first PWA prototype was slower than the existing mobile site until the app shell was slimmed. It also says 75% of mobile connections in its market were 2G (2016-era figure).
Informs: whole-site performance, listing cards, personal workspace.
- ADOPT: a slim shell beats a clever one. Supports the 150 KB budget.
- ADAPT: an installable PWA or offline Saved list later (PROPOSAL; out of scope for first release).
- AVOID: treating 2016 connectivity stats as current. Re-measure with FUTO students.

### R28 Konga (grade U)
URL: https://www.konga.com
Evidence: none obtained.
Informs: listing cards, advertising. Hypothesis only: dense e-commerce cards, discount badges and many promo banners. Verify. Likely a negative reference for banner density.

### R29 Google News Lite mode and later data-saving changes (grade S)
URL: https://www.blog.google/topics/journalism-news/introducing-google-news-lite-mode/
Evidence: 2016 lite mode for slow networks, starting in India; later changes in the main app: no video autoplay, text-first previews, compressed images, GIFs and images loaded on tap.
Informs: whole-site performance, listing cards, hero imagery.
- ADOPT: text-first cards, images only on demand, no autoplay. Matches "no carousels or auto-playing motion".
- ADAPT: a one-line data-saver statement in the footer or about page as a trust signal (PROPOSAL copy).

### R30 BBC News (grade S, negative finding)
URL: https://www.bbc.com/news
Evidence: one undated personal blog said there is no BBC text-only or low-graphics news site; it listed other text-only options (CNN Lite, 68k News). Unverified and possibly out of date.
Informs: footer, whole-site performance.
- AVOID relying on BBC as a low-data pattern. Check any text-only news site still exists before citing it.

### R31 Opera News Lite (grade S, headline only)
URL: https://blogs.opera.com/mobile/2020/03/introducing-opera-news-lite/
Evidence: result title only: Opera News Lite exists as a lite app (2020). Contents not seen.
Informs: whole-site performance, email digest. Hypothesis: a widely used lite product on low-end Android; worth testing for card density and data use.

### R32 GOV.UK pattern pairing for the interstitial: Check answers with Details (grade S, thin)
URL: https://design-system.service.gov.uk/patterns/check-answers
Evidence: as R19.
Informs: interstitial (S4).
- ADAPT: the interstitial as a single-purpose page: one H1, one reason, one action, one way back.

---

## Pattern decisions that survive the evidence gap

These recur across several grade-S references and match existing constraints, so they carry low risk even before visual verification:

1. Open by default, closed one deliberate step away (R03, R08, R10).
2. Filter state in the URL (R08; already in docs/05).
3. Status banner above the H1, not a toast (R16).
4. Native disclosure for optional detail (R18).
5. A fixed section order on every detail page (R23).
6. Plain, idiom-free copy (R20).
7. Say "we can't tell" instead of guessing; no match percentages (R13).
8. Text-first cards, images on demand (R27, R29).
9. Category pages with real URLs (R01, R02): the biggest structural gap in docs/05.

## Legacy taste input (not a decision)

`legacy/resource-hub/style.css` uses Playfair Display (headings) and DM Sans (body); navy `#0b1d44`, `#1a3270`, `#254a9e`; gold `#f0a500`, `#ffbb33`; cream `#fdf7e8`, `#f5ecce`; ink `#1a1a2e`; border `#ddd0aa`; and WhatsApp green `#25d366`. It reads as a navy-and-gold, serif-forward editorial look. This records the founder's earlier taste only. Constraints to flag if any of it is carried over: two web font families would breach the "one family" rule in docs/11; Playfair is heavy against the 40 KB font budget; gold on cream will likely fail 4.5:1 for text.
