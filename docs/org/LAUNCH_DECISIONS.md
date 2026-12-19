# Grantbase owner decisions

**Staging review, 19 December 2026.** Keep production separate. Users can submit opportunities and sync calendars. Regular mail, reports and enquiries remain paused.

## What can be approved now

1. **Review two corrections** in a signed-in administrator account. Open [Femi Bewaji](https://grantbase-staging.pages.dev/admin?cycle=f7c7e79c-65f9-443e-8db5-3607fd6b8d21) and compare with the [foundation’s deadline](https://femibewajifoundation.org/programs/undergraduate). The proposed date is 8 January 2027, with no time or reminder. Open [Hansen](https://grantbase-staging.pages.dev/admin?cycle=b44a1dae-e64e-4c09-a1da-f9da4dd882ea) and compare with the [FAQ](https://hansenleadershipinstitute.org/faq/). Costs after selection leave the application charge unconfirmed. Check the six review items and choose **Publish changes** only when satisfied. Both previous versions stay public until then.
2. **Check two public forms** with the private sample links in chat. Complete Turnstile once on each, then send the prefilled enquiry and non-scam report. The release team can match the two QA rows, clean them up, retire the sample selector and verify the normal forms before rollout.
3. **Connect email controls** with two different random values generated in a password manager. Store each pair as secrets. Keep the values out of chat and source control.

| Secret | Where the same value belongs |
|---|---|
| `UNSUBSCRIBE_SECRET` | [Supabase Edge Function secrets](https://supabase.com/dashboard/project/gucafmihsysrqftdeico/functions/secrets) and [Cloudflare staging Worker settings](https://dash.cloudflare.com/?to=/:account/workers/services/view/grantbase-edge-staging/production/settings) under Variables and Secrets |
| `EMAIL_WEBHOOK_SECRET` | The same staging Worker and the Bearer authentication token in [Brevo transactional webhooks](https://app.brevo.com/smtp/webhooks) for `https://grantbase-staging.pages.dev/webhooks/email` |

The staging Worker is named **grantbase-edge-staging**. Leave regular mail off until reminders, consent changes, one-click unsubscribe, bounce suppression and pending recipients have all been checked. The previous approved inbox test was one message.

## Editorial queue

Open [Admin](https://grantbase-staging.pages.dev/admin) and choose **Drafts**. Check the official page, applicability to Nigerian students, cost and verified domain for each organiser. A domain confirmation applies to every listing from that organisation. Review the preview before publication. The release target is 60–100 relevant active opportunities. Eight are public and 21 drafts have 162 supporting excerpts. Even if every draft qualifies, 31 more are needed for the minimum.

- Start with [Stipendium Hungaricum](https://education.gov.ng/stipendium-hungaricum-scholarship-2027-2028-academic-year/). Nigerian documents are due on 28 December 2026 before the separate online deadline. For Gates Cambridge, only include courses with the January deadline.
- Six drafts have dates and four accept applications on a rolling basis. For the eleven **Open when checked** drafts, recheck the official page and save a new current registration quote if the existing one is over 24 hours old. Recheck every seven days after publishing.
- Review OIST’s stated ¥5,000 charge and the unspecified costs for NITDA and Awesome Foundation. Check the secondary source domains for GitHub, Microsoft and Stipendium. Avoid an unconditional free label when only an account is free.
- Hold Azure for Students, IsDB, Twente, the Student Venture Capital Grant and IBM SkillsBuild while regional eligibility, dates or actual application access remain unclear. Devpost declined automation. Only enable additional feeds within documented permission.

## Before a public launch

- Choose the domain, legal operator and working support and privacy inboxes. Connect a separate production project only after approving hosting and email costs. Have Nigerian counsel review the [four policy drafts](../legal/README.md).
- Reserve a test window and an isolated recovery environment. Verify hosted authentication and application-link capacity, restore a hosted backup, test a phone alert and complete [manual launch checks](../10-testing.md). Use a Paystack sandbox for the replay check. Live payments are a later release.
- Review the [release protocol](STAGING_RELEASE.md) and [staging runbook](../14-staging-handoff.md) before switching production traffic. The local load test covers the database only.
