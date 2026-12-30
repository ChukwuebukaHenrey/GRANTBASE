# GrantBase production decision

**Hold • 30 December 2026.** Use [staging](https://grantbase-staging.pages.dev/discover) for acceptance. The operator must separately approve production. No domain purchase, paid service, real outreach or public release is part of this work.

## 1. Editorial sign-off

- [ ] Count at least 60 distinct, currently open, editor-approved cycles eligible for Nigerian applicants. Start with the [40 review decisions](research/registration-decisions.md). Validate the current intake, student deadline, origin, destination, eligibility, benefit and fees against the organiser. Keep withheld records hidden until evidence supports a new decision. Never promote a stale deadline by editing a clock.
- [ ] For each listing confirm an official link, numbered actions in GrantBase's own words, required documents only when stated, a clear application route and WAT cutoff or explicit rolling/undated status. Confirm that unverified costs remain labelled unknown and sponsored listings remain separate.
- [ ] Compare the database public view, [Discover export](https://grantbase-staging.pages.dev/discover-catalogue.json), [build report](https://grantbase-staging.pages.dev/catalogue-meta.json), sitemap, generated detail URLs and student count. Check cycle identities and rendered instructions as well as totals. Closed, future, blocked and overdue cycles must be absent even with cron stopped.

## 2. Owner acceptance in Telegram

Use the [private intake procedure](telegram-intake.md#owner-acceptance-on-staging). Record one genuinely new notice, then five other notices. Each row requires one actual owner decision, its verified staging URL and a post-release page check. Never store credentials or private Telegram identifiers in this register.

| Attempt | Link received WAT | Ready in <120 s | Approved WAT | Live WAT and URL | Issue and resolution |
|---|---|---|---|---|---|
| First new link | Pending | — | — | — | — |
| Scholarship | Pending | — | — | — | — |
| Grant | Pending | — | — | — | — |
| Internship | Pending | — | — | — | — |
| Fellowship | Pending | — | — | — | — |
| Hackathon | Pending | — | — | — | — |

- [ ] Check a duplicate, expired, ambiguous and restricted link in isolated tests. Require a reason for each hold. Confirm replays never publish twice.
- [ ] Check stage messages and recoverable, prefilled draft handoff on a real phone. Do not send. Keep Kent, Loughborough and NLNG drafts private.

## 3. Legal and privacy sign-off

- [ ] Resolve [operator decisions](../LEGAL_CHECKLIST.md). Confirm controller identity, contact details, lawful purposes, transfer safeguards, retention, rights requests, minors, incident response and registration obligations. Replace policy placeholders. Record approvals for original factual copy and any retained private evidence.
- [ ] Recheck [source limits](sources.md) at release. Use only recorded permissions. Block automated reads on revocation, changed terms, redirects and uncertain permissions. Retain licence notices and [review the six updates](research/DEPENDENCY_LICENCES.md) independently.
- [ ] Check every public response and share packet for source excerpts and personal data. Verify anonymous daily counts, consent, suppression, opt-out, deletion, backup and recovery with synthetic accounts.

## 4. Engineering acceptance

- [ ] Record the candidate SHA. On a clean checkout, run the full [CI workflow](../.github/workflows/ci.yml), including strict types, both Knip gates, unit, SQL, isolated integration, restore, four browser groups and slow mobile checks. Review accessibility, keyboard focus, no-script links, dark mode and the first 360 × 800 screen. Repeat on a low-cost Android phone.
- [ ] Verify the build reads the restricted public projection and uses the correct public keys. Run the staging [operational checks](staging-operations.md). Check the Worker, queue age, expired registrations, verification, reminder retries, rate limits and daily counts. Simulate a failed build and a skipped schedule using local fixtures.
- [ ] Confirm separate production configuration, backup ownership and recovery destination. Verify domain, HTTPS, authentication return URLs, sender identity, challenges, bot binding and secret rotation. Record free-tier caps and fail-closed behaviour before enabling jobs. Keep billing and paid model requests off.

## 5. Release and recovery

- [ ] Obtain explicit approval for a reviewed production commit, destination, rollout window, notifications and rollback operator. Take and restore-test a fresh backup. Record the previous deploy and database version.
- [ ] Only after sign-off, apply compatible migrations in order, deploy matching functions and site, and verify the same records again with read-only public requests before opening traffic. Enable downstream work in stages. Compare counts, first verified release, clicks, queue health and delivery after the first job cycle and the next WAT day.
- [ ] If any guard fails, pause publication and delivery, hold questionable listings and restore the last compatible release. Preserve the time and source controls. Reconcile queued work and verify every public count before reopening. Never roll back to a view that exposes closed records.
