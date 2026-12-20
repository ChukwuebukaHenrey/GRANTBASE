# Grantbase owner decisions

**Staging review, 20 December 2026.** Users can submit opportunities, sync calendars, report listings, send enquiries and opt in to deadline reminders. Weekly digests and other queued email types remain paused. Keep production separate.

## What can be approved now

1. **Review two corrections** in a signed-in administrator account. Open [Femi Bewaji](https://grantbase-staging.pages.dev/admin?cycle=f7c7e79c-65f9-443e-8db5-3607fd6b8d21) and compare with the [foundation’s deadline](https://femibewajifoundation.org/programs/undergraduate). The proposed date is 8 January 2027, with no time or reminder. Open [Hansen](https://grantbase-staging.pages.dev/admin?cycle=b44a1dae-e64e-4c09-a1da-f9da4dd882ea) and compare with the [FAQ](https://hansenleadershipinstitute.org/faq/). Costs after selection leave the application charge unconfirmed. Check the six review items and choose **Publish changes** only when satisfied. Both previous versions stay public until then.

## Email controls

The [staging runbook](../14-staging-handoff.md#enable-only-deadline-reminders) covers the reminder switch and rollback. Keep these two values distinct and private when rotating them.

| Secret | Where the same value belongs |
|---|---|
| `UNSUBSCRIBE_SECRET` | [Supabase Edge Function secrets](https://supabase.com/dashboard/project/gucafmihsysrqftdeico/functions/secrets) and [Cloudflare staging Worker settings](https://dash.cloudflare.com/?to=/:account/workers/services/view/grantbase-edge-staging/production/settings) under Variables and Secrets |
| `EMAIL_WEBHOOK_SECRET` | The same staging Worker and the authenticated header in [Brevo transactional webhooks](https://app.brevo.com/app-store/webhooks) for `https://grantbase-staging.pages.dev/webhooks/email` |

The staging Worker is named **grantbase-edge-staging**. The one-time sender check reached the connected inbox. The scheduled queue was empty at activation. Before enabling other email types, verify digest confirmation and one-click unsubscribe, then review pending recipients again.

## Editorial queue

Open [Catalogue review](https://grantbase-staging.pages.dev/admin?queue=catalogue) to search all 24 unpublished listings together. The separate [Drafts](https://grantbase-staging.pages.dev/admin?queue=draft) and [In review](https://grantbase-staging.pages.dev/admin?queue=in_review) queues show 21 and three respectively. [Published](https://grantbase-staging.pages.dev/admin?queue=published) is for administrators reviewing the eight live listings and their corrections. Opening a link leaves every review checkbox untouched.

Check the official page, applicability to Nigerian students, cost and verified domain for each organiser. A domain confirmation applies to every listing from that organisation. Review the preview before publication. The release target is 60–100 relevant active opportunities. The drafts have 162 supporting excerpts and the three hackathons in review have another 34. Even if all 24 qualify, 28 more active listings are needed for the minimum.

- Start with [the Stipendium Hungaricum draft](https://grantbase-staging.pages.dev/admin?cycle=c6e827a3-b4b9-4cbb-b65c-edc57f7f1b1c&queue=draft). Check the [ministry notice](https://education.gov.ng/stipendium-hungaricum-scholarship-2027-2028-academic-year/). Nigerian documents are due on 28 December 2026 before the separate online deadline. For Gates Cambridge, only include courses with the January deadline.
- From **In review**, open [Checkpoint 01](https://grantbase-staging.pages.dev/admin?cycle=a52537fc-6d1f-4ffe-b7e8-8d7c7da6c12e&queue=in_review), [Syntax Hacks](https://grantbase-staging.pages.dev/admin?cycle=1dfa6228-72d3-41b5-bbe4-bf39031503d4&queue=in_review) and [Cosmo Hacks](https://grantbase-staging.pages.dev/admin?cycle=9b461a15-dfcd-4b32-a3c1-ebed899a8482&queue=in_review). Checkpoint registration closes on 8 January at 13:00 WAT and submissions close two days later. Review its parent-domain evidence and age limit. Syntax Hacks has a student requirement and no confirmed cash prizes. Cosmo entrants must state their division at the start of their demo video.
- Six drafts have dates and four accept applications on a rolling basis. For the eleven **Open when checked** drafts, recheck the official page and save a new current registration quote if the existing one is over 24 hours old. Recheck every seven days after publishing.
- Review OIST’s stated ¥5,000 charge and the unspecified costs for NITDA and Awesome Foundation. Check the secondary source domains for GitHub, Microsoft and Stipendium. Avoid an unconditional free label when only an account is free.
- Hold Azure for Students, IsDB, Twente, the Student Venture Capital Grant and IBM SkillsBuild while regional eligibility, dates or actual application access remain unclear. Devpost allows manual entries under [specific conditions](../research/ACQUISITION.md#devpost-manual-entries). Only enable additional feeds within documented permission.

## Before a public launch

- Choose the domain, legal operator and working support and privacy inboxes. Connect a separate production project only after approving hosting and email costs. Have Nigerian counsel review the [four policy drafts](../legal/README.md).
- Reserve a test window and an isolated recovery environment. Verify hosted authentication and application-link capacity, restore a hosted backup, test a phone alert and complete [manual launch checks](../10-testing.md). Use a Paystack sandbox for the replay check. Live payments are a later release.
- Review the [release protocol](STAGING_RELEASE.md) and [staging runbook](../14-staging-handoff.md) before switching production traffic. The local load test covers the database only.
