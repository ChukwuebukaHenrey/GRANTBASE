# Staging source collection handoff

Updated 2026-12-02

## Verified on staging

- At 19:18 UTC, a Cloudflare scheduled invocation signed into Supabase as the dedicated non-staff collector, polled the [Grantbase-owned RSS fixture](../tests/fixtures/staging-source-feed.xml), and recorded one fictional lead. The feed reported `ok`.
- The collector account could not read the lead. A temporary staging admin acting through the same functions as the editor console could read and dismiss it. The fixture was paused, its allowlist binding was removed, and the temporary admin account was removed. No listing draft was created.
- The live Worker `grantbase-edge-staging` is back on the `*/15 * * * *` schedule. It has `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SOURCE_COLLECTOR_EMAIL`, and `SOURCE_COLLECTOR_PASSWORD` in Cloudflare secrets. The key binding uses the staging Supabase publishable key. The collector password was generated for the Worker and rotated directly on the existing staging Auth record.
- The Worker compatibility flag `fetch_redirect_error` is set on staging and in Wrangler config on `main` and the feature branch. The flag lets the collector reject redirects on its Auth and feed requests. The legacy Supabase key was rejected with a 401, while the publishable key authenticated the collector and its database calls.
- Staging Pages is at https://grantbase-staging.pages.dev. The staging Supabase project is `gucafmihsysrqftdeico`, with migrations through `0010_source_collection.sql`.

## Enable the first publisher feed

1. Identify the owner's separate, confirmed staging Auth user and grant that user the `admin` role in `public.staff` as described in [Accounts and sign-in](04-auth.md). Keep the collector outside `public.staff`. Test delivery of a staging Auth email separately if the owner has trouble signing in.
2. Document publisher permission and have the owner approve a feed in the editor console. Opportunity Desk and Opportunities For Africans remain candidates. Grantbase does not control `grantbase.ng`. Use a Grantbase-controlled contact URL if including one in the collector User-Agent for publisher feeds.
3. Set `SOURCE_FEED_URLS` on `grantbase-edge-staging` to the exact approved HTTPS feed URL. The collector exits before signing in when the allowlist is empty.
4. Observe a scheduled check in **Source feeds** and inspect its private **Collected leads**. Staff verify each real lead against the organiser before publishing. See the [source collection runbook](13-sources.md#scheduled-feed-collection).
