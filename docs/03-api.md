# 03 · API

The machine-readable contract is [`openapi.yaml`](openapi.yaml) (OpenAPI 3.1). `scripts/check-openapi.py` runs in CI and fails if a Worker route is undocumented, a documented route is not handled, a `$ref` does not resolve, or a documented `/rpc/<name>` path has no matching `create [or replace] function <name>(` in any `db/migrations/*.sql` file (it checks that the function exists, not its argument list or grants; those are covered by the SQL tests).

## Conventions

| Topic | Rule |
|---|---|
| Who calls what | Browsers post public forms to the **Worker**. Browsers call **PostgREST** only for member/staff actions protected by RLS. Nothing in the browser can call a service function. |
| Bodies | JSON objects ≤ 8 KB (64 KB for the email webhook). Unknown fields are ignored. Strings are trimmed. |
| Errors | `{"error":{"code","message"}}`. `message` is plain English and safe to show. Codes: `rate_limited` 429, `invalid_body` 400 (413 for an oversized Paystack body), `challenge_failed` 403, `validation` 422, `unavailable` 503, `internal` 500, `bad_signature`/`bad_key` 401. |
| Enumeration resistance | `/api/subscribe` returns the same 202 for new, active and suppressed addresses. `/api/report` returns 202 for duplicates. |
| Bot protection | Every public form requires a Turnstile token, verified server-side with the client IP. The verified `hostname` must be the site host (`SITE_ORIGIN`, plus `TURNSTILE_HOSTNAMES`) and, when the widget sets `data-action` (`report`, `submit`, `subscribe`, `enquiry`), the `action` must match its form; set `TURNSTILE_REQUIRE_ACTION=1` once every widget sets it. An unreachable Turnstile service gives 503, not 403. |
| Rate limits | Workers rate-limit binding, 10 requests/minute per IP per form route. Approximate by design (ADR-13): it slows abuse, it is never a security boundary. The database enforces the real limits (one open report per reporter per cycle, dedupe keys, quotas). **Fail closed:** if the `RATE_LIMITER` binding is missing or throws, public form POSTs return 503 (`ALLOW_NO_RATE_LIMITER=1` opts out for local development only). |
| Personal data in logs | The Worker never logs IPs, emails, tokens or query strings. Its one log line per request carries method, a redacted route label (`/u/[token]`, `/cal/[token].ics`, `/go/[cycle]`) and status. `wrangler.toml` turns Cloudflare's automatic invocation logs off because they record full URLs (tokens in `/u`, `/cal`, `/confirm?token=`, `?key=`). It sends the database a daily-rotating HMAC of the IP (`ipHash`). |
| Caching | `/go`, `/confirm`, `/u/*`, `/cal/*` responses are `no-store`. The static site is cached by Pages and invalidated on deploy. |
| Security headers | `nosniff`, `DENY` framing, strict referrer policy and a `default-src 'none'` CSP on Worker pages. The static site's CSP is set in Pages `_headers` (docs/09-operations.md). |
| Versioning | Additive changes only. A breaking change gets a new path; the old one stays for 90 days. |

## Endpoint summary

| Method & path | Purpose | Calls |
|---|---|---|
| `GET/HEAD /go/{cycleId}?t=&s=&p=` | Outbound link with checks and click logging (`p` = optional sponsor placement id) | `go_resolve` |
| `POST /api/report` | Report a listing | `submit_report` |
| `POST /api/submit` | Suggest a listing | `submit_listing` |
| `POST /api/subscribe` | Digest sign-up (double opt-in) | `subscribe_request` |
| `POST /api/enquiry` | Partner enquiry | `submit_enquiry` |
| `GET /confirm?token=` | Confirm digest | `subscribe_confirm` |
| `GET /u/{token}` | Unsubscribe page (button only) | – |
| `POST /u/{token}` | Unsubscribe (one-click) | `unsubscribe` |
| `GET /cal/{token}.ics` | Calendar feed | `calendar_feed` |
| `POST /webhooks/paystack` | Payment confirmed (NGN `charge.success` only) | `record_payment` |
| `POST /webhooks/email` | Hard bounce / complaint; secret in `X-Webhook-Key` or `Authorization: Bearer` (legacy `?key=` still accepted but is logged by providers and proxies) | `record_bounce` |

Member and staff RPCs (`publish_cycle`, `withdraw_cycle`, `reinstate_cycle`, `resolve_report`, `set_reminder_consent`, `my_settings`, `create_calendar_token`, `delete_me`) and table access (`save`, `v_public_cycle`) are in the same OpenAPI file under the Data server.

## `/go` redirect safety (GB-F-011)

`go_resolve` returns the approved target plus the approved host(s) (`official_domain`, `allowed_domains` from the latest approved snapshot). The Worker does not trust the database's `allowed` flag alone: `packages/platform` `safeTarget` re-parses the URL with the WHATWG parser and permits a redirect, or a link on the interstitial, only when the scheme is `https`, there is no userinfo, port, backslash, whitespace or control character, no trailing dot or percent-escape in the host, the parsed host equals the host as written (so Unicode IDN hosts must be stored as punycode), and the host is the approved domain, a subdomain of it, or an exactly allowed host. Otherwise the visitor gets the 410 "no longer available" page. **If go_resolve returns no approved host, nothing redirects (fail closed).**

## Webhooks

- **Paystack:** signature over the raw body; only `charge.success` with `currency: "NGN"`, a reference matching `[A-Za-z0-9._=-]{1,100}` and a positive amount is recorded. Other signed events get 200 and are ignored. A `campaign_id` that is not a UUID is dropped (payment recorded, nothing activated). A database failure returns 503 so Paystack retries; recording is idempotent by reference.
- **Email provider:** `X-Webhook-Key`, `Authorization: Bearer` or legacy `?key=`, compared in constant time. A database failure returns 503 so the provider retries the batch.

## Tokens

| Token | Made by | Stored | Lifetime |
|---|---|---|---|
| Click token `t` | dispatcher per recipient | in the click row (nulled at 90 days) | until the email is old |
| Confirmation token | Worker `randomToken()` (128-bit) | SHA-256 only; raw copy in outbox payload until sent | single use |
| Unsubscribe token | HMAC(UNSUBSCRIBE_SECRET, email), 22 chars | SHA-256 only | until the secret rotates |
| Calendar token | browser `randomToken()` | SHA-256 only | until replaced or account deleted |
| Magic-link token | Supabase Auth | Supabase | 1 hour, single use |
