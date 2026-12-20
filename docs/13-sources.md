# 13 · Sources, re-checks and duplicate candidates

Source of truth: `db/migrations/0006_sources.sql` and `db/migrations/0010_source_collection.sql`. Tests: `db/test/40_sources.sql` and `db/test/80_source_collection.sql`. If this page and the migration disagree, the migration wins.

## Why

Editors already record **what** an opportunity says (cycle, `cycle_evidence`). This adds **where we look**: a registry of the places opportunities are found, whether we may collect from each one, when each is next due for a re-check, and a read-only duplicate check for submissions and new drafts.

## Model

| Table / column | Purpose |
|---|---|
| `source` | A place opportunities are found: an organiser's official page, a government or university portal, an RSS feed, a newsletter, a social account, an aggregator, a partner. Optional `organisation_id`. |
| `source.kind` | `official_page`, `portal`, `rss`, `newsletter`, `social`, `aggregator`, `partner` |
| `source.is_primary` | `true` = the organiser's own channel. An `official_page` is always primary; an `aggregator` never is (constraints). Default `false`. |
| `source.disciplines`, `levels`, `countries`, `ng_states` | Hints for editors. Codes are checked against the taxonomy (docs/08-taxonomy.md) by trigger. |
| `source.collection_method` | `manual_check` by default. Approving an RSS or Atom feed changes it to `rss_poll`. Other automated methods remain reserved. |
| `source.permission_*` | `permission_status` (`unknown` · `allowed` · `restricted` · `forbidden`), `permission_basis` (`robots_txt` · `terms_of_service` · `written_permission` · `official_public_notice` · `partner_agreement`), a note, and who decided it and when. The who/when stamp is set by trigger. Any status other than `unknown` needs a basis. |
| `source.check_every_days`, `last_checked_at`, `next_check_due` | Re-check schedule. `next_check_due` is computed by trigger: `created_at` if the source has never been checked (so it is due straight away), otherwise `last_checked_at + check_every_days`. Staff cannot write `last_checked_at` or `next_check_due`. |
| `source.active` | Sources are deactivated, never deleted (staff have no DELETE). |
| `source_check` | Append-only log: who or what checked, when, `outcome` (`no_change` · `new_cycle_found` · `changed` · `closed` · `unreachable`), note, optional `cycle_id`. Nobody can update, delete or truncate it, not even the owner (trigger). |
| `cycle.source_id` | Optional: the source a cycle was found through (a lead). It is not in the public snapshot. |

## Access

| Object | anon | authenticated non-staff | editor/admin |
|---|---|---|---|
| `source` | – | sees no rows, writes refused (RLS `staff_rw`) | read; insert/update the descriptive and permission columns |
| `source_check` | – | sees no rows (RLS `staff_read`) | read; write only through `record_source_check` |
| `record_source_check`, `sources_due`, `duplicate_candidates` | no EXECUTE | GB020 | allowed |

Inserts and updates on `source` go to `admin_event` (`entity = 'source'`, with the actor and the changed fields), so permission decisions are auditable. Routine check bookkeeping is not duplicated there, because `source_check` already records it.

## Functions (staff)

| Function | Does | Errors |
|---|---|---|
| `record_source_check(p_source, p_outcome, p_note?, p_cycle?)` | Appends a `source_check` row and moves `last_checked_at`/`next_check_due`, atomically. Returns `{check_id, next_check_due}`. | GB020, GB036 bad outcome, GB038 no such source, GB035 source inactive or permission not `allowed`/`restricted` |
| `sources_due(p_as_of = now(), p_limit = 100)` | Editor queue: active, not `forbidden`, `next_check_due <= p_as_of`, most overdue first, with `days_overdue` and the last outcome. Never-assessed (`unknown`) sources appear so someone assesses them. Uses `source_due_idx`. | GB020 |
| `duplicate_candidates(p_submission? , p_cycle?)` | See below. Exactly one argument. | GB020, GB039, GB038 |

## Editor workflow

1. **Add the source** with its kind, and whether it is the organiser's own channel (`is_primary`).
2. **Assess permission before the first check.** Read robots.txt and the site terms, then set `permission_status` + `permission_basis` (+ note). Until then `record_source_check` refuses (GB035).
3. **Work the queue** (`sources_due`). Visit the page by hand and record the outcome. `new_cycle_found` → create the draft cycle (set `cycle.source_id`) and run `duplicate_candidates` on it. `unreachable` several times in a row → find a new URL or deactivate the source.
4. **Submissions:** run `duplicate_candidates(p_submission => id)` before converting one.
5. **Evidence always comes from the official page**, even when the lead came from an aggregator.

## Permission policy

- We store **facts, short quotes (≤ 400 characters, already enforced on `cycle_evidence`) and links**. We never republish an organiser's full text; summaries are written by Grantbase (`programme.summary`).
- We respect robots.txt and terms of service. `forbidden` sources leave the queue and cannot be checked. `restricted` means we may visit by hand and link, within the limits in the note (for example "no quotes, link only").
- Manual checks use the source cadence (`check_every_days` between 1 and 365, default 14). The scheduled feed collector needs an exact configured URL and a separate admin approval for automated collection. New approved feeds are checked daily by default.
- **Aggregators are leads, not evidence.** Evidence may never come from a secondary source:
  - `kind = 'aggregator'` → its whole host and subdomains;
  - any other non-primary source → anything under its registered URL (for example a blog's Facebook page, not the rest of facebook.com).

  This is enforced when evidence is written and again when `publish_cycle` writes a version (GB037), in case a source is marked as an aggregator after its page was quoted. Nobody can override it, admins included. The existing publishing rules (≥ 1 evidence quote, apply link on the organisation's domain, risk, four-eyes) are unchanged.

## Duplicate candidates

Deterministic and read-only (`STABLE`). It never merges, rejects or edits anything; an editor decides. It returns at most 20 rows, one per programme: `programme_id`, `programme_slug`, `programme_name`, `cycle_id`, `cycle_label`, `score` (0–100), `verdict`, `reasons[]`, `title_similarity`.

**Title normalisation** (`app.title_tokens`) works like this:
- lowercase, `&` → `and`, punctuation splits words;
- years, ordinals and bare numbers are removed, and simple plurals are folded;
- filler words are dropped (the, of, for, and, programme/program, scheme, call, intake, cohort, edition, annual, apply…);
- the result is a sorted set of tokens, indexed with a GIN expression index (`programme_title_tokens_idx`);
- opportunity words (scholarship, fellowship, internship, grant, award, …) are **kept**. When two titles name different kinds, the match is capped at 30 and is never strong, so a funder's fellowship is not mistaken for its scholarship.

**Scoring:**

| Signal | Points | Reason code |
|---|---|---|
| Same token set | 40 | `title_exact` |
| Similar title: 35 × Jaccard, when Jaccard ≥ 0.5 (≥ 0.34 if organisation/host also matches) | ≤ 35 | `title_similar` |
| Same organisation (draft input), or link host on the candidate's `official_domain` (subdomains count) | 40 | `same_organisation`, `official_domain_match` |
| Same link host, if not a shared host (Google Forms/Docs/Sites, Office Forms, Typeform, shorteners, social and blog platforms) | 30 | `same_link_host` |
| Same organisation name | 20 | `same_organisation_name` |
| Strong match and an existing cycle is the same intake | +20 | `same_intake` |

A row needs a title score above 0, so an unrelated opportunity returns nothing. A **strong** match means title > 0, organisation ≥ 20 and no opportunity-word conflict. The same title from another organisation scores 40 and is only a weak match.

**Same intake** is decided in this order: exact deadlines within 60 days; otherwise equal label years ("2027 intake"); otherwise equal deadline years. If none of these can be compared, the intake is unknown.

**Verdicts (programme vs cycle):**

| Verdict | Meaning | Editor action |
|---|---|---|
| `possible_duplicate_cycle` | Same programme and an existing cycle for the same intake (`cycle_id` set) | Probably already listed: update that cycle instead |
| `new_cycle_of_existing_programme` | Same programme, no cycle for this intake | **Not a duplicate.** Add a new cycle to that programme; don't create a new programme |
| `existing_programme_check_intake` | Same programme, intake can't be compared (no years or dates) | Check the dates by hand |
| `weak_match` | Similar title only, or an opportunity-word conflict | Probably different; glance at it |

For a cycle input, its own programme is returned only when a sibling cycle is the same intake (`same_programme_as_input`).

**Why no pg_trgm:** it is available on Postgres 16 and on Supabase, but Supabase installs extensions into the `extensions` schema while plain Postgres uses `public`. Qualified calls and operator classes would then differ between environments. Token sets need no extension and are explainable to editors.

## Error codes added

| Code | Raised by | Meaning |
|---|---|---|
| GB035 | `record_source_check` | Source inactive, or its permission is `unknown`/`forbidden` |
| GB036 | `record_source_check` | Unknown outcome |
| GB037 | evidence write, `publish_cycle` (via `publication_version`) | Evidence from an aggregator or other secondary source |
| GB038 | `record_source_check`, `duplicate_candidates` | Source, submission or cycle not found |
| GB039 | `duplicate_candidates` | Pass exactly one of submission or cycle |

Copy for each code is in `packages/platform/src/errors.ts`.

## Scheduled feed collection

The Cloudflare Worker wakes every 15 minutes and checks up to five due RSS or Atom feeds. It uses only the exact URLs configured on the Worker and approved by a Grantbase admin. It stores the HTTPS link, title, feed item ID (when provided), and discovery time. Feed links are leads for editors. The collector does not fetch the linked pages, decide eligibility, generate evidence, or write to the public catalogue.

### Staging setup

1. Apply migrations through `0010_source_collection.sql` to the staging Supabase database. Create and confirm a dedicated password-based Auth user with user metadata `{"is_adult":true}` before insertion, as required by Grantbase's signup trigger. Use a unique password and leave the account out of `public.staff`.
2. Register the Auth user UUID from an authorised SQL session. Keep the password in the Worker's secret settings.

   ```sql
   insert into app.source_collector(user_id) values ('<collector-auth-user-uuid>');
   ```

3. Deploy the staging Worker with `SUPABASE_URL`, `SUPABASE_ANON_KEY` (anon or publishable key), `SOURCE_COLLECTOR_EMAIL` and `SOURCE_COLLECTOR_PASSWORD`. Use `SOURCE_FEED_URLS` for the exact canonical URLs, one per line. Use each feed's final public HTTPS URL because the collector rejects redirects. Approve only publishers that permit scheduled collection. An empty URL list disables the job. The collector signs in as its own user and uses only its restricted collection functions.
4. Sign in as a Grantbase admin, open **Editor console → Source feeds**, and enter the same feed URL and the basis for permission. Check the result on that page after a scheduled run. **Collected leads** lets an admin accept or dismiss each item. Staff can start a draft from an accepted lead and verify it through the ordinary publishing workflow. Accepting a lead leaves the public site untouched.
5. Use **Pause feed** to stop new checks and discard results from any outstanding lease. Changing the source address, collection settings or permission invalidates approval. To disable the collector account entirely, delete its row from `app.source_collector` and remove its Worker credentials.

A valid empty feed counts as a successful check. Malformed, oversized, unavailable, or redirected feeds have a visible failure status and retry after an hour. An HTTP 401 or 403 disables the feed until an admin reviews permission and approves it again. The collector limits bodies to 256 KiB and inspects the first 100 entries. A longer feed is marked truncated. Retries cannot add the same URL or feed item ID twice for a source. If a run stops midway, its lease expires automatically after five minutes.

## Staging opportunity APIs

Use the [publisher and licence register](research/ACQUISITION.md#public-api-register) before changing this schedule. The 06:18 WAT check collects private leads from three public endpoints via the GitHub REST API. The source list is fixed in [the adapters](../packages/platform/src/opportunity-sources.ts) and [the owner installation script](../db/staging-api-sources.sql). These feeds require no Worker credentials, signed-in GitHub account, paid API, page scraper or general-purpose URL fetcher.

### Installation and first run

1. Deploy the [bundled dispatcher](../scripts/bundle-dispatcher.sh) to staging only. Keep the existing ticket authentication. The query `?source=opportunities` takes a dedicated one-use ticket and cannot dispatch mail.
2. After the normal staging operations setup, apply the current `db/staging-daily-review.sql`, then `db/staging-api-sources.sql`, as the staging database owner. The installation records the publisher, permission basis and exact endpoints. The three fixed IDs allow a null approver for a deployment decision. No staff account receives credit. Running the script again preserves pauses and decisions.
3. After commit, run `select app.enqueue_opportunity_sources()` once and let the request commit. Check the result in **Source feeds**. Successful sources are due on the next UTC calendar day. For troubleshooting, use the following count-only check.

```sql
select a.name,f.enabled,f.last_result,s.last_checked_at,f.next_run_at,
       count(l.id) filter (where l.decision is null) as pending
from app.opportunity_sources a join public.source s on a.id=s.id
join public.source_feed f on f.source_id=a.id
left join app.current_source_leads l on l.source_id=a.id
group by a.name,f.enabled,f.last_result,s.last_checked_at,f.next_run_at;
```

4. In **Daily approvals → Collected leads**, check the exact repository, organiser page, Nigerian eligibility, dates, fees and any required accounts. The CNCF dates are planning information. Training metadata confirms neither free access to all services nor a credential. A lead is never evidence. Accepting one enables manual drafting. It supplies only the lead ID linkage and title. No blanket trust is granted to GitHub. Dismissal and acceptance persist across refreshes.
5. **Pause feed** stops future imports and cancels any outstanding lease. A denied request pauses the source. Rate limits, transport errors and invalid formats leave it due for a later attempt, with a minimum one-hour delay. The normal cron runs once daily. Retry by enqueuing after the delay. The daily queue flags failed or overdue checks. Reassess changed permissions or endpoints before any restart. The owner may restore an unchanged approved source with the following statement, replacing the key with the single source under review.

```sql
update public.source_feed f
set enabled=true,next_run_at=now(),last_result=null,approved_at=now(),lease_id=null,lease_until=null
from app.opportunity_sources a join public.source s on s.id=a.id
where a.key='cncf' and f.source_id=a.id and not f.enabled and s.active
  and s.permission_status='allowed' and s.collection_method='api' and s.url=a.url and f.url=a.url;
```

The importer limits each response to 256 KiB and each provider to 12 seconds. It rejects redirects, arbitrary URLs, ambiguous calendars and truncated searches. Each successful check replaces only that provider’s active presence and unverified application dates. Items missing from the response, past the application cutoff, paused or unseen for 26 hours leave the staging review queue. The source registry, checks, lead identities and review decisions retain their existing backup coverage. Rebuild temporary presence data by polling again after a restore. The collector never follows repository links or stores repository descriptions, personal data, code or learning material.
