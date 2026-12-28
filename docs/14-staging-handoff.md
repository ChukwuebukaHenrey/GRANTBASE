# Staging handoff

## Application deadlines and staff review, 20 December 2026

- **Tracker** prioritises available listings. **Closing soon** includes unfinished applications due within seven days. **Closed or needs recheck** separates expired deadlines and lapsed registration checks. The selected view and filter survive a return from a listing in the same tab.
- **Drafts**, **In review** and **Weekly registration checks** support search and timing filters. Dates without a time sort by the end of that day in Lagos. A review date does not imply an application deadline. The staff links in [owner decisions](org/LAUNCH_DECISIONS.md) open one cycle through sign-in. The queue and status must match. Opening a link never approves anything.
- Apply [migration 0020](../db/migrations/0020_eligibility_review_recovery.sql) before relying on the pending count. An unfinished linked requirement remains visible for independent review after closure or quarantine. Verification leaves the hold, reports, application block and previous publication intact. Use the normal admin review before any republication. To roll back just the database change, restore the two function bodies from 0017 with `create or replace function`, retaining their existing privileges.
- **Search indexing** uses the configured site origin. Local and Pages preview builds request no indexing and omit the sitemap directive from robots.txt. Check the generated sitemap against open listings before using a public domain. Closed listings remain accessible by link. Private workspace, staff and application redirect URLs stay out of the sitemap.
- **Dependency watch** on 20 December found four moderate npm results through Astro, SVGO and css-what. Repeat `npm audit --omit=dev` when SVGO supports the patched parser. The current automated forced fix downgrades Astro across two major versions.

## Student and staff audit fixes (19 Dec 2026)

Staging includes migrations 0016 and 0017. The deployment branch is `feat/automated-source-collection`. The dispatcher uses a one-use ticket and stays available for catalogue builds while email is paused.

- **Saved applications.** A Save action can resume in the same browser for 15 minutes after sign-in. Existing saves retain their application stage. Returning in the same tab within two hours of Apply offers a progress update for saved applications. The member must explicitly choose a stage.
- **Editorial review.** Save the draft and its source quotes together. A conflicting revision requires reloading. For a supported partial rule, select a saved eligibility quote and enter the criterion. Another signed-in staff member independently enters the requirement before publication. Editing or removing the quote invalidates verification. Existing verified publications remain live until republished. No eligibility rule is inferred from catalogue text.
- **Staging switches.** Build with the `PUBLIC_STAGING_*` feature flags in [.env.example](../.env.example) disabled until the corresponding controlled checks pass. Only use the public Turnstile key on Pages. Store the Supabase service key on the staging Worker. No private keys belong in browser code.
- **Rehearsal.** Use a disposable local Postgres instance. Set `PGHOST` to its Unix socket directory and run `bash scripts/test-student-load.sh`. It creates its own temporary database and checks 1,000 synthetic journeys with 25 concurrent connections, private saves, retried saves, stage updates and reminder planning. It does not measure hosted authentication, real email delivery or concurrent browser capacity.
- **Recovery.** If the new interface fails, roll Pages back to the last working staging deployment. The new draft RPCs are additive. Keep the database protections in place and check the catalogue and job status before resuming editorial work.

## Scheduler and dispatcher (18 Dec 2026)

Project `gucafmihsysrqftdeico` has the application tracker migration 0015. It uses seven jobs in [db/cron.sql](../db/cron.sql). The Pages project `grantbase-staging` builds branch `feat/automated-source-collection`. GitHub's `site_build` event targets production. Keep it out of staging.

### Recreate or redeploy

1. In the staging SQL editor, enable `pg_cron` and `pg_net` with `create extension if not exists pg_cron;` and `create extension if not exists pg_net with schema extensions;`. Apply [staging-dispatch.sql](../db/staging-dispatch.sql) as postgres on this project only. Next apply [staging-go.sql](../db/staging-go.sql), then [staging-email-context.sql](../db/staging-email-context.sql) before deploying the dispatcher. Reapply staging-go.sql after changing URL validation or risk rules. It rebuilds a private table of eligible links from approved versions and installs the publication trigger in the same transaction. Every lookup rechecks current status, expiry, verification, domain, risk and blocks. If an eligible link is missing, investigate the stored version and hash before rebuilding. Wait for the PostgREST schema reload before dispatching mail.
2. Run `bash scripts/bundle-dispatcher.sh`, then `deno run --allow-env --node-modules-dir=manual tests/dispatcher-smoke.ts` after installing dependencies. Deploy with `supabase functions deploy dispatcher --project-ref gucafmihsysrqftdeico --no-verify-jwt`. The function authenticates each request itself. Staging consumes a SHA-256 digest through a service-only RPC. The random bearer is usable once for 60 seconds. This avoids a persistent secret in the pg_net queue.
3. Apply [db/cron.sql](../db/cron.sql). Check that the dispatch command is `select app.enqueue_staging_dispatch()`. To pause it, run `select cron.alter_job(jobid, active := false) from cron.job where jobname='dispatch';`. Use true to resume.
4. In Cloudflare Pages → grantbase-staging → Settings → Builds → Deploy hooks, create a hook for `feat/automated-source-collection`. Save the full URL in Supabase Edge Function secrets as `STAGING_PAGES_HOOK`. Treat the URL as a credential. After a test publish, check the build row, Cloudflare deployment status and /catalogue-meta.json. An accepted hook alone does not prove deployment.
5. For email, configure a verified Brevo sender, `BREVO_API_KEY`, `MAIL_FROM` and a shared `UNSUBSCRIBE_SECRET` matching the staging Worker. Leave `STAGING_ENABLE_EMAIL` unset for reminders only. Setting it to `true` allows all email templates, including queued retries.

### Verify in the SQL editor

```sql
select j.jobname, j.active, j.schedule, r.status, r.end_time
from cron.job j left join lateral (
  select status, end_time from cron.job_run_details
  where jobid = j.jobid order by start_time desc limit 1
) r on true order by j.jobname;

-- An HTTP request runs after commit. Read its response in a separate query.
select app.enqueue_staging_dispatch();
-- Replace 123 with the returned request ID.
select status_code, error_msg, content from net._http_response where id = 123;
select channel, status, count(*) from public.outbox group by 1,2;
```

HTTP 200 confirms authenticated invocation. Check `buildsEnabled` and `emailEnabled` independently. A paused response means neither channel will claim rows. Never log the queue headers.

### Check one reminder before enabling regular delivery

The authenticated staging dispatcher reports `readiness` booleans for the provider key, sender, unsubscribe secret and delivery switch. These indicate configuration only. Keep `STAGING_ENABLE_EMAIL` off for this check.

1. Apply [staging-reminder-check.sql](../db/staging-reminder-check.sql) after staging dispatch and deploy the bundled dispatcher. The function is private to the database owner. It selects the next published, timed deadline. The administrator must be confirmed, unsuppressed and have the same address as the verified `MAIL_FROM`.
2. In the staging SQL editor run `select app.enqueue_staging_reminder_check('<approved-admin-id>'::uuid, false)`. This creates a single-use ticket valid for 60 seconds. Only the sandbox receives the request. The regular queue and account preferences are untouched.
3. Look up the returned number with `select status_code, content::jsonb ->> 'check' as mode, content::jsonb ->> 'accepted' as accepted from net._http_response where id = <request-id>`. Expect 200, sandbox and true. A 403 can indicate that the sender does not match the administrator.
4. With that administrator's permission, use `true` once for one labelled test to the sender's own inbox. Verify receipt and the listing and settings links. Provider acceptance alone does not confirm delivery. Check the inbox and provider logs before repeating a request with an uncertain result.

### Enable only deadline reminders

Apply [staging-reminder-delivery.sql](../db/staging-reminder-delivery.sql) on the staging project after 0021 and staging dispatch. The switch starts off. Reapplying the script preserves its value. Deploy the bundled dispatcher and verify that `emailMode` is `off`. Check sender delivery, consent, opt-out and bounce handling before enabling.

1. Review pending, sending and uncertain email deliveries. Check for existing saved opportunities with reminder preferences. Resolve anything unexpected first.
2. As the database owner, run `update app.staging_mail_controls set reminders_enabled = true where singleton`. The planner runs hourly at minute 07. Every five minutes the dispatcher checks the switch and claims only eligible deadline reminders. The final handoff checks consent, the saved opportunity, the current deadline and address suppression.
3. Run `select app.enqueue_staging_dispatch()` and check the corresponding response. Expect HTTP 200, `emailMode="reminders"`, `emailEnabled=true`, `readiness.delivery=false` and zero failures. The delivery field reports the broader email switch. An empty queue yields zero sends.
4. Set `PUBLIC_STAGING_REMINDERS_ENABLED=true` on the staging Pages project and rebuild its staging branch. Check both /account and /notifications for `data-paused="false"` on their reminder controls. Keep the digest disabled.

To pause new claims, run `update app.staging_mail_controls set reminders_enabled = false where singleton` with the broader switch still off. Check for `emailMode="off"`, remove the Pages flag and rebuild. Previously claimed messages can still finish. Check their status before resuming.

### Protect published listings

Apply migrations 0022 through 0025 in order. Run [production-catalogue-guard.sql](../db/production-catalogue-guard.sql) on hosted databases after the migrations. This step keeps test markers and reserved links out of approved snapshots. Local fixtures intentionally use reserved domains. Test 110 checks the hosted guard separately with a rollback.

- A publication now keeps its original programme and organisation references. Older approvals remain on their original listings. An editor reusing text on another intake may need a fresh independent review.
- Check exact destinations on shared services and payment pages. If a verified organiser uses a hosted form, use the existing admin approval flow for the exact link. A domain alone does not establish ownership of every form.
- For two open scam reports from separate networks on a single UTC day, check **Admin → Quarantined**. The incident count refreshes when a staff member returns to the tab or changes a listing. Network identifiers are approximate. Review reports and evidence before reinstating a listing. IPv6 sources now share a /64 limit. Previous hashes expire on the existing schedule.

### Test weekly digests separately

Apply migrations 0022 through 0024 and the staging reminder scripts. Apply [staging-digest-delivery.sql](../db/staging-digest-delivery.sql) and [staging-digest-check.sql](../db/staging-digest-check.sql) to staging only. Deploy the matching Worker, dispatcher and Pages build. Newly created switches start disabled. Existing switches keep their value.

1. Leave `STAGING_ENABLE_EMAIL` unset. Check `select public.staging_digest_enabled(), public.staging_reminders_enabled()`. While the digest is disabled, staging refuses new subscriptions. Existing confirmation and unsubscribe links still work.
2. Run `select app.enqueue_staging_digest_check()` as the database owner. Check the request ID using the response query above. Expect HTTP 200 and sandbox acceptance for four messages covering the daily and weekly confirmation and digest templates. Each request uses the Brevo drop header and a reserved invalid recipient. No regular queue or subscription is touched.
3. Before releasing subscriptions, review every pending confirmation, digest and active recipient. Use a consenting test inbox to verify the confirmation button, the email content and one-click unsubscribe. Opening a confirmation link alone must leave consent unchanged. Verify the account no longer appears in the active subscribers after opting out.
4. For a controlled release, use `update app.staging_mail_controls set digest_enabled = true where singleton`. With reminders enabled, verify `emailMode="reminders+digest"`. Confirmations and weekly issues use the remaining capacity after reminders. Only after verification, set `PUBLIC_STAGING_DIGEST_ENABLED=true` on staging Pages, rebuild and verify /subscribe.

To stop new subscriptions and claims, set `digest_enabled` back to false and remove the corresponding Pages flag, then rebuild. The deadline reminder switch stays independent. Check already handed messages before retrying. A digest with a mismatched unsubscribe token is withheld. Check the Worker and dispatcher secret pair before retrying it.

### Staging email prerequisites

The scheduled dispatcher and Worker are separate. Before enabling email, configure the Worker service key, IP hash, Turnstile, unsubscribe and email webhook secrets from `.env.example`. Pages forwards form posts, confirmation, unsubscribe and calendar requests to `grantbase-edge-staging` through the `STAGING_EDGE` binding. Unconfigured routes return 503. Keep public forms and recurring private calendar links paused until verified.

1. Under **Workers & Pages → grantbase-edge-staging → Settings → Variables and Secrets**, store `SUPABASE_SERVICE_KEY` from the staging Supabase project as a Worker secret. Keep it out of Pages and browser code. Set `IP_HASH_SECRET` on the Worker. Use the same `UNSUBSCRIBE_SECRET` on the Worker and dispatcher. Set `EMAIL_WEBHOOK_SECRET` on the Worker and verify the provider callback before enabling sends.
   - Apply `0021_email_unsubscribe.sql` before deploying the Worker. In [Brevo Webhooks](https://app.brevo.com/app-store/webhooks), edit the existing staging outbound webhook or add it once. Use `https://grantbase-staging.pages.dev/webhooks/email`, **Token** authentication with the raw `EMAIL_WEBHOOK_SECRET` value, and **Send one at a time**. Select only **Invalid**, **Blocked**, **Complaint**, **Hard Bounced** and **Unsubscribed** under **Transactional email**. [Brevo setup instructions](https://help.brevo.com/hc/en-us/articles/27824932835474-Create-outbound-webhooks-to-send-real-time-data-from-Brevo-to-an-external-app).
   - Staging rejects URL keys. Anonymous and incorrect bearer requests must return 401. Send an **Unsubscribed** test request from the event menu. Check for a successful callback and use a controlled test address to verify that optional email stops and a later opt-in survives a retry. Separately verify bounce suppression before enabling delivery. Do not test bounces on a real recipient.
   - Run `deno run --allow-env --node-modules-dir=manual tests/dispatcher-smoke.ts` after bundling. The offline test checks a cancelled handoff, one simulated delivery, and links to the staging listing, application route and reminder settings. The dispatcher replaces the default catalogue origin only on staging. Keep `STAGING_ENABLE_EMAIL` off during the test.
2. Bind `RATE_LIMITER` on the staging Worker. Set up Turnstile for `grantbase-staging.pages.dev`, store `TURNSTILE_SECRET` on the Worker and verify the form action and hostname. Set `PUBLIC_TURNSTILE_SITE_KEY` on grantbase-staging Pages only when ready to accept submissions. Rebuild and test the staging forms with controlled inputs.
   - For a prefilled check, generate a random lowercase UUID and put its SHA-256 hex digest into the Pages build variable `PUBLIC_STAGING_SUBMISSION_CHECK`. Rebuild while submissions are paused. Open `/submit#check=<uuid>` in a fresh tab, complete the real Turnstile check and submit once. The fragment only selects a sample form. The Worker still requires the configured action and hostname.
   - Match the returned S-number to the sample in the editor queue. Remove only the matching unreviewed test submission. Clear `PUBLIC_STAGING_SUBMISSION_CHECK`, set `PUBLIC_STAGING_SUBMISSIONS_ENABLED=true` and rebuild after success. Verify ordinary visitors see the form. Keep the separate general forms flag off until reports and enquiries pass.
3. Check calendar links using a test member. Verify that a rotated link stops working before setting `PUBLIC_STAGING_CALENDAR_ENABLED=true` on Pages. Single-event calendar downloads work independently.
4. Test confirmation, unsubscribe, reminder consent and suppression with a controlled inbox. Review pending recipients before enabling regular delivery.

### Recovery drill

On an isolated local Postgres instance run `npm run test:db` followed by `bash scripts/test-restore.sh`. The first command recreates the fixture database. The second streams its dump to a temporary database and compares cycle and public catalogue hashes plus publication, member, outbox and job counts. CI repeats the drill. A real hosted backup restore still needs a separate recovery environment.

## Source collection (2 Dec 2026)

### Verified on staging

- At 19:18 UTC, a Cloudflare scheduled invocation signed into Supabase as the dedicated non-staff collector, polled the [Grantbase-owned RSS fixture](../tests/fixtures/staging-source-feed.xml), and recorded one fictional lead. The feed reported `ok`.
- The collector account could not read the lead. A temporary staging admin acting through the same functions as the editor console could read and dismiss it. The fixture was paused, its allowlist binding was removed, and the temporary admin account was removed. No listing draft was created.
- The live Worker `grantbase-edge-staging` is back on the `*/15 * * * *` schedule. It has `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SOURCE_COLLECTOR_EMAIL`, and `SOURCE_COLLECTOR_PASSWORD` in Cloudflare secrets. The key binding uses the staging Supabase publishable key. The collector password was generated for the Worker and rotated directly on the existing staging Auth record.
- The Worker compatibility flag `fetch_redirect_error` is set on staging and in Wrangler config on `main` and the feature branch. The flag lets the collector reject redirects on its Auth and feed requests. The legacy Supabase key was rejected with a 401, while the publishable key authenticated the collector and its database calls.
- Staging Pages is at https://grantbase-staging.pages.dev. The staging Supabase project is `gucafmihsysrqftdeico`, with migrations through `0010_source_collection.sql`.

### Enable the first publisher feed

1. Confirm the existing `admin` is the owner’s verified staging account in `public.staff` as described in [Accounts and sign-in](04-auth.md). Keep the collector outside `public.staff`. Test delivery of a staging Auth email separately if the owner has trouble signing in.
2. Document publisher permission and have the owner approve a feed in the editor console. Opportunity Desk and Opportunities For Africans remain candidates. Grantbase does not control `grantbase.ng`. Use a Grantbase-controlled contact URL if including one in the collector User-Agent for publisher feeds.
3. Set `SOURCE_FEED_URLS` on `grantbase-edge-staging` to the exact approved HTTPS feed URL. The collector exits before signing in when the allowlist is empty.
4. Observe a scheduled check in **Source feeds** and inspect its private **Collected leads**. Staff verify each real lead against the organiser before publishing. See the [source collection runbook](13-sources.md#scheduled-feed-collection).

## Testing the staging deploy hook

With an empty staging queue, run the following in the Grantbase SQL editor. It requests a fresh catalogue build without changing a listing. The dispatcher processes all eligible queued work, so check pending rows before running it.

```sql
select app.enqueue_build('staging-hook-test');
select app.enqueue_staging_dispatch();
```

Use the returned request ID in the response query above. Expect HTTP 200, `buildsEnabled=true`, one build and zero failures. Check Cloudflare Pages for a new successful deployment of the staging branch before recording a pass.

## Brevo checks

- For sign-in codes, use the SMTP login and SMTP key from Brevo → SMTP & API → SMTP in Supabase Auth → SMTP settings. Use `smtp-relay.brevo.com`, port 587, STARTTLS and an active sender. Install the [email code template](../emails/supabase-magic-link.html) for both confirmation and magic links. Disable email link tracking for sign-in links.
- For reminders and digests use a separate API key. To validate the request format, run `npm run brevo:check` with `BREVO_API_KEY` and `MAIL_FROM` supplied by a local secret manager. The check uses [Brevo sandbox mode](https://developers.brevo.com/docs/using-sandbox-mode) with a synthetic recipient. It never reads the outbox or requests delivery. Supabase secrets are separate from local environment variables.

## Staging application links and catalogue checks (18 Dec 2026)

The Pages host has no custom Worker route. Its [staging handler](../functions/go/%5Bcycle%5D.ts) serves GET and HEAD requests under `/go/` on `grantbase-staging.pages.dev` only. Apply [staging-go.sql](../db/staging-go.sql) after staging dispatch. Pages uses the same public Supabase URL and publishable key as the site. No service key is needed.

- Staging reminders, daily and weekly digests and their isolated checks use the service-only `staging_email_context` RPC. When the resolver refuses a destination, both the HTML and plain text link to the listing alone. If the RPC is missing, fix the installation before retrying. Production still uses `email_context` with the Worker.
- The resolver allows only an unexpired, published, low-risk listing on its verified organisation domain, with no blocklist entry. An unknown ID or a refused destination returns 410. A 503 means the status could not be checked. Inspect the `X-Grantbase-Link` response header. Never follow redirects from the Supabase RPC itself.
- This route has no click accounting, elevated-risk interstitials or third-party application redirects. Keep production on the Worker. When moving staging to a Worker route, retire the Pages handler and its dedicated SQL functions together.
- For an unconfirmed cost, leave the fee checkbox clear and record a short caveat in the fee note. The listing shows the note, omits the free claim from structured data and stays out of the no-fee filter.
- Check the live catalogue count, Discover links, version, name, date in WAT, organiser URL and fee against the approved snapshots. Follow each Apply link to the organiser before marking the versions live.

## First publisher requests

[Opportunity Desk](https://opportunitydesk.org/contact/) lists `info@opportunitydesk.org`. [Opportunities For Africans](https://www.opportunitiesforafricans.com/contact-us/) lists a Gmail address for public enquiries. The old info address bounced. Both organisations have already been contacted. Gmail Sent shows two copies to the replacement address. Check for replies before any follow-up. See the [source acquisition plan](research/ACQUISITION.md). Keep the reply and any limits on retention, attribution, commercial use or polling frequency. The current collector keeps titles, links, item IDs and discovery dates for editorial review. It checks each approved feed daily by default and does not retrieve article bodies.

> May Grantbase check your RSS or Atom feed once daily and store each item's title, link, ID and discovery date for private editorial review? We verify opportunities with organisers and write our own public listings. Please confirm permission in writing, the exact feed URL and any attribution, retention or usage conditions.

Until permission is documented, leave these feeds disabled. Once the terms are compatible, record written permission in **Source feeds** and set the identical URL in the staging Worker's `SOURCE_FEED_URLS`. Check the first run before approving any lead.

## Staging reliability update, 19 December 2026

See the [release protocol](org/STAGING_RELEASE.md). Apply migrations 0018 and 0019 for delivery and report handling. Deploy the staging Worker with its existing secret bindings, rate limits and schedule. Bundle the dispatcher and run its offline smoke tests before deploying it with the existing one-use ticket checks.

### Scheduled editorial review

Apply [staging-hack-club.sql](../db/staging-hack-club.sql) after staging dispatch. At 06:15 WAT daily the staging dispatcher reads the documented [Hack Club Hackathons API](https://hackathons.hackclub.com/data/) and replaces a single private snapshot. Admins can open **Hackathons** to review upcoming online, hybrid and Nigerian events. The console links the required credit. Event dates never supply application deadlines. The API requires a separate purpose-bound ticket and cannot trigger deliveries. The staff route falls back to an on-demand check after 26 hours. To pause polling use `select cron.alter_job(jobid, active := false) from cron.job where jobname='hack-club-review';`. Keep Devpost out of automatic collection. See [manual entry conditions and outstanding requests](research/ACQUISITION.md#devpost-manual-entries).

### Health and release checks

Apply [staging-health.sql](../db/staging-health.sql) after the source setup. A single scheduled GET every five minutes checks the public catalogue metadata two minutes after dispatch. The operations check follows two minutes later. The separate Cloudflare watchdog still runs every 15 minutes. To check now run `select app.probe_staging();` and then in a new transaction `select app.staging_health();`. A pending response needs time to arrive. Monitoring is separate from provider delivery and external alerts. Pages staging runs type checks and unit tests before building. Empty catalogues are blocked.

### Controlled form checks

On 20 December 2026, one test enquiry and one test report matched the expected markers in staging. Both samples were removed. The staging build retired the selector and enabled the ordinary forms. All eight published listings showed the report control. The later reminder release used the separate switch above. Digests remain paused.

Use the same one-time public selector procedure described above for submissions. Keep the general forms flag off. With the digest configured in `PUBLIC_STAGING_SUBMISSION_CHECK`, use `/advertise#check=<uuid>` and `/p/<published-slug>#check=<uuid>`. The selector loads a sample. The normal Turnstile, action and hostname checks still run. Verify the exact QA marker and reference in the enquiry queue and the matching **other** report. Clear only the matching test records after review. Remove the selector, enable the general forms flag only after both checks and confirm the digest and reminders remain separately gated.

## Admin analytics rollout

1. Apply `db/migrations/0031_usage.sql` to staging. Check the existing staging Worker has its Supabase bindings, `IP_HASH_SECRET`, `SITE_ORIGIN` and `RATE_LIMITER`.
2. Deploy the reviewed Worker to staging with `npm run deploy:staging --workspace @grantbase/worker`. Release Pages from the reviewed staging branch with its existing `STAGING_EDGE` binding. No new key or quota plan is required.
3. In a normal browser, visit Discover, search once and open a listing. Check that `/api/usage` returns 204 and that the appropriate totals increase in **Editor console → Analytics**. Confirm a signed-out tab sees only the access gate. A 204 alone can also mean an ignored bot or privacy signal.
4. If needed, restore the previous Pages build and Worker version. Leave the private counters in place during rollback. A reporting outage must never interrupt browsing.
