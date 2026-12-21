# GrantBase staging QA • 20 December 2026

See [21 December results](STAGING_CHECKS_21_DEC.md) for the latest delivery and recovery checks.

**Staging only. Public launch remains open.** Compare this review with the [launch criteria](../CANONICAL_SPEC.md#83-release-1--mvp-launch-futoowerri), the [manual test plan](../10-testing.md) and the [load report](LOAD_TEST_EVIDENCE.md).

## Catalogue and source collection

- The [public catalogue](https://grantbase-staging.pages.dev/discover) and database both report 63 unique listings after [four new courses and one withdrawal](../research/TRAINING_REVIEW.md). All have a verified organiser and active primary source. Eligibility remains partial for matching. Nigerian applicants can apply subject to each programme’s study, age, location and other conditions. No individual eligibility guarantee is implied.
- All 63 hosted detail pages matched their approved hashes, version numbers, programme names, deadlines, organiser URLs and fee flags. The site, resolver and email destinations agree on 50 direct application links and 13 listings that first show the organiser’s fee and application details. Two listings have confirmed charges. The other 11 are subject to the conservative fee wording check.
- The public index and sitemap both include 63 listings. All three Discover pages returned HTTP 200. A cached copy of the withdrawn listing prompted a temporary redirect to Discover. All four tested URL variants now reach Discover. This checks the public shell of signed-in routes. It does not establish account access.
- The new Microsoft for Beginners, GitHub Skills and CNCF LFX Mentorship importers returned six, one and one initial leads respectively. Of the eight leads, four were published and four held. Of [33 organiser pages](../research/ORGANISER_LINKS.md), nine now have automated link checks only. The [daily queue](https://grantbase-staging.pages.dev/admin?queue=daily) is the next step for editors. Automation never grants publication. The 23 undated registrations require a fresh manual review within seven days of the last check.

## Manual launch checks

| Check | Evidence this sprint | Remaining verification |
|---|---|---|
| 1. Sign in | A real Gmail code opened the authorised staging admin session and sign-out completed. Six- and eight-digit entry covered in the browser suite. | Use a new account on a physical phone. Check the Gmail code flow and compatibility link independently. Review link tracking on authentication email. |
| 2. Adult declaration | The staging database returned GB001 without consent. The browser test prevents requesting the code. The regression requires this exact error. | Check the hosted form and sign-up API together on the phone. |
| 3. Reminder | The hosted database queued one reminder after two planning passes and cancelled it when consent was withdrawn. | Confirm the scheduled message in a dedicated inbox. |
| 4. Correction | Two real corrections appeared on staging. A fictional correction preview arrived in the staging owner’s Gmail. | Use a saved test listing to check receipt of the correction. |
| 5. Withdrawal | The withdrawn Sony application link returned HTTP 410 on staging without a redirect. A fictional withdrawal preview reached the staging owner’s Gmail. | Verify delivery of the notice using a disposable listing and a consenting test subscriber. |
| 6. Quarantine | Automated database checks cover two network reports. The hosted Worker rejected a report with a missing challenge token with HTTP 403. | Submit two scam reports on a test listing from distinct networks on the same UTC day. Do not file test reports on real organisers. |
| 7. Digests | Staging database checks passed for both frequencies, confirmation replay and unsubscribe. Brevo accepted four drop-mode sandbox requests. | A weekly test and link unsubscribe were confirmed. Verify scheduled daily and weekly issues and use Gmail’s unsubscribe header. |
| 8. Payment | Local webhook replay tests passed without spending money. | Run Paystack test mode before enabling any paid campaign. |
| 9. Browser performance | The local 63-listing mobile build scored 100 for performance and accessibility on Home, Discover and KAUST after fixing the paused digest notice. | Repeat Lighthouse against the deployed host on an accessible network. |
| 10. Delete account | Staging database testing verified an active calendar event, rotation, deletion of the synthetic member and saves, and an empty result for the previously active token. | Passed on staging. The same private, uncached calendar URL served one event before deletion and an empty calendar afterwards. No test user, save or token remained. |

Synthetic database checks ran in rolled-back subtransactions. No synthetic account or mail job survived. The signed-in account heading now retains text contrast throughout the entrance motion. The original strict CI audit caught contrast of 4.21:1 at two widths. After the change, the minimum measured in Chromium was 6.03:1 in light mode and 11.37:1 in dark mode across 320, 360 and 1280 pixels. All 39 focused account checks and the three dark-mode account scans passed locally.

The earlier 60-listing build passed 276 unit checks and 159 focused browser checks, including the fee review flow. The route review covered 79 paths across three viewport sizes. The local encrypted restore test passed. An independent recovery drill with an actual off-site archive and its escrowed key remains open. See [owner decisions](LAUNCH_DECISIONS.md) for legal, domain and hosting decisions.

## Discovery and mobile checks

The local browser run used a copy of all 63 public staging records. At widths of 320, 390, 768 and 1280 pixels, all 284 checks passed with no horizontal overflow or script errors. The run covered every detail page, seven searches and a report draft with the external widget offline. No test report was sent against an organiser. Fourteen additional mobile accessibility scans covered light and dark modes on Home, Discover, the expanded report and all four new courses. No automated WCAG violations were reported. A physical phone still needs to complete the live Turnstile challenge on a disposable listing.

In this snapshot, both “scholaships” and “scholarships” returned 17 matches, including one training scholarship. “Scholarships for Nigerian undergraduates” returned Femi Bewaji and Stipendium Hungaricum. “Funding for school” returned 12 tuition-related results. Search relevance does not establish an individual applicant’s eligibility.
