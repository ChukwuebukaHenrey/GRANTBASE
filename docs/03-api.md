# 03 · API

The machine-readable contract is [`openapi.yaml`](openapi.yaml) (OpenAPI 3.1). `scripts/check-openapi.py` runs in CI and fails if a Worker route is undocumented, a documented route is not handled, a `$ref` does not resolve, or a documented RPC has no SQL function.

## Conventions

| Topic | Rule |
|---|---|
| Who calls what | Browsers post public forms to the **Worker**. Browsers call **PostgREST** only for member/staff actions protected by RLS. Nothing in the browser can call a service function. |
| Bodies | JSON objects ≤ 8 KB (64 KB for the email webhook). Unknown fields are ignored. Strings are trimmed. |
| Errors | `{"error":{"code","message"}}`. `message` is plain English and safe to show. Codes: `rate_limited` 429, `invalid_body` 400, `challenge_failed` 403, `validation` 422, `unavailable` 503, `bad_signature`/`bad_key` 401. |
| Enumeration resistance | `/api/subscribe` returns the same 202 for new, active and suppressed addresses. `/api/report` returns 202 for duplicates. |
| Bot protection | Every public form requires a Turnstile token, verified server-side with the client IP. |
| Rate limits | Workers rate-limit binding, 10 requests/minute per IP per form route. Approximate by design (ADR-13): it slows abuse, it is never a security boundary. The database enforces the real limits (one open report per reporter per cycle, dedupe keys, quotas). |
| Personal data in logs | The Worker never logs IPs or emails. It sends the database a daily-rotating HMAC of the IP (`ipHash`). |
| Caching | `/go`, `/confirm`, `/u/*`, `/cal/*` responses are `no-store`. The static site is cached by Pages and invalidated on deploy. |
| Security headers | `nosniff`, `DENY` framing, strict referrer policy and a `default-src 'none'` CSP on Worker pages. The static site's CSP is set in Pages `_headers` (docs/09-operations.md). |
| Versioning | Additive changes only. A breaking change gets a new path; the old one stays for 90 days. |

## Endpoint summary

| Method & path | Purpose | Calls |
|---|---|---|
| `GET/HEAD /go/{cycleId}?t=&s=` | Outbound link with checks and click logging | `go_resolve` |
| `POST /api/report` | Report a listing | `submit_report` |
| `POST /api/submit` | Suggest a listing | `submit_listing` |
| `POST /api/subscribe` | Digest sign-up (double opt-in) | `subscribe_request` |
| `POST /api/enquiry` | Partner enquiry | `submit_enquiry` |
| `GET /confirm?token=` | Confirm digest | `subscribe_confirm` |
| `GET /u/{token}` | Unsubscribe page (button only) | – |
| `POST /u/{token}` | Unsubscribe (one-click) | `unsubscribe` |
| `GET /cal/{token}.ics` | Calendar feed | `calendar_feed` |
| `POST /webhooks/paystack` | Payment confirmed | `record_payment` |
| `POST /webhooks/email?key=` | Hard bounce / complaint | `record_bounce` |

Member and staff RPCs (`publish_cycle`, `withdraw_cycle`, `reinstate_cycle`, `resolve_report`, `set_reminder_consent`, `my_settings`, `create_calendar_token`, `delete_me`) and table access (`save`, `v_public_cycle`) are in the same OpenAPI file under the Data server.

## Tokens

| Token | Made by | Stored | Lifetime |
|---|---|---|---|
| Click token `t` | dispatcher per recipient | in the click row (nulled at 90 days) | until the email is old |
| Confirmation token | Worker `randomToken()` (128-bit) | SHA-256 only; raw copy in outbox payload until sent | single use |
| Unsubscribe token | HMAC(UNSUBSCRIBE_SECRET, email), 22 chars | SHA-256 only | until the secret rotates |
| Calendar token | browser `randomToken()` | SHA-256 only | until replaced or account deleted |
| Magic-link token | Supabase Auth | Supabase | 1 hour, single use |
