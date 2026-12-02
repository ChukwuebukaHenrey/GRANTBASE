# Staging source collection handoff

Updated: 2026-12-02

## Current state

- The feature branch was merged to `main`. Commit `b91508f` configures the staging Worker with `workers_dev = true`, no custom-domain routes, staging Pages as its site origin, and a 15-minute cron.
- Staging Pages URL: https://grantbase-staging.pages.dev
- Staging Supabase project: `gucafmihsysrqftdeico`; migrations through `0010_source_collection.sql` were applied.
- A confirmed Auth user with adult metadata and no staff role is registered in `app.source_collector`.
- Worker secret bindings now include `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SOURCE_COLLECTOR_EMAIL`. Do not print or commit their values.
- `SOURCE_COLLECTOR_PASSWORD` is not configured yet. The user reports configuring Supabase SMTP with Brevo, but successful delivery has not been verified.
- No RSS sources are registered in staging. The opportunitydesk.org and opportunitiesforafricans.com feeds remain pending publisher permission and explicit admin approval. Do not enable either feed until both conditions are satisfied.
- The connected Cloudflare account has no `grantbase.ng` DNS zone. The user says they do not own that domain. Do not change its DNS or use it as an authenticated sender domain.
- A successful Cloudflare Worker Build was reported earlier for the feature branch. Verify the currently active staging deployment after adding the missing password secret.

## Next steps

1. Request one password-recovery email for the collector after confirming Brevo SMTP is enabled in the staging Supabase Auth settings. Complete the reset in the inbox the user controls.
2. Add `SOURCE_COLLECTOR_PASSWORD` as a Cloudflare secret on `grantbase-edge-staging`. Never put the value in chat or source control.
3. Deploy the staging Worker after the secret is present, then verify the active version and cron schedule.
4. Obtain publisher permission for a candidate feed and have an admin approve it in the editor console. Add only that exact approved feed URL.
5. Run/observe the scheduled collector and confirm leads appear in the private queue. Keep leads unpublished until staff verify details with the organiser.

## Operational notes

- Feed collection is scheduled every 15 minutes and polls up to five due feeds per run.
- Supabase's built-in email provider previously returned `429 email rate limit exceeded` after repeated requests. Avoid repeated retries. Custom SMTP must be verified by one successful recovery email.
- The source collector account is restricted and non-staff. Leads stay private until accepted and converted to drafts; normal verification and publishing gates still apply.
