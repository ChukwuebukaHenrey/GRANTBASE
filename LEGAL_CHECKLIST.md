# GrantBase legal release gates

## Predictions before review, 30 December 2026

- A readable address may still forbid a scheduled check. Compare each recorded scope with its robots file and publisher terms. A documented positive right without conflicting rules would support that exact use. An express refusal blocks it.
- The staging source policy should keep contact, source approval and final editorial approval separate. A fixture publishing or granting rights from a contact action would block release.
- The lock should declare a usable licence for each external dependency. A missing declaration, a mismatched version or a redistribution obligation without a delivery plan would prevent unconditional clearance. Check the six pending updates independently.
- Student reports should contain counts only. A user identifier, query text or individually linked event in a report would fail this expectation. Separate report safety from consent, retention and transfer decisions.

## Review results

**Keep the public launch on hold.** This is a technical release review. It does not certify compliance or change any grant. Staging work can continue with the restrictions below. Only the operator and qualified Nigerian counsel can resolve the open legal decisions.

- [Source permissions](docs/sources.md) cover 80 official records, four registered lead/fixture endpoints and additional discovery hosts. Only the two specified ISTA pages support the narrow comparison proposed here. Of the remaining 78, nine have explicit stop decisions and 69 need manual review. For example, Y Combinator’s robots file leaves its application path open, but its site terms forbid automated collection. Do not poll it. No private applicant data or forms were requested.
- An independent replay passed all 80 recorded URLs through the revised dispatcher with a fake transport. Only the two approved paths reached that transport. All 78 others were skipped. The 30 December 20:42 WAT baseline also exposed 316 nonempty evidence excerpts across 39 public records. Resolve rights and delivery separately, even when a revised HTML page omits excerpts.
- The [intake](docs/telegram-intake.md) separates draft preparation, source scope, publication and release. The targeted research-intake, telegram-intake and verified-path Node suites passed 19 tests on the PR #22 baseline. These used fixtures. No owner approval, publisher contact or production delivery occurred. Leave the Kent, Loughborough and NLNG emails as drafts.
- [Dependency review](docs/research/DEPENDENCY_LICENCES.md) found no missing external licence declaration in the npm lock. The six updates are separately assessed. Hold TypeScript 7 until its peer conflict is resolved. Confirm redistribution notices on built assets before production.
- [Usage counters](db/migrations/0031_usage.sql) hold daily totals by event, page class and public cycle. The [browser sender](apps/site/src/scripts/usage.ts) omits credentials and the referring URL and respects privacy signals. It sends a search outcome without its text. A separate outbound-link log and email delivery records may still contain personal or pseudonymous data. Keep these outside student reports.

## Decisions for the operator and Nigerian counsel

Review the [Nigeria Data Protection Act 2023](https://ndpc.gov.ng/wp-content/uploads/2024/03/Nigeria_Data_Protection_Act_2023.pdf) and [NDPC General Application and Implementation Directive 2025](https://ndpc.gov.ng/wp-content/uploads/2025/07/NDP-ACT-GAID-2025-MARCH-20TH.pdf). Document the signed decision, scope, responsible person and review date privately. Do not commit agreements, correspondence or identity documents.

- [ ] Identify the controller, jurisdiction, physical address, working privacy and support contacts. Replace placeholders in all [four policy drafts](docs/legal/README.md). Verify service descriptions, including daily and weekly delivery, failure handling, access requests and deletion from backups.
- [ ] Confirm lawful basis by purpose. Document necessity and balancing for analytics, fraud prevention, corrections and reports. Record consent text, version, time and withdrawal for subscriptions and reminders. Decide if a data protection impact assessment is required and complete it before any high-risk processing.
- [ ] Determine whether controller/processor of major importance registration, DPO appointment and compliance audit returns apply. Record the reasoning and dates. Keep public browsing independent of sign-in, maintain 18+ account and subscription controls, and assess underage use of report, submission and enquiry forms.
- [ ] Confirm actual processing locations, contracts and lawful transfer mechanisms for hosting, identity, mail, monitoring, Telegram, optional search and future payments. Include cloud logs, encrypted backups and subprocessors. A vendor’s standard privacy notice alone does not resolve transfer obligations.
- [ ] Set retention and erasure periods for saved data, raw submissions, contact details, consent proofs, suppression records, admin references and backups. Test access, correction, objection, restriction, portability and erasure. Confirm how an incident is assessed, escalated and notified within applicable deadlines.
- [ ] Decide which legacy quotations may lawfully remain **even in private storage**. A character cap is no licence. Purge or replace prohibited material through an approved migration that preserves traceability. Check Radboud, Manchester, World Press Photo and other restrictive sources first. Keep Sony withdrawn and Campus France deep links disabled.
- [ ] Confirm the notice-and-takedown process and review use of organiser names, marks and factual summaries under the Copyright Act 2022. Keep live advertising and payments disabled until sponsorship labels, applicable ARCON review and tax handling have a signed decision.

## Engineering evidence required before release

- [ ] Confirm the deployed checker and database restrict automated reads to the same two reviewed ISTA paths. Recheck the current policy before expanding. Stop on revocation, a redirect, changed terms, authentication, refused access or material ambiguity. A human must approve each listing even when reading is permitted.
- [ ] Verify no third-party excerpts in public HTML, downloadable search data, embedded fit rules, JSON responses, public views or share packets. A legacy publication fingerprint can still depend on stored excerpts. Hide restricted records until both private storage and public delivery are resolved. Use field references, official URLs, retrieval dates and original words.
- [ ] Test consent withdrawal, unsubscribe suppression and deletion using isolated records. Exercise the incident and independent restore runbooks without enabling mail. Prevent restored jobs from resending or recreating deleted consent.
- [ ] Release daily WAT totals only. Keep chat identifiers, phone numbers, accounts, raw requests, query text, IP addresses, granular timestamps and third-party excerpts out of reports. Suppress small breakdowns where identities could be inferred. Distinguish known zeros from missing instrumentation. Restrict staff-only detail to the editor role.
- [ ] Keep Telegram owner-only. Accept public links only and never ask for application documents, credentials or signed agreements in chat. Confirm the work queue's 14-day pruning, the research leads' 30-day retention, and the separate policy for grants and audit history. Hashed chat identifiers still require protection.
- [ ] Reconcile final locked dependencies against the release artifact and ship all required notices. Obtain independent review of exceptions before enabling production.
