# GrantBase private link intake

Review the [product rules](../.agents/skills/design-principles/SKILL.md), [scorecard](../.agents/skills/project-goals/SKILL.md) and [research](../.agents/skills/empirical-research/SKILL.md) before enabling a source. This change targets the staging project only.

## Owner workflow

Paste one to five space-separated public HTTPS URLs into the bot's private chat. Only the configured owner can queue or decide. Open the official notice from the card and check the details before tapping Approve. Reject records a reason. Use /status for the last five links. The receipt, reading update and draft verdict precede publication. The URL appears only after an independent read of the canonical page confirms the latest visible version, its critical facts and the rendered instructions. A delayed build remains pending. A missing or changed destination, conflicting deadline or unclear source goes to review.

```text
Owner paste → webhook secret + private sender + SQL admin binding → replay-safe queue
 → exact permission → optional secondary link → single authorised official page
 → visible lines → eligibility, costs, deadlines, application route → independent SQL gate
 → owner decision → locked publication + build outbox → Pages + Pagefind
 → canonical HTML verification → owner live receipt
```

Ingestion uses deterministic patterns. It is intentionally conservative. It recognises bounded English notices with explicit conditions, one verified organiser, an affirmative Nigeria or worldwide statement, clear fields of study, supported funding and no application fee. It distinguishes an application from nomination or referee submission. Date-only records carry no assumed time. An unambiguous timed deadline retains its UTC instant and WAT display. Today’s deadlines, non-standard prose, ambiguous costs, conflicting conditions, unclear routes and pages requiring scripts need review. A same-host application link must be explicitly named for direct submission. A syntactically valid link does not guarantee the portal is accepting applications.

## Staging rollout

1. After code review, publish the site from the existing staging branch. Apply migrations 0032 and 0033 in order to the staging project. Existing listings are untouched. No automatic permission grants.
2. Deploy the matching automation and bundled dispatcher Edge Functions. Confirm that the project’s existing secrets are set, without printing them. The platform supplies SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. The bot uses TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_CHAT_ID, TELEGRAM_WEBHOOK_SECRET, SITE_ORIGIN=https://grantbase-staging.pages.dev and SCHOLARSHIP_AUTOMATION_ENABLED=true. Preserve the staging STAGING_PAGES_HOOK. Leave AI_EXTRACTION_ENABLED=false and AI_MONTHLY_BUDGET_USD=0. The new path calls no inference or search services. The deployed research entry point ignores paid keys and paid budgets.
3. Keep staging-dispatch.sql and staging-release.sql installed. Reapply db/staging-go.sql and db/staging-automation.sql and apply db/staging-telegram-intake.sql. The scheduler checks every 15 seconds. Only due work triggers an HTTP request. Fast release probes last at most three minutes after approval and never drain email. The existing five-minute schedules remain the fallback. Ordinary Pages build and platform quotas still apply.
4. Use the existing bound administrator. With the same bot settings in a trusted shell, register message and callback delivery. Never place values in command history, source control or chat.

```sh
supabase functions deploy automation --project-ref gucafmihsysrqftdeico --no-verify-jwt
bash scripts/bundle-dispatcher.sh
supabase functions deploy dispatcher --project-ref gucafmihsysrqftdeico --no-verify-jwt
node scripts/register-telegram.ts
```

The webhook checks Telegram's secret and owner identity. Internal ticks require a scoped single-use ticket. The intake table retains a chat hash, replay and work identifiers, timestamps, permitted public links and operational state for up to 14 days plus the cleanup interval. It discards unregistered URLs and does not store raw messages, names, profiles or page bodies. The editorial record retains approved links, field evidence and the decision. Student checklist progress is local to the browser and version. Clearing site data removes it.

5. Review the terms and permission note for each exact URL. For a verified primary page, use the owner-only app.enable_intake_page(source_id). This reserves the page for the stricter guide checks and prevents duplicate cards from the older scanner. For a secondary lead with independent written or contractual permission, use app.enable_intake_lead(source_id). A lead can point to an approved destination. Its prose never supplies evidence. Verify public.telegram_intake_sources() as owner. Deactivate a source to withdraw access.
6. Send /status first. Test one unapproved URL and confirm zero fetches and no publication. Run five distinct eligible cases as the real owner. Measure every item from Telegram sent_at through verified_live_at, including decision time. Count refused, duplicated, delayed and unavailable entries separately. Do not retire the independent daily discovery workflow until this rollout proves it replaces that work.

```sql
select state, count(*), max(ceil(extract(epoch from verified_live_at - sent_at)))
  filter (where state='live') as worst_seconds
from app.telegram_progress
where sent_at > now() - interval '1 day'
group by state;
```

Pause new work by unscheduling telegram-intake and telegram-release, then restore the previous webhook registration and Edge release. Leave the retention job in place. Pause any affected source before investigating ambiguous results. Do not reset public data or pending email.

## Evidence and acceptance on 29 December 2026

The baseline was a read-only public snapshot and aggregate staging checks. The implementation was exercised offline with the actual handler, PostgreSQL RPCs, Astro build, local HTTP server and Chromium. Telegram transport and the provider page were synthetic. No real user decision, delivery, published listing, latency or provider charge can be inferred from that rehearsal.

| Goal | Baseline | Local result | Remaining proof |
| --- | --- | --- | --- |
| Less than 180 seconds from paste | No intake handler | Verified URL withheld on missing HTML and changed facts, steps, route or warning | Five real Telegram sends, decisions and live receipts |
| Specific how-to steps for every listing | 0 of 39 structured guides | 39 version-bound guides with 130 cited steps rendered at 320, 360 and 1320 pixels | Recheck each action against the current official page after rollout |
| Zero unsupported facts | 21 of 148 field groups lack dedicated citations | All 21 gaps concern application cost. Each has a note, none qualifies as confirmed free. New records need source lines | Full line-level review of historical claims |
| Zero bad submissions accepted | 0 of 9 malformed SQL controls accepted | SQL, parser and browser refusal tests pass with a positive control | One real refused Telegram link |
| Zero marginal spend | No live publications to measure | Zero paid services invoked in the intake test | Compare real service usage with new live receipts |

Run the scorecard on a fresh approved catalogue export. It returns nonzero when missing citations or missing guides need investigation. Do not interpret a structural citation count as a factual accuracy score.

```sh
node scripts/intake-scorecard.ts apps/site/src/data/catalogue.json
npm run typecheck
npm test
npm run check:intake
TEST_DB=grantbase_test npm run test:db
TEST_DB=grantbase_test node scripts/test/automation-integration.mjs
TEST_DB=grantbase_test node scripts/test/intake-browser.mjs
npm run test:e2e:build
npm run test:e2e:strict -- tests/e2e/application-guide.spec.ts
```

Use a disposable local Postgres server for the database tests. The database harness recreates its test database. Knip covers the intake workspace. A temporary unused source file was detected as a negative control. Repository-wide dead-code elimination is outside this check.

## Editorial task comparison

The old pages provided facts and a link. The new checklists make a first action, a dependency and the next destination visible. These are editorial checks on the exact approved versions. They do not measure student outcomes or claim every competing site is less helpful.

| Example | Concrete task now visible |
| --- | --- |
| MEXT Nigeria | Check the teaching experience cutoff and prepare the physical embassy submission to Abuja. |
| Manchester Global Futures | Secure the qualifying unconditional offer before looking for the emailed scholarship form. |
| InterMaths | Use the degree application for funding and plan the referee step. |
| ISTA scientific internships | Identify a group scientist and prepare the CV, motivation and proposed dates. |
| NNPC and TotalEnergies | Check the degree class, recency and NYSC completion before using the scholarship portal. |

## Rights review

The [structural study](../.agents/skills/empirical-research/SKILL.md) records the examples. No third-party images, fonts, logos or page prose were added. The saved [Eiffel observations](../scripts/test/fixtures/intake/eiffel-observations.json) record factual dates and line positions in the inspected Markdown exports. The HTML regression fixture is original test material. Raw third-party pages were excluded in the absence of redistribution rights.

| Publisher | Finding and handling |
| --- | --- |
| Campus France | Terms of Use linked on its homepage restrict reproduction and deep links. No automated collection or public programme deep link. 6 January 2027 is for institutions. No current student cutoff established. |
| SmartyAcad | Footer refers to Dixcover Hub. Its disclaimer returned an invalid host certificate. No permission established. |
| [Opportunity Desk](https://opportunitydesk.org/disclaimer/) | The disclaimer does not warrant third-party accuracy or establish automatic reuse rights. |
| [Scholars4Dev](https://www.scholars4dev.com/about/copyright/) | Reproduction or commercial reuse requires permission. |
| [AfterSchoolAfrica](https://www.afterschoolafrica.com/privacy-policy/) | Copyright is reserved. No automatic collection permission established. |

The staging registry had 80 active official pages with permission status unknown and zero enabled automated scholarship sources. A human paste does not confer reuse permission. Withhold publication until the current student route and explicit collection basis are confirmed.

## Verification record

On 29 December 2026 the final local database suite emitted 1,163 positive test notices, including 50 intake checks. The database-backed browser run confirmed one publication on an owner approval, no publication on refusal, rejection of six altered page variants, a 320px checklist with reload persistence, and both staging and production redirect handlers returning the approved portal via HTTP 302. All external calls in that run were replaced with fixtures. The Node suite passed 373 tests. TypeScript, Astro checks, Knip on the intake workspace and both offline Edge smoke suites passed. GitHub runs the full browser matrix for the PR.

The accelerated release path keeps the newest version in every bounded check and rotates older rows at both polling intervals. The two high-frequency jobs prune their own successful history after 24 hours and failed history after seven days. The existing daily scanner cannot issue a less complete card for an intake-only official page.
