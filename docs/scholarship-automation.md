# GrantBase scholarship automation

For the separate ChatGPT and model fallback queue, see [staging research](research-handoff.md). The grant catalogue stays usable while automation is disabled. No paid plan, OpenAI key, Firecrawl credits, hosted AI agent or extra queue is required.

## Staging setup

1. Finish [the reliability rollout](reliability.md). In [GrantBase SQL Editor](https://supabase.com/dashboard/project/gucafmihsysrqftdeico/sql/new) apply migrations 0029 and 0030 in order, then reapply `db/staging-daily-digest.sql` and `db/staging-operations.sql`. Keep the existing dispatch, release verification, health, weekly and retention jobs. Check the existing mail switches with `select * from app.staging_mail_controls`. The owner can enable opted-in digest delivery with `update app.staging_mail_controls set digest_enabled=true where singleton`. Keep STAGING_ENABLE_EMAIL=false for scoped delivery.
2. Create a dedicated staging bot via [BotFather](https://t.me/BotFather). Start a private chat. Before registering a webhook, send /start and run this on a trusted machine where TELEGRAM_BOT_TOKEN is set. It prints the private chat IDs only. Use your own ID.
   ```sh
   node --input-type=module -e 'const r=await fetch("https://api.telegram.org/bot"+process.env.TELEGRAM_BOT_TOKEN+"/getUpdates"); const {result}=await r.json(); console.log([...new Set((result||[]).flatMap(({message:m})=>m?.chat.type==="private"&&m.from.id===m.chat.id?[m.chat.id]:[]))])'
   ```
3. Put the settings below in [GrantBase Edge secrets](https://supabase.com/dashboard/project/gucafmihsysrqftdeico/settings/functions) and a private, ignored `.env.local` on your own device. Generate TELEGRAM_WEBHOOK_SECRET with `openssl rand -hex 32`. Never put tokens in SQL or a support message.
   - TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_CHAT_ID and TELEGRAM_WEBHOOK_SECRET
   - SITE_ORIGIN=https://grantbase-staging.pages.dev and SCHOLARSHIP_AUTOMATION_ENABLED=true
   - On the device only, SUPABASE_URL=https://gucafmihsysrqftdeico.supabase.co. Supabase supplies SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to the function.
   - Keep AI_EXTRACTION_ENABLED=false unless this is a verified Workers **Free** account. To opt in set it true and provide CLOUDFLARE_ACCOUNT_ID and a separate least-privilege CLOUDFLARE_AI_TOKEN. No model key is required for the default path.
   - The existing dispatcher uses STAGING_PAGES_HOOK, BREVO_API_KEY with account read and mail send access, MAIL_FROM, UNSUBSCRIBE_SECRET, EMAIL_DAILY_CAP=275 and DIGEST_DAILY_CAP=200. Retain existing unrelated secrets.
4. Bind the private chat to an existing GrantBase admin once as the database owner. Check `select user_id from public.staff where role='admin'` and replace both placeholders. This grants no new staff role.
   ```sql
   select app.bind_scholarship_admin(app.sha256_hex('<numeric private chat ID>'), '<admin user UUID>'::uuid);
   ```
5. From the project root deploy and register. The handler authenticates callbacks with the Telegram secret, private chat, sender, bot and single-use card nonce. The tick endpoint accepts only a short-lived, scope-specific job ticket. Registration refuses to replace a different webhook.
   ```sh
   supabase functions deploy automation --project-ref gucafmihsysrqftdeico --no-verify-jwt
   node --env-file=.env.local scripts/register-telegram.ts
   ```
6. Run `db/staging-automation.sql` in the staging SQL Editor. Reapplying it retains the queue. The staging bot receives existing operational incidents. For GitHub failed production deployments, set TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID in [the GitHub production environment](https://github.com/ChukwuebukaHenrey/GRANTBASE/settings/environments). Deploy alerts send the run link only, with no private records or log details. The production workflow takes effect only on its deployed branch.

## Source permission and editorial review

Run `select * from public.scholarship_sources()` as owner to see exactly which URLs the scheduler can read. An empty result means discovery waits. No permissions are inferred. Use a primary source with an active record, verified organiser, exact permitted HTTPS URL and documented terms of service, written permission or partner agreement. The project excludes Devpost, shared hosts, manual-only and revoked sources. Never turn on a source to get around missing consent.

- For one official HTML or JSON-LD page, record permission and the verified organisation through the existing source workflow, then opt in with `select app.enable_scholarship_page('<source UUID>'::uuid)`. Reauthorise if the organisation, source URL or permission changes.
- For a genuinely authorised RSS feed use the signed-in admin feed approval workflow. Link the resulting source to its verified organiser, mark it primary and confirm it appears in the owner query. The parser does not fetch individual entry links. Each approval must have evidence on the permitted source.
- Review the official source before tapping Approve. Only a high-confidence, fee-free candidate with quoted Nigerian or worldwide eligibility, all fields, funding, organiser and future deadline can use one-tap publication. Other candidates have an editor link and Reject. Use the normal editor for a manual review. Rejection requires a reason and suppresses the same URL and intake. Buttons expire after 24 hours and become invalid when evidence or permissions change.

## Operations and limits

- Cron plans one check per eligible source per UTC day, and takes one due job every five minutes. That is at most 288 tasks per day including cards, alerts and retries. Public documents are capped at 256 KiB and eight results per fetch. No raw page is stored. Completed jobs, stale reviews and cron history expire after 14 days. The system retains approval records and rejection keys. New scans stop at 400 MiB database size. Check the full database and unrelated storage in Supabase before the free limit.
- Free AI suggestions use at most six attempts per UTC day for incomplete HTML. Rate limits and outages go to manual review. They never approve a fact. [Workers Free](https://developers.cloudflare.com/workers-ai/platform/pricing/) has a shared 10,000-neuron daily limit. Paid accounts can incur overages and must leave this option off.
- One approval creates a normal publication and queues a build. Unclaimed builds coalesce. A later approval after handoff gets another job. Static site and search counts change on successful rebuild. [Pages Free](https://developers.cloudflare.com/pages/platform/limits/) limits the account to 500 builds per month. Keep space for ordinary code changes. Hook acceptance alone never qualifies a listing for delivery.
- Confirmed daily readers rotate by last handoff at 07:00 Lagos time. Unseen verified listings carry over seven days. Weekly and daily issues share at most 200 digest sends within 275 automated sends per rolling day. Capacity constraints can delay or skip an issue. Suppression, unsubscribe, freshness and approval state are rechecked before handoff.
- Retries back off for 5, 10 and 20 minutes. A lost lease expires after three minutes. The fourth failure creates one alert. Telegram failures, stuck jobs, storage pressure and stalled schedules reach the existing independent watchdog. Check `select app.scholarship_healthy()`, `select kind,failed,count(*) from app.scholarship_job group by 1,2` and the [daily queue](https://grantbase-staging.pages.dev/admin?queue=daily). If Telegram is offline use the signed watchdog email relay.
- To pause, set SCHOLARSHIP_AUTOMATION_ENABLED=false and run `select cron.unschedule('scholarship-automation')`. Monitoring records the pause as an outage. Leave the existing digest and catalogue jobs alone. Resume by restoring the flag and reapplying the installer. Rotate the webhook secret and rerun registration if compromised.

## Verify without sending anything

After the [Phase 1 checks](reliability.md), run `node scripts/test/automation-integration.mjs` with the same disposable PostgreSQL environment. The integration fixture rolls back and denies external access through injected transports. CI also runs the Edge entry point with Deno network permission disabled. Test 125 covers the real publisher, 126 tests 1,000 opted-in readers and 127 covers leases, retries, retention, quota and build handoffs.
