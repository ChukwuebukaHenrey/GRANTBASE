# 07 · Notifications

## Messages

| Template | Priority | Trigger (producer) | Dedupe key | Audience | Footer |
|---|---|---|---|---|---|
| `subscribe_confirm` | P0 | `subscribe_request` (limited, see below) | `confirm:{subscriber}:{request time}` | person who typed the address | one-off notice |
| magic link | – | Supabase Auth | – | person signing in | Supabase template |
| `deadline_reminder` | P1 | `plan_reminders` (hourly) | `rem:{member}:{cycle}:{days}:{approved deadline, epoch}` | members who saved + consented | manage reminders |
| `cycle_corrected` | P1 | `publish_cycle` when deadline or links change | `corrected:{member}:{cycle}:{version}` | savers | manage reminders |
| `cycle_withdrawn` | P1 | `withdraw_cycle` | `withdrawn:{member}:{cycle}:w{latest version}` | savers | manage reminders |
| `sponsor_report` | P2 | admin action (later: monthly job) | per campaign/period | campaign billing contact | billing notice |
| `weekly_digest` | P3 | `build_weekly_digest` (Thu 07:00 WAT) | `digest:{subscriber}:{ISO week}` | active weekly subscribers | one-click unsubscribe |
| `daily_digest` | P3 | `app.build_staging_daily_digest` (07:00 WAT on staging) | `daily:{subscriber}:{Lagos day}` | confirmed daily subscribers | one-click unsubscribe |
| site build | P1 (channel `build`) | `enqueue_build` | `build:{2-minute bucket}` | GitHub Actions | – |

P4 is reserved for partner messages to subscribers who opted into `marketing_partner`; none are produced in v1.

Rendered previews of every template: `npm run emails:preview` → `emails/preview/*.html|.txt`. Copy lives in `packages/distribution/src/templates.ts`.

## Reminders (`plan_reminders`, hourly)

- **Timing comes from the approved snapshot** (`v_public_cycle`), never from the editable cycle row: an unpublished deadline edit changes nothing (LOG-01).
- **One offset at a time.** Per save, only the smallest offset in `remind_days` whose window has opened is planned. A save 5 hours before the deadline gets one reminder, not "7 days" and "2 days" at once (LOG-11). If that window opened more than 24 hours ago and the next smaller offset opens within 24 hours, nothing is planned until it does (a save 3 days out with {7,2} gets only the 2-day reminder).
- **The headline is computed when the email is rendered**, from the real time left in Lagos calendar days ("Closes today", "Closes tomorrow", "Closes in N days"), never from the planned offset.
- **Re-planned on correction.** The key carries the approved deadline, so a published extension plans new reminders. A pending reminder whose deadline no longer matches the snapshot, or whose cycle is no longer published, is cancelled at the next run; the dispatcher also skips one whose planned deadline differs (LOG-12). If a deadline moves earlier past an offset, that reminder is lost by design; the correction email covers it.
- **Consent.** The latest `reminder_email` decision wins. Turning reminders off (`set_reminder_consent(false)`) cancels queued reminders and a claimed one not yet handed to the provider; any later "no" in the ledger cancels at the next run (I11).

## Withdrawals and corrections

- A withdrawal notice is keyed on the latest approved version, so withdraw → reinstate → republish → withdraw tells savers again (LOG-18), while a repeated click on "withdraw" does not.
- A correction for a cycle that is no longer public (withdrawn, quarantined) is skipped. A missing deadline is never shown as "Rolling" unless the snapshot says the cycle is rolling; a rolling cycle with a final date shows that date (LOG-20).

## Subscriptions (double opt-in)

- **Limits** (SEC-12), enforced in `subscribe_request`: at most 1 confirmation email per address per 24 hours and 3 per 7 days; at most 10 per network hash per 24 hours; at most `app.confirm_daily_cap` (default 100, `alter database … set app.confirm_daily_cap`) per Lagos day across all addresses. Over a limit nothing is queued, and the answer is the same as for a queued request, so the form never reveals whether an address is known.
- **Token.** The raw confirmation token is never stored in the outbox. `outbox_claim` issues a fresh one when it claims the email, stores only its hash on the subscriber and returns the token in the claimed row to the dispatcher. Links work for 7 days after sending, once.
- **Confirmation.** Opening the email link displays a button. Only submitting that form consumes a valid token. Email scanners can safely preview the link.
- **Limits.** Consumer Gmail and Googlemail dot and plus variants share the confirmation quota. IPv6 addresses share a limit within a /64. Neither rule rewrites the delivery address.
- **Consent** is recorded at confirmation (`granted = true`, source `double_opt_in`, with the wording version and network hash of the request), never at request time (SEC-19).
- **Unsubscribe** records the withdrawal, cancels queued subscriber mail, deletes the subscriber row and keeps only `sha256(address)` (docs/legal/privacy.md).

### Brevo opt-outs

The digest link only stops the digest. A Brevo transactional `unsubscribed` event identifies an address without a reliable list identifier. It stops all optional email for that address, including deadline reminders. It leaves saves, sign-in codes, correction notices and withdrawal warnings alone. The handler never records an unsubscribe as a hard bounce.

The service-only `record_email_unsubscribe` function checks each choice independently. It cancels queued and claimed optional mail before provider handoff. It keeps previously handed-off messages available for delivery reconciliation. Repeated callbacks do not add duplicate withdrawal records. Fresh double opt-in or a new reminder grant can restore that choice. Brevo's own delivery restrictions may still apply.

Use Brevo's UTC event time in seconds (`ts_event`, or `ts` when absent). The message timestamp `ts_epoch` cannot establish when someone opted out. An older event cannot undo a later choice. Within the same second, withdrawal wins. Only the service role may invoke the webhook RPC. The response counts accepted events, including repeats, so it does not disclose which addresses have accounts.

## Rules the dispatcher enforces

1. **Quota with reserve.** `EMAIL_DAILY_CAP` allows up to 275 automated sends per rolling 24 hours. `DIGEST_DAILY_CAP` limits daily and weekly digests together to 200 of those slots. Keep at least 25 Brevo credits available for other mail. P2–P4 also leave the larger of 40 slots or 15% of the configured cap for P0/P1, rounded up and bounded by the cap. General dispatch prioritises other P0 mail, then P1 safety mail, then confirmations.
2. **Atomic claims.** `claim_budgeted_email` and `reserve_direct_email` hold a shared transaction lock while checking usage and reserving slots. Count in-flight sends, recent successes, unknown deliveries and direct staging checks or alerts. `FOR UPDATE SKIP LOCKED` prevents duplicate claims. C1 checks 12 dispatchers claiming exactly 200 of 300 digests. MQ10 checks a concurrent completion and two competing dispatchers.
3. **Suppression.** Hard bounces, invalid addresses, blocks and complaints (`/webhooks/email`, mapped by `record_bounce`) suppress the address for everything except P0. Marketing (P3/P4) goes only to `active` subscribers.
4. **Compliance gate.** Every P3/P4 email must contain an unsubscribe link, `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers, and the "never charge" line, or it is not sent (D-03).
5. **Stale messages are skipped, not sent.** A reminder for a cycle that is no longer published, whose deadline changed or has passed, a correction for a listing that is no longer public, or a digest whose items were all withdrawn, is marked `skipped` (D-07, T18, E-04, E-07, E-11, E-12).
6. **Hand-off and completion (LOG-23).** Right before the provider call the dispatcher calls `outbox_handoff(id)`; `false` means the row was cancelled after it was claimed (account deleted, consent withdrawn, unsubscribed) and it is not sent (D-08). Completion is idempotent: success applies to a `sending` row (or resolves a "delivery unknown" dead letter); a failure applies only to a `sending` row, so a late failure report never un-sends anything. Failure → retry after 2^attempts minutes; dead after 5 attempts. Rows stuck in `sending` for 15 minutes (`outbox_recover_stuck`): never handed to the provider → re-queued (safe); handed → dead-lettered as "delivery unknown", **not re-sent**, for staff to check. Sends are therefore at most once after hand-off.
7. **Token hygiene.** No raw token rests in the outbox (rule above); a claimed row's returned token is the only copy.
8. **Unsubscribe links can't be triggered by scanners.** `GET /u/{token}` only shows a button; `POST` unsubscribes (RFC 8058).

## Who can see the outbox

Nobody through the API except the service role. Staff get `outbox_overview()` (counts by channel, priority, template and status) and `outbox_dead_letters()` (id, template, attempts, error); neither returns addresses, member ids or payloads (SEC-06). The click ledger is service-only too.

## Thin weeks

The digest is not sent if fewer than 5 distinct items are new or closing that week (T17a). "New" means first approved in the last 7 days (a routine re-check is not new); an item closing within 7 days is listed only under "Closing", so nothing counts twice (LOG-17). A sparse digest trains people to ignore it.

## Provider

The Brevo transactional API key needs account read and transactional send access. The dispatcher reads `GET /v3/account` before claiming mail. An unavailable or ambiguous balance or a plan other than Free stops delivery. The database limit still applies if the provider balance is stale. Supabase Auth SMTP shares the provider balance and runs outside the database lock. Keep the account dedicated to GrantBase and reduce the dispatch cap if sign-ins consume the reserve. Verify the sender before delivery and configure SPF, DKIM and DMARC before using a custom domain.

## WhatsApp and Telegram

Not automated in v1. WhatsApp Business messages outside a 24-hour customer-service window are paid templates, and in-window replies are no longer free either, so WhatsApp stays a manual broadcast of the weekly digest link by campus ambassadors. A Telegram channel post (one per week, bot API, free) can reuse the digest content; the `outbox.channel = 'telegram'` value is reserved for it.
