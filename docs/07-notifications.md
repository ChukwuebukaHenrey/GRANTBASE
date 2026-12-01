# 07 · Notifications

## Messages

| Template | Priority | Trigger (producer) | Dedupe key | Audience | Footer |
|---|---|---|---|---|---|
| `subscribe_confirm` | P0 | `subscribe_request` | `confirm:{subscriber}:{token-hash-prefix}` | person who typed the address | one-off notice |
| magic link | – | Supabase Auth | – | person signing in | Supabase template |
| `deadline_reminder` | P1 | `plan_reminders` (hourly) | `rem:{member}:{cycle}:{days}` | members who saved + consented | manage reminders |
| `cycle_corrected` | P1 | `publish_cycle` when deadline or links change | `corrected:{member}:{cycle}:{version}` | savers | manage reminders |
| `cycle_withdrawn` | P1 | `withdraw_cycle` | `withdrawn:{member}:{cycle}:w` | savers | manage reminders |
| `sponsor_report` | P2 | admin action (later: monthly job) | per campaign/period | campaign billing contact | billing notice |
| `weekly_digest` | P3 | `build_weekly_digest` (Thu 07:00 WAT) | `digest:{subscriber}:{ISO week}` | active subscribers | one-click unsubscribe |
| site build | P1 (channel `build`) | `enqueue_build` | `build:{2-minute bucket}` | GitHub Actions | – |

P4 is reserved for partner messages to subscribers who opted into `marketing_partner`; none are produced in v1.

Rendered previews of every template: `npm run emails:preview` → `emails/preview/*.html|.txt`. Copy lives in `packages/distribution/src/templates.ts`.

## Rules the dispatcher enforces

1. **Quota with reserve.** Daily cap = provider plan (`EMAIL_DAILY_CAP`, 300 on Brevo free). P0/P1 may use all of it; P2–P4 stop when only the reserve is left. Reserve = max(40, 15 % of cap) (`reserveFor`). Day boundary = midnight Lagos.
2. **Atomic claims.** `outbox_claim` uses `FOR UPDATE SKIP LOCKED`; concurrent dispatchers never double-send (C1: 12 parallel claimers, 300 rows, no duplicates).
3. **Suppression.** Hard bounces and complaints (`/webhooks/email`) suppress the address for everything except P0. Marketing (P3/P4) goes only to `active` subscribers.
4. **Compliance gate.** Every P3/P4 email must contain an unsubscribe link, `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers, and the "never charge" line, or it is not sent (D-03).
5. **Stale messages are skipped, not sent.** A reminder for a cycle that is no longer published, or a digest whose items were all withdrawn, is marked `skipped` (D-07, T18, E-04, E-07).
6. **Retries.** Failure → retry after 2^attempts minutes; dead after 5 attempts. Rows stuck in `sending` for 15 minutes are released by `outbox_recover_stuck`.
7. **Token hygiene.** The raw confirmation token is removed from the payload as soon as the email is sent.
8. **Unsubscribe links can't be triggered by scanners.** `GET /u/{token}` only shows a button; `POST` unsubscribes (RFC 8058).

## Thin weeks

The digest is not sent if fewer than 5 items are new or closing that week (T17a). A sparse digest trains people to ignore it.

## Provider

Brevo transactional API (`brevoSender`). Verify the request shape against Brevo's current API reference before go-live. Sender domain `mail.grantbase.ng` with SPF, DKIM and DMARC (`p=quarantine` after two clean weeks). Free plan limits (300/day, Brevo branding) are acceptable until the digest list passes ~250 active subscribers; then move to the lowest paid tier or a second provider for P3.

## WhatsApp and Telegram

Not automated in v1. WhatsApp Business messages outside a 24-hour customer-service window are paid templates, and in-window replies are no longer free either, so WhatsApp stays a manual broadcast of the weekly digest link by campus ambassadors. A Telegram channel post (one per week, bot API, free) can reuse the digest content; the `outbox.channel = 'telegram'` value is reserved for it.
