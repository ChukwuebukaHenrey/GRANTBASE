# Staging source collection handoff

Updated: 2026-12-02

## Current state

- The feature branch was merged to `main`. Commit `b91508f` configures the staging Worker with `workers_dev = true`, no custom-domain routes, staging Pages as its site origin, and a 15-minute cron.
- Staging Pages URL: https://grantbase-staging.pages.dev
- Staging Supabase project: `gucafmihsysrqftdeico`; migrations through `0010_source_collection.sql` were applied.
- A confirmed Auth user with adult metadata and no staff role is registered in `app.source_collector`.
- Worker secret bindings now include `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SOURCE_COLLECTOR_EMAIL`. Do not print or commit their values.
- Supabase shows the registered collector has a password. `SOURCE_COLLECTOR_PASSWORD` is still missing from the staging Worker. The user reports configuring Supabase SMTP with Brevo. Successful delivery has not been verified.
- No RSS sources are registered in staging. The opportunitydesk.org and opportunitiesforafricans.com feeds remain pending publisher permission and explicit admin approval. Do not enable either feed until both conditions are satisfied.
- The connected Cloudflare account has no `grantbase.ng` DNS zone. The user says they do not own that domain. Do not change its DNS or use it as an authenticated sender domain.
- Cloudflare confirms an active staging Worker deployment and an active `*/15 * * * *` cron. Staging Pages serves the feature branch.
- Staging has one Auth user, the non-staff collector. A separate confirmed Auth user needs the `admin` role before anyone can approve a feed in the editor console.

## Next steps

1. Save the existing collector password as `SOURCE_COLLECTOR_PASSWORD` on `grantbase-edge-staging` and deploy the change. If the operator does not know the password, use the [Supabase Auth Admin API](https://supabase.com/docs/reference/javascript/auth-admin-updateuserbyid) from a trusted server-side environment to set it directly. The staging `/auth/callback` page handles sign-in and has no password reset form. Keep credentials in secret settings.
2. Identify the owner's separate, confirmed staging Auth user and grant that user `admin` in `public.staff` using the procedure in [Accounts and sign-in](04-auth.md). The collector must remain outside `public.staff`.
3. Document publisher permission for a candidate feed and have the owner approve it in the editor console. A temporary Grantbase-owned feed with a fictional item can exercise the staging pipeline once approved. Set `SOURCE_FEED_URLS` to the exact approved HTTPS feed URL.
4. Observe the next scheduled run in **Source feeds** and confirm that **Collected leads** shows the expected private lead. Publisher leads still require staff verification with the organiser before publishing.

## Operational notes

- Feed collection is scheduled every 15 minutes and polls up to five due feeds per run.
- Supabase's built-in email provider previously returned `429 email rate limit exceeded` after repeated requests. Avoid repeated retries. Verify custom SMTP separately with one successful Auth email.
- An empty `SOURCE_FEED_URLS` causes the collector to exit before signing in. An active cron alone does not prove collection.
- The collector currently references `grantbase.ng` in its User-Agent. Use a Grantbase-controlled contact page before polling third-party publishers.
- The source collector account is restricted and non-staff. Leads stay private until accepted and converted to drafts; normal verification and publishing gates still apply.
