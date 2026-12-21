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
