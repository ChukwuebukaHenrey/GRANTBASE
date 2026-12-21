# GrantBase staging · 21 December 2026

The public database reported 63 listings, 16 drafts and zero pending versions. Two temporary login helpers from 20 December were removed after verifying the handoff was empty. Neither object remained after the migration.

## Delivery checks

Two explicit staging previews used the normal correction and withdrawal renderers with a fictional example. Both arrived in the designated Gmail inbox. These checks verified rendering, provider delivery and inbox placement. No actual listing changed and the ordinary queue was never opened for general delivery.

The operator can use [the staging preview script](../../db/staging-notice-check.sql) for one requested test at a time. The sender must be the consenting, confirmed staging administrator and must be unsuppressed. Set the admin UUID and the template locally within the same transaction. Each ticket expires in 60 seconds, works only once and binds the exact template, fixed example and sender. Confirm provider acceptance and inbox receipt before retrying an uncertain result.

An earlier direct reminder, weekly confirmation and weekly issue were found in Gmail. The previous subscription recorded a double opt-in followed by an unsubscribe through a link. At review time there were no active subscribers. Do not use historical consent to send a new edition. Verify an actual scheduled reminder and both digest frequencies with active consent, then check Gmail's own unsubscribe control and the suppression of the next issue.

The Free tier carries a daily email limit. A burst of 1,000 signups requiring one email each exceeds that allowance even before retries, reminders and alerts. Set the expected signup window, confirm the project-specific Auth limits and choose a matching transactional email allowance before a hosted sign-up test. [Measured database and link capacity](LOAD_TEST_EVIDENCE.md) covers separate paths.

## Reviews

- [Organiser observations and verification dates](../research/LINK_TRIAGE.md)
- [Drafts and leads](../research/DRAFT_REVIEW.md)
- [Costs requiring confirmation](../research/FEE_REVIEW.md)
- [Recovery evidence](RECOVERY_CHECK.md)
- [Browser test selection](COVERAGE_REVIEW.md)
- [Remaining launch checks](P0_STAGING_QA.md)

## Daily digest preview

On 21 December the verified staging owner requested one daily digest test. The preview used the normal daily window and rendered ten new listings and no closing items. Brevo accepted it. Gmail placed it in the inbox under Promotions. The single-use ticket was consumed and zero subscriptions or pending deliveries remained. The previous subscription stayed inactive. The message was a labelled preview, so it did not include live subscriber actions or demonstrate a scheduled send.

Install `db/staging-daily-preview.sql` after the daily digest and staging email context scripts. Deploy the bundled dispatcher. For an expressly requested preview, set `grantbase.notice_admin` locally to the confirmed administrator UUID and run `db/staging-daily-preview-check.sql` within that transaction. The administrator must match the configured sender. Check the returned request ID for provider acceptance and verify the inbox before making any further request. No new listings means no email. Do not retry a send with uncertain delivery.

For a recurring test, the owner must choose Daily on the [subscription page](https://grantbase-staging.pages.dev/subscribe) and confirm the email. The scheduler checks for fresh items at 07:00 WAT. Verify a real issue and Gmail's unsubscribe action separately. Keep the one-confirmation-per-mailbox-per-day limit.
