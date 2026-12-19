# Grantbase opportunity sourcing

Reviewed 19 December 2026. The [source inventory](SOURCES_LANDSCAPE.md) covers the wider pipeline. This is the order for editorial work.

| Priority | Channel | Next action |
|---|---|---|
| 1 | [Hack Club Hackathons](https://hackathons.hackclub.com/) | Use the [public API](https://hackathons.hackclub.com/data/) on demand. Open **Editor console → Hackathons → Start listing draft** or run `node scripts/hack-club-leads.ts`. The staging route checks staff access and caches public results for six hours. Keep the linked credit wherever these results appear. |
| 2 | [Federal Scholarship Board](https://education.gov.ng/fme-programmes/federal-scholarship-board/) | Check the official notices by hand. Ask info@education.gov.ng to approve [the Ministry feed](https://education.gov.ng/feed/) or provide scholarship-only RSS. Two of ten recent items related to scholarships. |
| 3 | [PTDF](https://ptdf.gov.ng/contact) | Check [scholarship news](https://scholarship.ptdf.gov.ng/news/) manually. Ask info@ptdf.gov.ng for an approved bulletin or feed. Leave the application portal alone. |
| 4 | [MLH](https://www.mlh.com/contact) and [Devpost](https://info.devpost.com/legal/devpost/terms-of-service) | Request a licensed feed for events open to Nigerians from hi@mlh.io and support@devpost.com. [MLH terms](https://www.mlh.com/terms) restrict republication. Devpost restricts automated extraction. Keep both off the collector. |
| 5 | [MySchoolGist](https://myschoolgist.com/contact-us/), [Opportunities for Africans](https://www.opportunitiesforafricans.com/contact-us/) and [Opportunity Desk](https://opportunitydesk.org/) | Ask admin@myschoolgist.com for a scholarship feed. The other two have already been contacted. Check for replies before any follow-up. Verify every lead with its organiser. |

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
