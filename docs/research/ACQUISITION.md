# Grantbase opportunity sourcing

Gmail checked 20 December 2026. On 19 December we sent requests to seven organisations. One replied and six are still pending. The [source inventory](SOURCES_LANDSCAPE.md) covers the wider pipeline. Check Sent, replies and delivery failures before contacting a publisher again. A pending request grants no permission to automate.

| Priority | Channel | Next action |
|---|---|---|
| 1 | [Hack Club Hackathons](https://hackathons.hackclub.com/) | The [public API](https://hackathons.hackclub.com/data/) supplies a daily staging snapshot at 06:15 WAT. An admin can open **Editor console → Hackathons** to review leads. Keep the linked credit. A snapshot older than 26 hours triggers the on-demand fallback. |
| 2 | [Federal Scholarship Board](https://education.gov.ng/fme-programmes/federal-scholarship-board/) | Awaiting info@education.gov.ng on [the Ministry feed](https://education.gov.ng/feed/) or scholarship-only RSS. Check official notices by hand. |
| 3 | [PTDF](https://ptdf.gov.ng/contact) | Awaiting info@ptdf.gov.ng on a bulletin or feed. Read [scholarship news](https://scholarship.ptdf.gov.ng/news/) manually. Leave the application portal alone. |
| 4 | [Devpost](https://info.devpost.com/legal/devpost/terms-of-service) | Support confirmed manual entries only. Follow the rules below. Close the feed request. |
| 5 | [Major League Hacking](https://www.mlh.com/contact) | Awaiting hi@mlh.io. Keep automated collection off. [MLH terms](https://www.mlh.com/terms) restrict republication. |
| 6 | [MySchoolGist](https://myschoolgist.com/contact-us/) | Awaiting admin@myschoolgist.com on a scholarship feed. Verify leads with the organiser. |
| 7 | [Opportunity Desk](https://opportunitydesk.org/contact/) | Awaiting info@opportunitydesk.org on RSS permission. |
| 8 | [Opportunities for Africans](https://www.opportunitiesforafricans.com/contact-us/) | The website-domain address bounced. Two identical requests went to opportunitiesforafricans@gmail.com. Await a reply and avoid another resend. |

## Devpost manual entries

Devpost support confirmed on 19 December that it offers no public listing API, feed or partnership. Never poll, scrape, crawl, preview or run automated link checks against Devpost. This includes event subdomains.

1. A person reads the event and writes an original entry by hand. Link to the official event page. Avoid copied text, branding and any suggestion of affiliation.
2. For Grantbase review, use a separate verified organiser page to support eligibility, costs, application access and dates. Keep Devpost out of the evidence quotes and organiser domain fields.
3. Hold the entry if the organiser evidence is missing or the published listing cannot include the official event link. A lead from another service does not change the publisher’s conditions.

## First editorial checks

- **28 December 2026** is the [Nigerian document deadline](https://education.gov.ng/stipendium-hungaricum-scholarship-2027-2028-academic-year/) for Stipendium Hungaricum. No hour is stated. Show this first. The [Hungarian programme](https://stipendiumhungaricum.hu/news/apply-for-the-2027-2028-stipendium-hungaricum-scholarship-programme/) separately closes [online applications](https://apply.stipendiumhungaricum.hu/) on 15 January 2027 at 14:00 WAT. Flag travel and meal costs.
- **[Syntax Hacks](https://www.syntaxhacks.org/)** accepts online student registrations until 17 January 2027 at 23:00 WAT. Verify Devpost exceptions before confirming eligibility for Nigerians.
- **[Cosmo Hacks](https://www.cosmohacks.com/)** has conflicting dates. Confirm the organiser’s registration deadline and restricted prizes. **[Checkpoint 01](https://one.checkpointhacks.org/)** limits participation to ages 13–18. Check country rules and cutoff. Grantbase accounts require age 18+. Exclude [NextGen STEM](https://www.nextgenstem.xyz/) because its organiser shows a past event.
- **[Global Hack Week](https://ghw.mlh.com/events/beginners-week2)** lists event dates. If registration is still open and no cutoff is confirmed, use “Open when checked”, recheck within seven days and suppress deadline reminders.

The four virtual hackathon leads came from [Hack Club Hackathons](https://hackathons.hackclub.com/). Event dates alone never establish registration cutoffs.

## Enable an approved feed

1. Log the publisher’s response, exact URL, allowed fields, frequency, retention, credit and commercial-use conditions. Leave unanswered requests on manual review.
2. Follow the [collector setup](../13-sources.md). Add the exact final HTTPS RSS or Atom URL to the staging Worker’s `SOURCE_FEED_URLS`, one per line. Use the restricted collector account. Approve that same URL and permission basis under **Editor console → Source feeds**. JSON APIs need a dedicated adapter.
3. After the daily run, inspect **Collected leads**. Match source ID and canonical URL, check for duplicate opportunities and dismiss stale items. Accepting a lead only opens the drafting workflow.
4. Confirm the official application link, eligibility for Nigerians, age, cost, deadline and time zone. Attach primary evidence, write an original summary and run the review checklist. Publish only after editorial approval. Disable a feed if its terms or URL change until reassessed.
