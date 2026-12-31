# GrantBase private link intake

Review the [product rules](../.agents/skills/design-principles/SKILL.md), [scorecard](../.agents/skills/project-goals/SKILL.md) and [research](../.agents/skills/empirical-research/SKILL.md) before enabling a source. This change targets the staging project only.

## Owner workflow

Paste one to five space-separated public HTTPS links in the bot’s private chat. The bot requires the configured sender, private chat, webhook secret and current admin binding. A link alone grants no access. A new publisher page opens **Check the publisher’s terms**. For a restricted application form, find the current announcement on the organiser’s site. Copy the highlighted `/notice REF` from the card, add a space and the announcement URL, then send them together. The bot has not read the notice yet.

1. Confirm the publisher and check that reading its policy is permitted. Use the reference from the card, the actual same-host policy URL and the name as it appears on the notice. Use `official` for the organiser, or `lead` for a directory. These are illustrative commands using reserved example hosts.

   ```text
   /source 12ab34cd official https://fund.example.org/terms Study Fund
   /source 56cd78ef lead https://directory.example.org/copyright Award Index
   ```

2. The bot checks robots.txt and terms for automated reading and commercial reuse. Where the publisher granted written permission separately, append a space, `|`, a space and an existing non-private reference such as `PERMIT-123`. This is an owner attestation. The bot cannot independently authenticate an agreement. Keep the agreement outside Telegram. Conflicting restrictions still block access. Verify the publisher, permission to use the specific pages, retain private evidence and link publicly before accepting.
3. Tap **Allow this page** or **Allow this folder**. The latter covers only the displayed path and descendants on that exact host. It never covers the whole host or other subdomains. A grant lasts 30 days and applies only to owner submissions under that publisher and role. It never enables scheduled scraping. The reading message includes a `/revoke` command for that grant. Changed policy requires fresh review. Never extend a grant beyond the rights you actually have.
4. A directory must identify one clearly labelled official HTTPS link. The bot asks separately about that organiser if necessary. Directory text never supplies facts. Both URLs stay on file. Multiple destinations, redirects and ambiguous handoffs need the official notice pasted directly.
5. Check the partial draft and its line references. Confirm a proposed subject or fee correction only when the official page supports it. Each choice is tied to the page fingerprint and checked again. Missing required facts cannot be filled with arbitrary text or overridden by tapping Approve. Send a clearer official notice when there is no supported correction. An undisclosed fee remains unknown. A positive fee requires a supported currency and amount. There is no automatic “free” default.
6. Check the final card against the official page, including the student cutoff, conditions, costs and application route. **Approve** is separate from source permission. **Reject** records the reason. The bot rechecks new permissions and the official page, then SQL validates the evidence before committing. A changed page invalidates the card. Paste it again for a fresh review. A temporary read failure leaves the approval retryable. Decisions and command references expire after 24 hours. Use `/status` to see the last five links.
7. The canonical link is sent only when an independent read confirms the public version, facts and instructions. A missing or inconsistent build remains unverified.

```text
Owner paste → private, replay-safe queue → policy and source decision
 → optional directory → separately permitted organiser
 → official facts and line numbers → optional pinned correction
 → SQL gate → owner decision → source recheck → locked publication and build outbox
 → Pages and Pagefind → independent canonical HTML verification → owner receipt
```

The extractor uses deterministic English patterns. It recognises selected scholarship, grant, internship and fellowship notices, worldwide or explicit Nigerian eligibility, named subjects, costs and benefits, application materials, direct, email, nomination and referee routes. Ambiguous conditions are held. Date-only notices keep an unspecified time. Supported timed deadlines keep their UTC instant and WAT display. Line numbers refer to normalised visible blocks on the captured official HTML. The portal itself is never submitted to or tested for accepting applications.

## Individual reviews of existing listings

An operator can queue a private card for a specific saved cycle. This flow does not fetch the site, grant source permissions, enable monitoring or consume a paid API. The Telegram owner checks the evidence manually.

1. Open **Official page**. Confirm the organiser, student eligibility, current intake, closing time, charges, application route and permission to use the facts and link. Where the page is a directory, find the exact programme. If a detail differs, leave the card pending and correct the listing first.
2. A prepared card shows the application guide immediately. **Publish now** confirms that exact review and queues the staging rebuild in one tap. On older cards, **Approve** shows the final check in the same message. Approve alone leaves it hidden. **Reject** records a rejection for this revision and removes the decision buttons. It never takes a published page down. An existing publication gets links and a feedback option.
3. Compare the displayed evidence with the page today. **Verified · Publish** attests that the shown facts and exact links are current and permitted. When indicated, this also verifies the specified organiser and domain. For an undated listing it records the owner's check of the displayed opening evidence and starts the seven-day recheck window. It does not grant ongoing collection rights.
4. The final tap publishes the approved snapshot and queues the normal staging rebuild. A new page can take time to appear. A changed record, unsafe link, missing proof, policy hold or expired decision cannot be published from the card. An active hold needs independent resolution. Leave an uncertain listing hidden.

Initial cards expire after seven days. Final confirmation is valid for at most 24 hours after approval and never extends the initial deadline. Only the paired private owner can decide. Repeated taps return the original receipt without adding another publication.

For staging, apply migration 0043, update the automation Edge Function and apply the staging automation installer before queueing. The database owner calls `app.queue_cycle_review(cycle_id, prompt, batch_name)` with a checked cycle UUID, a specific question and a stable batch name. The existing scheduler delivers quiet cards. A repeated batch skips the same cycle. Retry a terminal delivery failure with a fresh batch only after checking its receipt. Changed records need fresh review. No organisation, contact or student account receives review messages.

### One-tap publishing

After applying migrations 0047 and 0048, deploy the matching automation function. In the paired private Telegram chat, send `/reviews`. Select a listing to receive its current card. A replacement keyboard takes effect after a successful Telegram delivery. Use the newest card. Opening a card does not extend its expiry or approve anything. If a message fails, use `/reviews` again.

The same owner can open the saved draft in the admin editor and press **Publish now** in **Publishing checklist** without ticking the six manual boxes. This confirms the organiser when required, the source and permissions, eligibility, charges, open intake and prepared instructions. The ordinary checklist remains available. Unsaved edits, an unissued or outdated review, missing instructions, a hold or unresolved feedback prevent this shortcut. A refusal leaves the draft unpublished. After resolving a note, tap **Publish now** separately.

### Confirming application steps

Apply migration 0045 before the new handler. The database owner prepares the numbered instructions privately with `app.prepare_review_steps(review_id, guide)` for the unchanged review. Each step uses the official URL. A source labelled `Reference #2 · deadline` links to the second saved citation only if the field matches. Keep the reference order from the cycle. Prepare a new review if the facts change.

**Approve** shows the proposed steps. If instructions are missing, **Refresh preview** checks again. A final button sent before the steps were added first displays the new preview. Read it before tapping **Verified · Publish**. Only the confirmed revision enters the public snapshot.

### Preparation, documents and payment

With migration 0046 a review guide can also contain `preparation`, `documents` and `beforeFunding`. Each optional section holds one to four items with the same text, official URL and reference label as a step. Keep these sections within the existing 1,600-character guide budget. The owner sees them in Telegram before the final tap. The confirmed snapshot supplies the student page. Older cards still display their conditions under **Before you apply**.

Use **Documents to prepare** for material needed at application. Requirements such as an admission offer needed before submitting belong in preparation. Reserve **Before you receive funding** for additional checks after application. Keep absent information absent and never infer a requirement from an opportunity category.

## Private listing feedback

Reply to an old card or receipt, tap **Give feedback** on a new card, or send `/feedback` and choose the listing. Reply to the prompt with up to 800 characters. For example, “Move this to internships” or “The application form says closed.” Use `/cancel` to leave the prompt. Exclude personal details and credentials.

The bot matches the exact review where available and asks you to choose if the reference is ambiguous. It records a private issue for the paired owner, classifies it by topic and suggests the next check. **Open feedback** lists these notes, with links to edit the record, add context or resolve an issue. Check the official page and correct any errors before tapping **Resolve**. Repeated updates cannot create duplicate issues.

An unresolved note pauses both one-tap publishing routes and the older final review. Feedback never changes a category, reverses a decision, hides a published page or approves a listing. Resolving a note does not publish. Resolved notes older than 30 days are pruned on the next save. Telegram keeps its own chat history.

Apply migration 0044 and refresh the staging automation installer before deploying the corresponding Telegram handler. The optional `feedback_menu` job delivers one quiet picker to the paired owner.

## Email from a review card

1. Tap **Open email draft** in Telegram. Review the recipient, subject and message, then tap **Open email app**. This opens your device’s default email composer. Choose Gmail if prompted.
2. If Telegram blocks the handoff, choose **Open in browser** from its menu. If any fields are blank, return to the draft and use the separate **Copy** buttons. Reopening the Telegram link reconstructs the draft. Edits in your mail app stay there.
3. Review the account before sending. For a permission request, send `/requested REF` only after you send the email. Opening a draft never sends mail, creates a Gmail account draft, marks a request sent or grants access.

These role addresses were checked on 30 December 2026. The linked team name opens the official contact page. Only reviewed contacts in `supabase/functions/automation/contacts.ts` receive a compose button. Unknown publishers retain the copyable draft. Telegram controls and private references stay out of the compose URL.

| Recipient | Scope |
| --- | --- |
| [WebEditors@kent.ac.uk](https://www.kent.ac.uk/legal/copyright) | University of Kent website reuse |
| [copyright@lboro.ac.uk](https://www.lboro.ac.uk/services/library/copyright/copyright-policy/) | Loughborough University copyright and licensing enquiries |
| [Contact@nlng.com](https://www.nlng.com/contact-us) | NLNG general enquiries, to request the UGSS announcement |

### Staging email page

Deploy the static `grantbase-compose-staging` Cloudflare Worker before the Telegram update. Build the ES module with `node --input-type=module -e "import {buildWorker} from './ops/compose/build.mjs'; process.stdout.write(await buildWorker())" > /tmp/grantbase-compose.mjs`. Use the staging workers.dev address in `contacts.ts`, with no secrets, bindings or schedules. Rebuild both deployments whenever the templates change.

The page accepts a reviewed public university URL or the NLNG template identifier in a URL fragment. It creates a native `mailto:` link on the device, with no redirect, analytics, account login, external fonts or server-side draft storage. Telegram receives only an HTTPS button. An explicit second tap is needed to open the mail app. Test on a phone by comparing all three fields and returning to the page before sending anything.

## Scheduled discovery on staging

The [daily search](research-handoff.md) and approved RSS feeds supply private leads. Every 15 minutes the staging scheduler checks recent links from the last seven Lagos dates, with permitted pages first. It queues at most ten per Lagos day, including at most two requests for new source rights. Automatic prompts for the same host are spaced at least seven days apart. Listings from Hack Club’s API stay in the [credited staff queue](https://grantbase-staging.pages.dev/admin?queue=hackathons). Event dates alone do not establish application deadlines.

- **Permission needed** links to a page awaiting review. Tap **Draft request** to preview a private email. Copy only the subject and the separate email block into your mail app. If you already have permission, tap **Check terms** or send **/policy REF** for the steps above. Neither button grants access, contacts a publisher or approves a listing. A scheduled access card explicitly asks for recurring access. Confirm the publisher and the commercial rights for the entire chosen scope, including repeat access for 30 days. An earlier chat-only permission does not become recurring.
- **Ready for approval** shows the proposed category, costs, deadline, cited facts, steps and organiser link. Research notes never fill those fields. Tap **Approve** to check the evidence again and publish, or **Reject** and select a reason. If a fact is missing or the page changes, the listing stays out of the catalogue. Approval creates one publication and queues the ordinary build. The bot releases the URL after the deployed page matches. Student notifications remain subject to consent, the digest schedule and daily limits.
- **/pipeline** shows the last check in WAT, limits, backlog, delivery issues and configured free search providers. Configuration does not prove credits or availability. **/status** shows recent progress. **/permissions** lists up to five outstanding reviews, prioritising overdue requests.
- **/draft REF** prepares a permission request or follow-up in your private chat. Check the scope and send it yourself. **/requested REF** records that you sent it. The scheduler reminds you after seven days if it is still pending. **/declined REF** suppresses future automatic requests for that host, using a private hash. No message is sent to a publisher and tracking cannot grant rights.
- Prompts expire after 24 hours. Use **/refresh REF** on an expired original request while the lead and its private ticket remain available, within the daily limits. A new official URL needs its own policy review. Ticket history lasts 14 days, research leads 30 days. Keep written permission outside Telegram.

### Enabling and verifying the bridge

On staging only, after 0037 and the existing dispatch, operations, automation and Telegram schedulers, apply `db/migrations/0038_verified_path.sql`, reapply `db/staging-research.sql`, and install `db/staging-research-intake.sql`. Deploy the matching automation function before enabling. The schedules run in Supabase. No new credential, paid model, outgoing email or automatic publisher authorisation is required.

```sql
select app.set_research_intake(true);
select app.run_research_intake();
select app.research_intake_status();
```

Use `select app.set_research_intake(false)` to stop new scheduled intake and pending discovery approvals. Existing manual intake and releases already approved stay active. A new bot owner requires a fresh opt-in. Keep the old scheduler and retention jobs in place. The private ticket response headers `X-GrantBase-Search` and `X-GrantBase-Lookup` report provider names or switch status only.

Run `npm run test:db` on a disposable local database and then `node scripts/test/automation-integration.mjs` and `node scripts/test/intake-browser.mjs`. They run the real worker and SQL with isolated provider responses, including the first discovery permission, a duplicate approval, a second listing in the same folder, rejection and a suppressed retry. Live acceptance still requires a permitted source and the owner’s actual decision.

## When the link is an application form

A public SurveyMonkey or SurveyMonkey Apply URL is a private lead. The worker skips the form, its policies and its DNS lookup. It checks approved organiser records locally. For the NLNG Apply tenant it can also look for an announcement on `nlng.com` or `www.nlng.com`. UGSS uses a fixed undergraduate scholarship query. Unrecognised tenants stay local unless you explicitly request a public search. A policy refusal, a permanent HTTP refusal or an ambiguous directory link can also lead to **Alternative source**.

1. Check the publisher, programme and cycle. **Review notice 1** selects a possible notice. Each button is bound to this private review and expires after 24 hours. A search result has no evidentiary value. The [NLNG background pages](research/COMPETITORS.md) disagree on award amounts. Require a current, specific notice before approving.
2. If the match is wrong, send one of the following commands using your eight-character reference. Use the exact publisher domain, including `www` where applicable. `/find` shares the supplied public topic and domain with enabled search providers. Never include personal information. `/notice` attaches a public HTML page, preserving the original lead. PDFs and application portals cannot supply evidence.

   ```text
   /find 12ab34cd www.nlng.com NLNG Undergraduate Scholarship
   /notice 12ab34cd https://fund.example.org/announcements/award
   /facts 12ab34cd Award name | Nigerian students | Tuition | ? | 2027-02-15 | Prepare your transcript
   ```

3. `/facts` produces an **Unverified** preview using short notes in your own words. Use `?` for missing information. GrantBase checks the held reference, formats recognised dates and flags obvious gaps. The notes stay out of the database and evidence pipeline. Telegram can retain chat history. No approval button is available for notes.
4. Complete the fresh `/source … official` permission check on the selected notice, then check the final card before tapping **Approve**. Approval rechecks the notice and permissions. If the organiser links the exact original `*.smapply.io/prog/…` or `*.smapply.ca/prog/…` programme, verified instructions can direct students to that link on the organiser’s page. The public destination remains the organiser notice. A different external form stays on hold.

### Search controls and permissions

- Registry matching, `/facts` and `/notice` work with no external search service. The staging Edge Function reads `INTAKE_SEARCH_ENABLED=true` plus `TAVILY_FREE_TIER_ENABLED=true` and `TAVILY_API_KEY` for basic search. Optional fallback uses `FIRECRAWL_FREE_TIER_ENABLED=true` and `FIRECRAWL_API_KEY`. Leave flags off unless the account is on a free plan with billing and automatic top-ups disabled. These are Edge secrets. No new bot or webhook is needed.
- The new search path uses neither model inference nor scraping. It requests up to three web results and keeps only screened URL choices. The pasted URL, chat identifier, notes, credentials and page contents are excluded from the search query. The public topic is stored privately while pending and cleared when the result is held. Neither search excerpts nor provider titles can populate a draft.
- Local safety ceilings for this intake path are 4 Tavily units per Lagos day and 50 per calendar month, plus 4 Firecrawl units per day and 40 total across all months. A basic search reserves one Tavily unit or two Firecrawl units before I/O. These are application limits, not verified account balances. Other account activity, including the separate scheduled research path, can exhaust free credits sooner. Each explicit search has one attempt per provider across retries. Rate limits, missing keys and empty results leave a usable manual path. Disable external lookup by switching `INTAKE_SEARCH_ENABLED` off.
- [SurveyMonkey Apply terms](https://www.surveymonkey.com/mp/legal/apply-smapply-tos/) and [acceptable uses](https://www.surveymonkey.com/mp/legal/acceptable-uses-policy/) inform the no-read policy. This feature confers no permission to read or reproduce another site. A search hit, directory, general education overview or owner note cannot substitute for a permitted current notice.

### Measured limits

See the [before-and-after benchmark](research/INTAKE_EXTRACTION_BENCHMARK.md). On eight captured official notices PR 19 produced zero review drafts. The revised extractor returned eight partials. With private review guidance two of four development notices and zero of four held-out notices contained an actionable step. All four held-out notices had closed windows. None of the eight was ready for approval. Expired cutoffs detected by the intake handler stop before approval. A parser partial in this study does not imply that Telegram would present an expired notice as open. The separate 16 reconstructions and the synthetic positive workflow are not real open-page success measurements.

### Copyright, privacy and software

- Accept only public HTTPS paths. Recognised UTM tags are removed. Query-dependent pages, fragments, credentials, shorteners, shared hosts, private networks, scripts needed for content, IPv6-only sites, redirects and responses above 256 KiB are unsupported. The production reader requests IPv4 answers from Cloudflare DNS over HTTPS, sending only the hostname. It checks every address and pins the connection while preserving TLS verification. A missing robots file (404) does not grant reuse rights. Restricted indexing, blocked paths, restrictive terms and unclear permission stay held. No robot or terms check constitutes legal clearance.
- New grants record the approving administrator, host, role, path, duration, policy URL and fingerprint, and any agreement reference. Review work uses the existing hash of the Telegram chat ID and the 14-day work retention policy. Public links awaiting permission are now retained in that private queue. No raw Telegram messages, publisher HTML, applicant documents or agreement bodies are needed. Private field excerpts, source provenance, grants and editorial decisions have separate lifetimes from the work queue. Do not paste private URLs. Telegram retains its own chat history.
- Publish factual identifiers and independently written summaries and steps. New public listings omit the private source excerpts. No publisher logos, page captures, images or copied article prose are included in the change. The code uses built-in Node modules and the existing MIT-licensed ultrahtml and fast-xml-parser packages. No new dependency, paid inference or hosted job was added. External search is opt-in and limited to existing free-tier providers. Free hosting quotas and publisher availability still apply.
- The local integration test substitutes Telegram, DNS/network transport and publisher responses. It exercises the handler, disposable PostgreSQL, both approval decisions, static site generation, browser checklist and the release verifier. Real Edge networking, provider policies, Telegram delivery, staging latency and marginal live cost require an approved deployment.


## Staging rollout

1. After approval, apply `0036_owner_alternatives.sql` and `0037_intake_discovery.sql` in order on a database already at 0035. Deploy the matching automation function. For an upgrade from PR 19, apply 0034 and 0035 first and also release the matching site and verifier. Pause new intake during the change. Existing listings are untouched. No automatic permission grants.
2. For a fresh installation, deploy both the automation and bundled dispatcher Edge Functions. Confirm that the project’s existing secrets are set, without printing them. The platform supplies SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. The bot uses TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_CHAT_ID, TELEGRAM_WEBHOOK_SECRET, SITE_ORIGIN=https://grantbase-staging.pages.dev and SCHOLARSHIP_AUTOMATION_ENABLED=true. Preserve the staging STAGING_PAGES_HOOK. Leave AI_EXTRACTION_ENABLED=false and AI_MONTHLY_BUDGET_USD=0. The alternative path needs no model. Search settings are optional as described above. The deployed research entry point ignores paid keys and paid budgets.
3. Existing PR 20 installations can keep the current cron jobs and webhook and continue at step 6. For a fresh installation, keep staging-dispatch.sql and staging-release.sql installed. Reapply db/staging-go.sql and db/staging-automation.sql and apply db/staging-telegram-intake.sql. The scheduler checks every 15 seconds. Only due work triggers an HTTP request. Fast release probes last at most three minutes after approval and never drain email. The existing five-minute schedules remain the fallback. Ordinary Pages build and platform quotas still apply.
4. Use the existing bound administrator. With the same bot settings in a trusted shell, register message and callback delivery. Never place values in command history, source control or chat.

```sh
supabase functions deploy automation --project-ref gucafmihsysrqftdeico --no-verify-jwt
bash scripts/bundle-dispatcher.sh
supabase functions deploy dispatcher --project-ref gucafmihsysrqftdeico --no-verify-jwt
node scripts/register-telegram.ts
```

5. Existing exact permissions remain available through the earlier registry. No SQL registration is needed for a new chat source. Never use the written-permission field to circumvent publisher restrictions.
6. Send `/status` first. Test one new link and confirm that no notice was read before permission. Verify policy checks and the production reader on an explicitly permitted host. Check withdrawal before publication. Only with separate publication approval run five eligible real cases and time them from Telegram `sent_at` through `verified_live_at`, including owner decisions. Count refusals, duplicates, delays and unavailable entries separately.

```sql
select state, count(*), max(ceil(extract(epoch from verified_live_at - sent_at)))
  filter (where state='live') as worst_seconds
from app.telegram_progress
where sent_at > now() - interval '1 day'
group by state;
```

Pause new work by unscheduling telegram-intake and telegram-release, then restore the previous webhook registration and Edge release. Leave the retention job in place. Pause any affected source before investigating ambiguous results. Do not reset public data or pending email.

## Historical PR 19 evidence on 29 December 2026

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

## PR 19 verification record

On 29 December 2026 the final local database suite emitted 1,163 positive test notices, including 50 intake checks. The database-backed browser run confirmed one publication on an owner approval, no publication on refusal, rejection of six altered page variants, a 320px checklist with reload persistence, and both staging and production redirect handlers returning the approved portal via HTTP 302. All external calls in that run were replaced with fixtures. The Node suite passed 373 tests. TypeScript, Astro checks, Knip on the intake workspace and both offline Edge smoke suites passed. GitHub runs the full browser matrix for the PR.

The accelerated release path keeps the newest version in every bounded check and rotates older rows at both polling intervals. The two high-frequency jobs prune their own successful history after 24 hours and failed history after seven days. The existing daily scanner cannot issue a less complete card for an intake-only official page.

## Owner acceptance on staging

From the private bot paste one new official HTTPS notice where collection is permitted. Follow the source decision above when asked. Only approve a complete card after reading the original terms. A blocked, duplicate, partial or ambiguous response is a hold. Stop that attempt and keep the reason. A new source grant never counts as editorial approval.

After the first verified release, repeat with a different scholarship, grant, internship, fellowship and hackathon. For each keep the public URL, category, first confirmation in WAT, ready time, decision time, live time and any failures. Avoid sender IDs, private chat text, tokens and screenshots of private conversations. Compare each live cycle URL, status, deadline, cost and ordered steps with the approved version. Do not count a simulated decision, an imported draft, a retry or a link already in the catalogue.

The project owner can read the last fourteen days of aggregate paste-to-ready timing with `select * from app.telegram_card_latency order by day desc;`. This counts a successfully acknowledged ready card once and excludes scheduled discoveries. A held paste has no duration. Look for six genuine cards, all under 120 seconds. Record actual time through publication separately, including time spent on the owner's decision. Do not claim public release readiness from a local rehearsal.
