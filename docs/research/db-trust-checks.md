# Catalogue visibility and daily counts

30 December 2026. The report counted 39 active listings and one closed record. The expiry job marked the record closed as designed. The original public view still selected closed records.

## Predictions before changing SQL

1. Selecting only the latest approved version and checking its expiry on every read should hide stale records even if cron stops. A student could disprove this by finding an expired approval through the public view, a save, a release probe, a calendar, or an application link before cron runs. A draft extension or an older open version must never substitute for the current approval.
2. A private record of the latest approvals should let the job close timed and WAT date-only cycles and quarantine overdue undated registrations even after those records disappear from public reads. A missing transition, repeated build, or lost approval history would disprove this.
3. Daily listing opens should count ordinary and WhatsApp views once, separately from total views and apply clicks. An empty day with activity, a double-counted WhatsApp visit, or a report showing identifiers in daily totals would disprove this.
4. Exclude publisher holds and confirmed future openings from the catalogue and both application resolvers. A still-visible URL during a hold, a missing build when an intake opens, or a recurring build caused by the same hold disproves this.
5. Measure from Telegram's sent time to the first successful receipt for a ready card on the same owner paste. Failed attempts, retries, partial drafts, machine discoveries and later approvals must not inflate or reset that measure. A negative duration must be reported as clock skew, never a fast success.

## Results from an isolated PostgreSQL 17 database

Loaded the PR #22 migrations through 0038 and its synthetic fixtures. With the scheduler stopped, the public view returned all four test records (closed, timed expiry, previous WAT date, and 168-hour review overdue). Applying 0039 to that same database made the count **0** before any job ran. The next expiry run closed two and quarantined one. The already-closed record required no transition.

The database suite passed locally with 0039–0041. See `db/test/137_active_catalogue.sql` for the missed-cron, application, calendar, save, release and hold cases, `120_staging_go.sql` for the staging handoff, `129_usage.sql` for daily counts and `130_telegram_intake.sql` and `135_research_intake.sql` for timing. The owner can read `select * from app.telegram_card_latency` after installation. Existing cards have no trustworthy receipt timestamp and are excluded from measured latency. No live Telegram timings are inferred from local tests.

## Public references and private review

Before migration 0042 both anonymous and authenticated readers could retrieve quote text on every visible row in an isolated fixture database. The goal is to publish ordered field references with nonblank exact-text checksums while keeping raw evidence only for authorised internal processing. Disprove this with a visible quote at any depth in a student response, a different snapshot hash or row count, a missed charge signal, a changed digest or link check decision, or an unauthorised caller able to request the private copy.

Isolated PostgreSQL 17 checks of 0042 used one prepared public query across owner, anonymous visitor, member, signed-in staff and service roles. All student-facing reads lost every raw quote, including for staff using the public view. A member could not read the underlying evidence. Staff retained access to the exact approved version through the existing private editorial policy. See `db/test/138_public_evidence.sql` and the nested-rule case in `db/test/98_editor_eligibility.sql`.

Applied the projection locally to 38 active public snapshots. All 308 citation hashes matched the UTF-8 input byte for byte, including their order and URLs. Exactly nine rows required a fee review before and after. All 38 guides and their 127 actions matched after switching to the new citation fingerprints. No published record or approval was changed.
