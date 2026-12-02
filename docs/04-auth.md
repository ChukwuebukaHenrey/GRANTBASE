# 04 · Accounts and sign-in

## Decisions

| Decision | Choice | Why |
|---|---|---|
| Method | Email magic link (Supabase Auth OTP) | No passwords to leak or reset; students already use email. |
| Link format | `token_hash` + `verifyOtp` on `/auth/callback` | Works when the link opens in a different browser from the one that asked (common: Gmail app's in-app browser). PKCE `code` links are still accepted. |
| Scanner safety | Callback page needs one tap before using the token | Corporate and webmail link scanners open links; without the tap they would burn the one-time token. |
| Age | Accounts 18+ only. Sign-up sends `is_adult: "true"` in user metadata; the `on_auth_user_created` trigger refuses sign-ups without it (GB001, T06a). | Lets the product rely on adult consent under the NDPA and avoids processing minors' data in accounts. Under-18s can still browse and use fit checks. The digest form also asks for 18+ until counsel decides the digest age policy (docs/legal/README.md). |
| Session | supabase-js in the browser, `persistSession`, `flowType: pkce` | Static site; no server sessions. |
| Staff | Same sign-in. A row in `public.staff` grants `editor` or `admin`. Added by an admin with SQL; there is no self-service. | Keeps role grants auditable and rare. |
| Staff hardening | Staff accounts must use a work email on a domain with MFA. Before the second editor joins, enable Supabase MFA (TOTP) and require AAL2 in the staff policies. | A compromised editor account can publish. |

## Flow

```mermaid
sequenceDiagram
  participant U as Visitor
  participant S as /account (island)
  participant A as Supabase Auth
  participant M as Email
  participant C as /auth/callback
  participant DB as Postgres
  U->>S: email + "I am 18 or older" + reminders opt-in
  S->>A: signInWithOtp(email, data: {is_adult: "true"}, emailRedirectTo)
  A->>DB: insert auth.users → trigger creates member (or GB001)
  A->>M: Magic link (template emails/supabase-magic-link.html)
  U->>C: opens link (any browser)
  C->>U: "Sign me in" button
  U->>C: tap
  C->>A: verifyOtp(token_hash, type email)
  A-->>C: session
  C->>DB: set_reminder_consent(true, text_version) if opted in
  C->>U: redirect to ?next (same-origin paths only)
```

## Supabase settings (per environment)

| Setting | Value |
|---|---|
| Site URL | `https://grantbase.ng` (staging: `https://staging.grantbase.ng`) |
| Redirect allow list | `https://grantbase.ng/auth/callback`, staging equivalent, `http://localhost:4321/auth/callback` (local only) |
| Email OTP expiry | 3600 s |
| Rate limits | Supabase defaults; raise only if sign-ups queue |
| SMTP | Custom SMTP through Brevo (the built-in sender is for development only and heavily rate-limited) |
| Email templates | Magic Link and Confirm Signup: `emails/supabase-magic-link.html` |
| Signups | Enabled (the 18+ trigger is the gate) |
| Anonymous sign-ins | Disabled |

## What each role can do

| Role | Can | Cannot |
|---|---|---|
| Visitor | Browse, search, check fit (profile on device), report, submit, subscribe | Save, get reminders |
| Member | Save, reminders, calendar link, delete account | See other members' data; read the consent ledger; call service functions |
| Editor | Create/edit drafts, publish low-risk listings, publish others' medium-risk listings, withdraw, resolve reports | Publish high-risk, off-domain or quarantined listings; lower risk scores; reinstate; manage placements or payments |
| Admin | Everything an editor can, plus the overrides above, campaigns and placements | Bypass evidence or deadline checks (nobody can) |

## Account deletion

`delete_me` (Account → Delete my account): nulls the member link on clicks and events, cancels pending emails, deletes the auth user (cascades to member, profile, saves, calendar token). Consent rows remain as evidence that consent was given and withdrawn. The digest subscription is separate (no account needed) and is ended with its own unsubscribe link.
