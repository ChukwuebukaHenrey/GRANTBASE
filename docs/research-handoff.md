# GrantBase staging research

The [Research queue](https://grantbase-staging.pages.dev/admin?queue=research) is for staff. A lead is a public link and short evidence for manual review. **Start draft** copies only the title and URL into an unsaved editor. Dismissed links stay suppressed until the 30-day cleanup. No research provider can grant source permissions, approve a candidate, publish or trigger a mailing.

## Daily sequence in Nigeria

1. At 06:00 WAT a scheduled ChatGPT task searches for open scholarships available to Nigerians. It runs under the account's plan and connected Supabase app. Never copy a ChatGPT session, password or OpenAI API key into GrantBase.
2. From 05:50 until just before 06:30, the database owner can call `app.submit_chatgpt_research(day, leads)` once per Lagos day. Read the date from `select app.research_status()`. Use a bound JSON parameter or encode UTF-8 JSON as validated hex before constructing SQL. The array holds up to ten objects with exactly `title` (200 characters), `url` (official HTTPS, no fragment, 2,000 bytes) and `evidence` (600 characters of quoted public evidence). A completed search with no matches submits `[]`. A failed or incomplete search must leave the day unclaimed.
3. From 06:30 to 06:55 the database checks every five minutes. A missing receipt permits up to three attempts, each with a single-use ticket and an expiring lease. The fallback tries Tavily basic search then Firecrawl web search if needed. It uses public snippets from six explicit domains, with no page crawling. DeepSeek gets first choice of those snippets when funded. Gemini takes over on missing configuration, exhausted budget, rate limits or unusable answers. If neither model is enabled the worker skips search too.
4. The worker accepts only matching source titles, URLs and quoted evidence. After three failures the run is held. Between 07:00 and 07:55 WAT, checks close missed runs without issuing new requests. A valid late lease may finish first. Staff see its status even when there are no leads. An incident is queued when the scholarship jobs table exists. Telegram delivery requires separate [bot setup](scholarship-automation.md). Existing publication, digest and review jobs run independently.

## Configuration

After staging dispatch and the reliability migrations, run `db/staging-operations.sql` and `db/staging-research.sql` on project `gucafmihsysrqftdeico`. Deploy the updated Edge function with `supabase functions deploy automation --project-ref gucafmihsysrqftdeico --no-verify-jwt`. Each route authenticates its own scoped requests. Only the staging URL enables research. The research route is independent of the Telegram flag. The installer schedules retention. Enable the separate fallback check after deploying the function.

```sql
select cron.schedule('research-fallback','*/5 5-6 * * *','select app.enqueue_research_tick()');
```

Set keys in [GrantBase Edge secrets](https://supabase.com/dashboard/project/gucafmihsysrqftdeico/functions/secrets). Keep billing and automatic overages disabled on free accounts. The switches in [.env.example](../.env.example) are explicit operator checks. They cannot inspect provider billing.

| Service | Settings | Maximum per day |
| --- | --- | --- |
| Primary search for fallbacks | `TAVILY_API_KEY`, `TAVILY_FREE_TIER_ENABLED=true` | 3 basic searches |
| Alternate search | `FIRECRAWL_API_KEY`, `FIRECRAWL_FREE_TIER_ENABLED=true` | 3 searches, 6 credits reserved |
| DeepSeek | `DEEPSEEK_API_KEY`, `AI_MONTHLY_BUDGET_USD=0` | Disabled at zero, even with a key |
| Gemini | `GEMINI_API_KEY`, `GEMINI_FREE_TIER_ENABLED=true` | 3 requests on an unbilled project |

For zero additional spend, leave the budget at zero and pair an enabled free search service with Gemini. A positive budget is a separate decision to allow paid DeepSeek requests. The database reserves 3,200 microdollars before each call and never refunds an unknown outcome. It rejects monthly settings above USD 2. The reservation is an estimate at the documented token rates in `providers.ts`. Recheck rates and provider-side billing controls before enabling. Never rely on the estimate as a provider-enforced spending limit.

## Verification and pause

- Check `select app.research_status()` in [staging SQL](https://supabase.com/dashboard/project/gucafmihsysrqftdeico/sql/new). Confirm the date and provider after the first unattended run. If the ChatGPT app requests authorisation, reconnect in ChatGPT. A task notification alone does not prove the receipt arrived.
- The SQL suite exercises role restrictions, invalid batches, daily windows, duplicate delivery, accounting and cleanup. Run `npm run test:db` on a disposable database followed by `node scripts/test/automation-integration.mjs`. The provider and bot responses are simulated. Verify live providers only after configuring their keys.
- To pause both paths, pause the ChatGPT task and run `select cron.unschedule('research-fallback')`. Leave retention active. To resume, restore the cron entry above and re-enable the task. No catalogue rollback is needed.
