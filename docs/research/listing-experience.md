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

## Removing public source excerpts

Prediction before changing the evidence format. The 38 remaining reviewed versions can keep exactly the same audience, instructions and fee warnings when the database returns a hash in place of every excerpt. Verify each existing fingerprint against its original record first. Reject new evidence that is reordered, mismatched, blank, malformed or missing. Fail if any original and redacted page pair yields different guides, fee decisions or citation counts. Inconclusive redacted fee evidence must require review.

After the Y Combinator hold, the old and new exports both produced 38 guides with the same 38 audiences, 127 numbered actions and nine fee reviews. Testing used the anonymous projection from migration 0042 in an isolated PostgreSQL database. Each of the 308 individual hash changes invalidated its guide. The scorecard flagged the same 21 of 144 citation groups in both formats. All concern unconfirmed fees, none shown as free. The active guide for the held Y Combinator version was removed.

On a local build of that projection, Chromium at 360 × 800 displayed all 38 audiences, all 127 actions and the nine fee warnings. Three separate intake examples with paid, unknown and free application costs retained working checklists at 360 and 1320 pixels. The payment filter returned the same 10 opportunities as the former catalogue on the original input. Release order matters because payment classification of the older records now uses the database’s public hashes.

## A missed rebuild

With the 4323739 fixture built at 30 December 22:00 UTC and viewed 1 January 01:00 UTC, two deadlines and one recheck had passed. With scripts disabled, Home showed two stale cards and Discover showed all three. With scripts enabled, Discover corrected 11 to 8 open but Home kept an incorrect category total and an empty spotlight. Prediction before editing. Filtering the HTML against the edge’s current directory should remove all three before scripts run. Reject a change if a visible total or spotlight is stale, a supported page loses access to an active row after pagination shifts, or untrusted text can appear as markup.

The repeat used an isolated Astro build with 28 fixture rows and Cloudflare’s local workerd runtime. Two deadlines and one recheck elapsed. With JavaScript disabled and with JavaScript enabled on a phone clock still set before expiry, Chromium found 25 distinct rows in order over pages of 24 and 1. Both runs preserved the Next link, omitted the expired spotlight and removed the internship tile once no internships remained. This checks the HTML against a supplied set of current records, with no network request to a live service.
