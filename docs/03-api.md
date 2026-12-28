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
| Rate limits | Workers rate-limit binding, 10 requests/minute per IP per form route. Approximate by design (ADR-13): it slows abuse, it is never a security boundary. `/go` has its own binding `GO_RATE_LIMITER` (30 requests/minute per address; IPv6 per /64) that decides only whether a click is **logged**: a request over the limit is still resolved and redirected, and a missing or failing binding changes nothing (the database caps apply). The database enforces the real limits (one open report per reporter per cycle, dedupe keys, quotas). **Fail closed:** if the `RATE_LIMITER` binding is missing or throws, public form POSTs return 503 (`ALLOW_NO_RATE_LIMITER=1` opts out for local development only). |
| Personal data in logs | The Worker never logs IPs, emails, tokens or query strings. Its one log line per request carries method, a redacted route label (`/u/[token]`, `/cal/[token].ics`, `/go/[cycle]`) and status. `wrangler.toml` turns Cloudflare's automatic invocation logs off because they record full URLs (tokens in `/u`, `/cal`, `/confirm?token=`, `?key=`). It sends the database a daily-rotating HMAC of the IP (`ipHash`). |
| Caching | `/go`, `/confirm`, `/u/*`, `/cal/*` responses are `no-store`. The static site is cached by Pages and invalidated on deploy. |
| Security headers | `nosniff`, `DENY` framing, strict referrer policy and a `default-src 'none'` CSP on Worker pages. The static site's CSP is set in Pages `_headers` (docs/09-operations.md). |
| Versioning | Additive changes only. A breaking change gets a new path; the old one stays for 90 days. |

## Endpoint summary

| Method & path | Purpose | Calls |
|---|---|---|
| `GET/HEAD /go/{cycleId}?t=&s=&p=` | Outbound link with checks and click logging (`p` = optional sponsor placement, signed: `<id>.<sig>`, see below) | `go_resolve` |
| `POST /api/report` | Report a listing | `submit_report` |
| `POST /api/submit` | Suggest a listing | `submit_listing` |
| `POST /api/subscribe` | Digest sign-up (double opt-in) | `subscribe_request` |
| `POST /api/enquiry` | Partner enquiry | `submit_enquiry` |
| `GET /confirm?token=` | Show a confirmation form without changing consent | None |
| `POST /confirm` | Submit the form token to confirm the digest | `subscribe_confirm` |
| `GET /u/{token}` | Unsubscribe page (button only) | – |
| `POST /u/{token}` | Unsubscribe (one-click) | `unsubscribe` |
| `GET /cal/{token}.ics` | Calendar feed | `calendar_feed` |
| `POST /webhooks/paystack` | Payment confirmed (NGN `charge.success` only) | `record_payment` |
| `POST /webhooks/email` | Bounces, complaints and optional email withdrawals. Use `Authorization: Bearer` or `X-Webhook-Key`. Staging rejects URL keys. | `record_bounce`, `record_email_unsubscribe` |

Member and staff RPCs (`publish_cycle`, `withdraw_cycle`, `reinstate_cycle`, `resolve_report`, `set_reminder_consent`, `my_settings`, `create_calendar_token`, `delete_me`) and table access (`save`, `v_public_cycle`) are in the same OpenAPI file under the Data server.

## `/go` redirect safety (GB-F-011)

`go_resolve` returns the approved target plus the approved host(s) (`official_domain`, `allowed_domains` from the latest approved snapshot). The Worker does not trust the database's `allowed` flag alone: `packages/platform` `safeTarget` re-parses the URL with the WHATWG parser and permits a redirect, or a link on the interstitial, only when the scheme is `https`, there is no userinfo, port, backslash, whitespace or control character, no trailing dot or percent-escape in the host, the parsed host equals the host as written (so Unicode IDN hosts must be stored as punycode), and the host is the approved domain (or its `www.` twin) or an exactly allowed host: a subdomain of the domain passes only when the organisation's admin listed it (SEC-44; `go_resolve` returns it in `allowed_domains`). A raw space in the path or query is percent-encoded and a Unicode host is accepted as the punycode the parser produces, but only when that punycode host is approved (SEC-32). Otherwise the visitor gets the 410 "no longer available" page. **If go_resolve returns no approved host, nothing redirects (fail closed).**

## Sponsor placements and click attribution (SEC-48, SEC-47)

A sponsored link is `/go/{cycleId}?p=<placementId>.<sig>`, where `sig = base64url(HMAC-SHA256(PLACEMENT_SECRET, "placement:<cycleId>:<placementId>"))` truncated to its first 12 bytes (16 characters; `placementSig` in `packages/platform`). The Worker passes `p_placement` to `go_resolve` only when the signature verifies for that cycle; an unsigned, forged or wrong-cycle `p` is ignored (the click is stored as organic). With `PLACEMENT_SECRET` unset nothing is attributed. Existing unsigned `?p=` links stop being attributed: re-issue them signed. `PLACEMENT_SECRET` is a Worker secret (`wrangler secret put PLACEMENT_SECRET`); the tool that issues sponsored links needs the same value.

The click ledger keys on the visitor's address with IPv6 reduced to its /64, plus a network hash (IPv4 /24, IPv6 /48); see "Click ledger" in docs/02-database.md for the caps. The redirect never depends on them.

## Webhooks

- **Paystack:** signature over the raw body; only `charge.success` with `currency: "NGN"`, a reference matching `[A-Za-z0-9._=-]{1,100}` and a positive amount is recorded. Other signed events get 200 and are ignored. A `campaign_id` that is not a UUID is dropped (payment recorded, nothing activated). A database failure returns 503 so Paystack retries; recording is idempotent by reference.
- **Email provider** requests must use `X-Webhook-Key` or `Authorization: Bearer`. The Worker rejects a query-string key even if a valid header is present.

## Tokens

| Token | Made by | Stored | Lifetime |
|---|---|---|---|
| Click token `t` | dispatcher per recipient | in the click row (nulled at 90 days) | until the email is old |
| Confirmation token | Worker `randomToken()` (128-bit) | SHA-256 only; raw copy in outbox payload until sent | single use |
| Unsubscribe token | HMAC(UNSUBSCRIBE_SECRET, email), 22 chars | SHA-256 only | until the secret rotates |
| Calendar token | browser `randomToken()` | SHA-256 only | until replaced or account deleted |
| Magic-link token | Supabase Auth | Supabase | 1 hour, single use |

## Admin analytics

The editor console links admins to `/admin/analytics`. The page calls `admin_usage(p_days)` with their authenticated session. The database checks the admin role again. Periods include the current partial day in Lagos. New accounts and saves come from records created during the period that still exist. Browser data starts with rollout. Views include reloads. Apply clicks show intent only.

A visible page sends one best-effort JSON POST to `/api/usage`. A completed nonempty query counts once as a search or empty search. An official Apply action on a listing counts separately. WhatsApp campaign views replace a regular listing view. The browser passes only the campaign category. Never interpret these counts as unique visitors, delivered messages or confirmed applications. Users can edit link tags.

The Worker checks origin, body size (512 bytes), exact fields and combinations. The service-only `record_usage` RPC validates listing visibility before incrementing a daily bucket. No arbitrary properties, referrers, search terms or raw URLs are stored. The existing Worker limiter has a separate usage key. Disabled JavaScript, privacy signals, shared connections, network errors and the ten-per-minute limit can undercount. No retries or new third-party service. Each event uses a Worker request and up to one database RPC, so monitor the existing free quotas.
