# Reading a GrantBase listing on a phone

30 December 2026. Staging projection of 39 published cycles rendered locally with the PR #22 template. Chromium at 360 × 800, no scrolling, browser network restricted to the local build. The fixed action bar was visible on 39 pages. The labelled “Who can apply” fact was below that bar on all 39, even when the summary mentioned eligibility. The deadline line was visible on 31 and the other 8 showed a rolling badge. The requirements and evidence sections rendered 446 quotation elements, including duplicates. All 130 application actions were available lower down.

## Predictions before editing

1. A short original eligibility summary tied to the current version’s evidence will fit with the deadline and the correct action on all 39 pages. Fail if any wraps under the bar, shows stale evidence, replaces a fee review with direct application or invents a deadline.
2. Field references, dates and links can replace repeated public excerpts without losing any action or reversing the fee warning. Fail if a quoted source passage remains in the rendered reference list, a paid page leaks an unapproved link, an uncertain charge is presented as free, or a guide loses a step.
3. The checklist can show costs, deadline and a route back to the official handoff without adding a script or losing keyboard, no-script and mobile behaviour. Fail on an accessibility regression, overflow or broken local progress.
4. An informational verification page can teach students to verify a deadline without featuring a potentially stale opportunity. Test that the instructions survive and neither a quote nor a listing link remains.
5. An already-open tab should stop offering the listing, fee links and actions when the deadline passes. Test a simulated clock crossing the exact deadline without reload and check the available navigation.
6. The old measurement requires a direct Apply link through /go. The local render contained 30 organiser handoffs and 9 fee reviews, so none qualified. Count activation of the primary official link once, preserving the separate application tracker. Fail if in-page fee review, evidence, internal navigation or requests under a privacy opt-out increment the count.

## Results on the same 39-cycle snapshot

Chromium measured element bounds after the fonts loaded. The deadline or rolling status and labelled audience fit above the action bar on all 39 pages. Every primary action fit inside the viewport. No page scrolled horizontally. The requirements and reference sections contained zero quotation elements. All 130 numbered actions remained available. Evidence indexes for the new audience text must match eligibility fields on the exact reviewed version. A change to the evidence, version or destination invalidates the guide.

A separate reviewer checked all 39 at phone width in dark mode and without JavaScript, plus 39 desktop pages. All passed visibility and hit tests. The local release verifier accepted 39 pages and three simulated Telegram intake pages with paid, free and unknown fees. Removing the summary, eligibility, deadline or application steps made verification fail on all 12 altered intake pages. A Playwright clock test crossed a deadline without a reload and confirmed that the guide, actions and references disappear.

The admin dashboard showed seven local test days with 2,121 views, 791 detail opens and 140 Apply clicks at 360 × 800 and 1280 × 800. Both passed automated accessibility checks. An independent check counted one event for each real user activation of an organiser or reviewed fee link, none for cancelled or scripted clicks, changed destinations or Do Not Track. The historical gap cannot be reconstructed. These checks used local builds and isolated request handlers. They do not demonstrate live traffic, legal clearance or current availability.
