# Grantbase owner decisions

**Staging review, 20 December 2026.** Users can submit opportunities, sync calendars, report listings, send enquiries and opt in to deadline reminders. Daily and weekly digests require explicit confirmation. Other queued email types remain paused. Keep production separate.

## 20 December staging release

The [catalogue](https://grantbase-staging.pages.dev/discover) grew from 27 to 63 distinct active listings. The initial 33 additions and two corrections were followed by [four published courses and one withdrawal](../research/TRAINING_REVIEW.md). Each of the 63 has a verified organiser and an active primary source. Applicants should still check programme-specific requirements. The catalogue includes 16 scholarships, 17 training programmes, eight grants and five competitions.

- [Femi Bewaji](https://grantbase-staging.pages.dev/p/femi-bewaji-undergraduate-scholarship) now shows 8 January 2027. The foundation gives no closing time, so timed reminders stay off.
- [Hansen](https://grantbase-staging.pages.dev/p/hansen-leadership-institute) separates passport and spending costs after selection from the unconfirmed application charge.
- [Bridport](https://grantbase-staging.pages.dev/p/bridport-prize-short-story) charges £15 per entry. [Radboud](https://grantbase-staging.pages.dev/p/radboud-international-masters-scholarship) normally charges €100 for admission with a non-Dutch diploma. Review exemption rules on the university site. Organisers process application costs directly.

## Email controls

The [staging runbook](../14-staging-handoff.md#enable-only-deadline-reminders) covers the reminder switch and rollback. Keep these two values distinct and private when rotating them.

| Secret | Where the same value belongs |
|---|---|
| `UNSUBSCRIBE_SECRET` | [Supabase Edge Function secrets](https://supabase.com/dashboard/project/gucafmihsysrqftdeico/functions/secrets) and [Cloudflare staging Worker settings](https://dash.cloudflare.com/?to=/:account/workers/services/view/grantbase-edge-staging/production/settings) under Variables and Secrets |
| `EMAIL_WEBHOOK_SECRET` | The same staging Worker and the authenticated header in [Brevo transactional webhooks](https://app.brevo.com/app-store/webhooks) for `https://grantbase-staging.pages.dev/webhooks/email` |

The staging Worker is named **grantbase-edge-staging**. The one-time sender check reached the connected inbox. The scheduled queue was empty at activation. Daily delivery runs at 07:00 Lagos time on days with qualifying new listings. Thursday delivery stays weekly. The failure monitor runs at 15-minute intervals. Delivery uses the staging dispatcher, so a Supabase outage may delay the email until recovery.

## Editorial queue

Start at [Daily approvals](https://grantbase-staging.pages.dev/admin?queue=daily). The [draft queue](https://grantbase-staging.pages.dev/admin?queue=draft) holds 16 unpublished records. Fourteen new candidates remain available for editorial review. Check undated registrations again before publication. Hold Microsoft for Startups until eligibility for the credits in Nigeria is explicit. Hold OIST until the current internship intake and fee process can be verified.

- All eight initial leads from three scheduled sources were reviewed. Four are live. Hold AI, Data Science and IoT until a direct official entry is confirmed. Recheck CNCF on 3 February 2027. Check [source permissions and review steps](../13-sources.md) before making any public claim. A mentorship application window in the future is a planning lead.
- NextGen STEM has conflicting event dates. Confirm the current edition, registration and Nigerian eligibility before creating a listing. Devpost only permits [manual entries under specific conditions](../research/ACQUISITION.md#devpost-manual-entries).
- Twenty-three live registrations require a weekly check. Daily approvals flags them 48 hours before expiry. Recheck 3MTT before 26 December. A server response alone cannot renew an entry.
- Check the [service status](https://grantbase-staging-watchdog.chukwuebukahlove.workers.dev/health) and follow the [operations guide](../staging-operations.md) if it is degraded. Staging sends signed failure and recovery alerts to the verified owner inbox. Encrypted application copies also live in a separate Cloudflare KV namespace. Keep the snapshot recovery key in an independent password manager.

## Paid opportunities and sponsorship

[Payments to applicants](https://grantbase-staging.pages.dev/discover?paid=1), [application fees](https://grantbase-staging.pages.dev/discover?fee=1) and [sponsored placements](https://grantbase-staging.pages.dev/discover?placements=1) are separate filters. Use an official payment quote to record a stipend, grant or prize. A free account or fee waiver cannot qualify by itself. Paid placements require a separate approved campaign. [Sponsorship enquiries](https://grantbase-staging.pages.dev/advertise) do not collect payments or guarantee publication.

## Before a public launch

The [staging QA record](P0_STAGING_QA.md) separates the hosted checks from the local rehearsals and lists the remaining evidence for each launch gate.

- Choose the domain, legal operator and working support and privacy inboxes. Connect a separate production project only after approving hosting and email costs. Have Nigerian counsel review the [four policy drafts](../legal/README.md).
- Reserve a test window and an isolated recovery environment. Verify hosted authentication and application-link capacity, restore a hosted backup, test a phone alert and complete [manual launch checks](../10-testing.md). Use a Paystack sandbox for the replay check. Live payments are a later release.
- Review the [release protocol](STAGING_RELEASE.md) and [staging runbook](../14-staging-handoff.md) before switching production traffic. Review the [local and hosted load results](LOAD_TEST_EVIDENCE.md) separately from the provider limits for login and email.
