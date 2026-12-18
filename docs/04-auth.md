# 04 · Accounts and sign-in

Grantbase offers Google sign-in where it is enabled in Supabase and a six- or eight-digit code by email. People can browse and check eligibility without signing in.

## Sign-in flows

- **Google.** From `/account`, the user confirms they are 18 or older and chooses **Continue with Google**. Supabase handles Google OAuth and returns a PKCE code to `/auth/callback`. The page identifies the signed-in account and asks before continuing. Supabase can link a verified Google identity to the existing account for the same verified email.
- **First Google signup.** Supabase creates an Auth identity. The database leaves the member profile uncreated until the user confirms adulthood on Grantbase after signing in. A pending identity cannot hold a staff or collector role, save opportunities, create a calendar link, or record reminder consent. Cancelling removes the pending identity. The daily retention job removes incomplete Google identities older than one day.
- **Email code.** The account form asks for the email address and 18+ confirmation. It calls `signInWithOtp` with the signup metadata required by the database trigger. The visitor enters the code using `verifyOtp`; the app never logs or stores the code. Existing email links are still accepted at the callback for compatibility.
- **Reminders.** The initial checkbox is optional. The app records consent after membership and sign-in. Account settings let users change it.

The static site uses Supabase sessions persisted in the browser with PKCE. The callback accepts only a same-origin path for `next`. Users can sign out at the callback if it shows a different account.

## Staging configuration

1. Set the Supabase Site URL to `https://grantbase-staging.pages.dev` and allow the same origin's `/auth/callback` path. For OAuth the callback includes a `next` query parameter.
2. Create a Google **Web application** OAuth client. Its authorized redirect URI is `https://gucafmihsysrqftdeico.supabase.co/auth/v1/callback`. If using Google's Testing mode, add the permitted addresses as test users.
3. In Supabase **Authentication → Providers → Google**, enable Google and enter the client ID and secret. The account page reads the public provider settings and shows the Google button once it is enabled.
4. Configure the staging SMTP account and install [the sign-in email](../emails/supabase-magic-link.html) in **Magic Link** and **Confirm signup**. The body includes `{{ .Token }}` and a compatibility link. Set Supabase’s email OTP length to 6 or 8. The form accepts either length and Supabase verifies the issued code. Keep credentials in their providers' settings.
5. Apply database migrations through `0011_google_signup.sql` before deployment. Leave anonymous sign-ins disabled.

## What each role can do

| Role | Access |
|---|---|
| Visitor | Browse, search, check fit on their device, report, submit and subscribe. |
| Member | Save opportunities, receive optional reminders, create a calendar link and delete their account. |
| Editor | Create and edit drafts, verify opportunities, and publish within editorial policy. |
| Admin | Manage staff-only workflows and the additional actions gated by the admin role. |

Staff membership is granted by an operator in `public.staff`, using an existing, verified Grantbase member account. The collector remains a separate non-staff account.

## Account deletion

In Account, choose **Delete my account**. The service removes the Auth user and their member profile, savings and calendar link, detaches prior activity, and cancels pending email. The consent ledger is retained separately. Digest subscriptions have their own unsubscribe link.
