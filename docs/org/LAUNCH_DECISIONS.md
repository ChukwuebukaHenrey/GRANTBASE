# Grantbase owner decisions

**Staging review, 20 December 2026.** Users can submit opportunities, sync calendars, report listings, send enquiries and opt in to deadline reminders. Daily and weekly digests require explicit confirmation. Other queued email types remain paused. Keep production separate.

## What can be approved now

1. **Review two corrections** in a signed-in administrator account. Open [Femi Bewaji](https://grantbase-staging.pages.dev/admin?cycle=f7c7e79c-65f9-443e-8db5-3607fd6b8d21) and compare with the [foundation’s deadline](https://femibewajifoundation.org/programs/undergraduate). The proposed date is 8 January 2027, with no time or reminder. Open [Hansen](https://grantbase-staging.pages.dev/admin?cycle=b44a1dae-e64e-4c09-a1da-f9da4dd882ea) and compare with the [FAQ](https://hansenleadershipinstitute.org/faq/). Costs after selection leave the application charge unconfirmed. Check the six review items and choose **Publish changes** only when satisfied. Both previous versions stay public until then.

## Email controls

The [staging runbook](../14-staging-handoff.md#enable-only-deadline-reminders) covers the reminder switch and rollback. Keep these two values distinct and private when rotating them.

| Secret | Where the same value belongs |
|---|---|
| `UNSUBSCRIBE_SECRET` | [Supabase Edge Function secrets](https://supabase.com/dashboard/project/gucafmihsysrqftdeico/functions/secrets) and [Cloudflare staging Worker settings](https://dash.cloudflare.com/?to=/:account/workers/services/view/grantbase-edge-staging/production/settings) under Variables and Secrets |
| `EMAIL_WEBHOOK_SECRET` | The same staging Worker and the authenticated header in [Brevo transactional webhooks](https://app.brevo.com/app-store/webhooks) for `https://grantbase-staging.pages.dev/webhooks/email` |

The staging Worker is named **grantbase-edge-staging**. The one-time sender check reached the connected inbox. The scheduled queue was empty at activation. Daily delivery runs at 07:00 Lagos time on days with qualifying new listings. Thursday delivery stays weekly. The failure monitor runs at 15-minute intervals. Delivery uses the staging dispatcher, so a Supabase outage may delay the email until recovery.

## Editorial queue

Start at [Daily approvals](https://grantbase-staging.pages.dev/admin?queue=daily). On 20 December the catalogue had 27 published listings and five drafts. At least 33 more active opportunities are needed for the 60-listing launch minimum. The [published view](https://grantbase-staging.pages.dev/admin?queue=published) and [drafts](https://grantbase-staging.pages.dev/admin?queue=draft) remain available. Opening any queue leaves approval checkboxes untouched.

- Verify the stated OIST internship fee, the conditions for Awesome Foundation and Digital Literacy for All, and current availability and applicant eligibility for HerTechTrail and Microsoft for Startups. Keep drafts unpublished until the official evidence supports them.
- NextGen STEM has conflicting event dates. Confirm the current edition, registration and Nigerian eligibility before creating a listing. Devpost only permits [manual entries under specific conditions](../research/ACQUISITION.md#devpost-manual-entries).
- Nine live registrations need weekly rechecks. Daily approvals flags them 48 hours before expiry. Save current official evidence for each before republishing. The first checks are due for Femi Bewaji and 3MTT on 26 December.
- Check the [service status](https://grantbase-staging-watchdog.chukwuebukahlove.workers.dev/health) and follow the [operations guide](../staging-operations.md) if it is degraded. Staging sends signed failure and recovery alerts to the verified owner inbox. Encrypted application copies also live in a separate Cloudflare KV namespace. Keep the snapshot recovery key in an independent password manager.

## Paid opportunities and sponsorship

[Payments to applicants](https://grantbase-staging.pages.dev/discover?paid=1), [application fees](https://grantbase-staging.pages.dev/discover?fee=1) and [sponsored placements](https://grantbase-staging.pages.dev/discover?placements=1) are separate filters. Use an official payment quote to record a stipend, grant or prize. A free account or fee waiver cannot qualify by itself. Paid placements require a separate approved campaign. [Sponsorship enquiries](https://grantbase-staging.pages.dev/advertise) do not collect payments or guarantee publication.

## Before a public launch

- Choose the domain, legal operator and working support and privacy inboxes. Connect a separate production project only after approving hosting and email costs. Have Nigerian counsel review the [four policy drafts](../legal/README.md).
- Reserve a test window and an isolated recovery environment. Verify hosted authentication and application-link capacity, restore a hosted backup, test a phone alert and complete [manual launch checks](../10-testing.md). Use a Paystack sandbox for the replay check. Live payments are a later release.
- Review the [release protocol](STAGING_RELEASE.md) and [staging runbook](../14-staging-handoff.md) before switching production traffic. The local load test covers the database only.
