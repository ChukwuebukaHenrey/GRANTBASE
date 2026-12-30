# GrantBase staging research

The staging Research queue gives staff official links and short notes for manual review. **Start draft** copies the title and URL into an unsaved editor. Dismissed links stay suppressed until the 30-day cleanup. Source permissions and publication require their own approval workflows. [Research queue](https://grantbase-staging.pages.dev/admin?queue=research)

## Daily sequence in Nigeria

1. At 06:00 WAT the saved ChatGPT task looks for opportunities available to Nigerians. A completed day uses up to three searches, one for scholarships and two across a rotation of grants, internships, fellowships and hackathons. At 06:15 the task checks the receipt and retries if the day is still unclaimed. Both checks use the same ChatGPT account and connected Supabase app. Manage that connection in ChatGPT.
2. From 05:50 until just before 06:30, the database owner can call `app.submit_chatgpt_research(day, leads)` once per Lagos day. Read the date with `select app.research_status()`. Use a bound JSON parameter or encode UTF-8 JSON as validated hex before constructing SQL. The array holds up to ten objects with exactly `title` (up to 200 characters), `url` (official HTTPS, no fragment, up to 2,000 bytes) and `evidence` (a private factual note in the submitter’s own words, up to 600 characters). A completed search with no matches submits `[]`. A failed or incomplete search leaves the day unclaimed.
3. From 06:30 to 06:55 the database checks every five minutes. A missing receipt permits up to three attempts, each with a single-use ticket and an expiring lease. The free fallback rotates daily across scholarships, grants, internships and fellowships. It uses an explicit publisher allowlist and public search snippets. Each attempt can make one Tavily basic search and one Firecrawl web search when Tavily returns fewer than three usable leads or fails. The worker can save up to three leads with exact snippet quotes. Gemini is optional and qualifying leads survive model failure, omitted selections or missing credentials. Hackathon snapshots come from the separate Hack Club API. [Publisher scopes](../supabase/functions/automation/providers.ts) · [Hackathon sourcing](research/ACQUISITION.md)
4. After three failures the run is held. Between 07:00 and 07:55 WAT, checks close missed runs without issuing new requests. A valid late lease may finish first. Staff see its status even when there are no leads. An incident is queued when the scholarship jobs table exists. Existing publication, digest and review jobs run independently. [Telegram alert setup](scholarship-automation.md)

## Recover a missed run

Check `select app.research_now(), app.research_status()` on staging. A cron success alone only confirms the scheduler ran. A completed search needs a provider receipt. When a run is held, use a fresh search and check for existing URLs before attempting recovery.

From 07:05 until midnight Lagos time the database owner can call `app.recover_chatgpt_research(day, leads)` for that day using the same validated input as the morning handoff. A held run requires at least one new official link and a factual note. Use a bound parameter or validated UTF-8 hex. Keep the recorded day and attempts when recovering a run.

Read the status back. A successful recovery records `provider=chatgpt` and `recovered_at`, retains earlier attempts, usage and alerts, and adds leads to staff review. It leaves publications and subscriber mail untouched. If the response times out, check the status and queue before retrying. An older day stays in the incident history.

At 07:10 WAT the optional staging Telegram scheduler queues a single reminder if there are new undismissed research leads from the past 24 hours or live registrations due for review within 48 hours. Only counts and admin links go to the paired operator. Weekly renewals require a fresh check on the official page. To pause only the reminder, run `select cron.unschedule('staging-review-reminder')`. Reinstall `db/staging-automation.sql` to restore it when the Telegram scheduler is in use.

The optional Telegram discovery bridge can route eligible research and approved feed links to the paired owner for review. [Telegram intake setup](telegram-intake.md)

## Configuration

After staging dispatch and the reliability migrations, run `db/staging-operations.sql` and `db/staging-research.sql` on project `gucafmihsysrqftdeico`. Deploy the updated Edge function with `supabase functions deploy automation --project-ref gucafmihsysrqftdeico --no-verify-jwt`. Each route authenticates its own scoped requests. Only the staging URL enables research. The research route is independent of the Telegram flag. The installer schedules retention. Enable the separate fallback check after deploying the function.

```sql
select cron.schedule('research-fallback','*/5 5-6 * * *','select app.enqueue_research_tick()');
```

Set keys in [GrantBase Edge secrets](https://supabase.com/dashboard/project/gucafmihsysrqftdeico/functions/secrets). Keep billing and automatic overages disabled on free accounts. The switches in [.env.example](../.env.example) are explicit operator checks. They cannot inspect provider billing.

| Service | Settings | Maximum per day |
| --- | --- | --- |
| Primary search | `TAVILY_API_KEY`, `TAVILY_FREE_TIER_ENABLED=true` | 3 basic searches |
| Alternate search | `FIRECRAWL_API_KEY`, `FIRECRAWL_FREE_TIER_ENABLED=true` | 3 searches, 6 credits reserved |
| Optional Gemini | `GEMINI_API_KEY`, `GEMINI_FREE_TIER_ENABLED=true` | 3 requests on an unbilled project |

Enable at least one free search service. Provider usage is reserved before requests. The deployed entry point supplies only the free integration settings to research. Leave `DEEPSEEK_API_KEY` empty and `AI_MONTHLY_BUDGET_USD=0`. [Edge entry point](../supabase/functions/automation/index.ts)

## Verification and pause

- Check `select app.research_status()` in [staging SQL](https://supabase.com/dashboard/project/gucafmihsysrqftdeico/sql/new). Confirm the date and provider after the first unattended run. If the ChatGPT app requests authorisation, reconnect in ChatGPT. A task notification alone does not prove the receipt arrived.
- Run `node --test scripts/test/research*.test.ts` for rotation and provider behaviour. Run `npm run test:db` on a disposable database followed by `node scripts/test/automation-integration.mjs` for role restrictions, invalid batches, daily windows, replay, accounting and cleanup. The integration test uses simulated provider and bot responses.
- To pause both paths, pause the ChatGPT task and run `select cron.unschedule('research-fallback')`. Leave retention active. To resume, restore the cron entry above and re-enable the task. No catalogue rollback is needed.
