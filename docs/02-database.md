# 02 · Database

Source of truth: `db/migrations/0001…0005`. This page explains them; if the two disagree, the migrations win and this page is a bug.

## Migration policy

- Migrations are append-only and numbered. Never edit one that has run in staging or production; add a new file.
- Every migration must pass `scripts/db-test.sh` (CI runs it against Postgres 16).
- Destructive changes use expand → migrate → contract across at least two deploys.
- `db/cron.sql` is applied per environment (it reads Vault secrets) and is idempotent.
- `db/test/00_supabase_shim.sql` creates the `anon`/`authenticated`/`service_role` roles and `auth.*` so tests run on plain Postgres. **Never run it against Supabase.**

## Core ideas

1. **Programme vs cycle.** A programme (`/p/{slug}`) is stable across years; a cycle is one intake with its own deadline and rules. Reminders and saves attach to cycles.
2. **Approved snapshots.** Editors edit rows freely. Nothing reaches the public until `publish_cycle` writes a `publication_version` with a frozen JSON snapshot and its SHA-256. The public view, the `/go` redirect target and the emails all read the snapshot, so an unpublished edit cannot leak or redirect anyone (T04d, T19).
3. **Status changes only through functions.** A trigger (`guard_cycle_status`) refuses `published`/`withdrawn`/`quarantined` unless set inside `publish_cycle`/`withdraw_cycle`/`submit_report` (T03).
4. **Transactional state lives only in Postgres** (ADR-13). Quotas, outbox, dedupe and blocklists are rows with constraints, never Workers KV.
5. **Paid placements are a separate model** (ADR-15). No `sponsored` column on cycles; organic queries never join placements.

## Tables

| Area | Table | Purpose |
|---|---|---|
| Taxonomy | `discipline`, `opp_type`, `study_level`, `ng_state` | Controlled lists (docs/08-taxonomy.md) |
| People | `staff` | Editors/admins (role check `editor`/`admin`) |
| | `member` | One row per account; created by trigger only if the sign-up declared 18+ (GB001) |
| | `profile` | Optional server-side profile (only with `profile_matching` consent) |
| Catalogue | `organisation` | Funder, with `official_domain` used by the link allowlist |
| | `programme` | Stable identity, slug, type, 1–5 disciplines, our own summary |
| | `cycle` | One intake: dates (stored UTC, shown in WAT), benefit, fee, eligibility facts, links, status, risk |
| | `cycle_evidence` | Quote (≤ 400 chars) + URL + retrieved date for each fact; ≥ 1 required to publish |
| | `eligibility_spec` | Structured rule for the engine; `verified` only when a second person encoded it |
| | `publication_version` | Approved snapshot, hash, approver, build status, `verified_live_at` |
| | `edge_blocklist` | Cycles `/go` must refuse right now |
| | `report`, `submission` | Public reports and suggested listings |
| Workspace | `save`, `calendar_token` | Member saves (reminder days ⊆ {30,14,7,3,2,1}) and hashed calendar tokens |
| Distribution | `subscriber`, `consent`, `suppression` | Digest list (double opt-in), append-only consent ledger, never-email list |
| | `outbox`, `quota_counter` | Message queue with priority P0–P4 and unique dedupe keys; atomic counters |
| Measurement | `click`, `event` | Outbound clicks (with filter reason) and product events, pseudonymous |
| Commercial | `enquiry`, `campaign`, `placement`, `payment` | Sales pipeline, paid slots (always labelled "Sponsored"), Paystack records |
| Audit | `admin_event` | Every insert/update on `cycle` with actor and changed fields |

## Access matrix (generated from the test database)

`anon` = logged-out browser, `authenticated` = signed-in browser. `service_role` bypasses RLS and is held only by the Worker, dispatcher and verify job.

| Table / view | RLS | anon | authenticated (table grant) | Policies |
|---|---|---|---|---|
| discipline, opp_type, study_level, ng_state | on | SELECT | SELECT | taxonomy_read |
| v_public_cycle, v_active_placement (views) | n/a | SELECT | SELECT | view filters to approved/active rows |
| save | on | – | SELECT, INSERT, UPDATE, DELETE | self_* (insert only for published cycles) |
| calendar_token, member | on | – | SELECT | self_read |
| profile | on | – | SELECT, INSERT, UPDATE | self_rw |
| staff | on | – | SELECT | own row, or admin |
| organisation, programme, cycle, eligibility_spec | on | – | SELECT, INSERT, UPDATE | staff_rw |
| cycle_evidence | on | – | + DELETE | staff_rw |
| report, submission, enquiry | on | – | SELECT | staff_rw |
| publication_version, edge_blocklist, outbox, click, admin_event | on | – | SELECT | staff_read |
| campaign, placement | on | – | SELECT, INSERT, UPDATE | admin_rw |
| payment | on | – | SELECT | admin_read |
| consent, subscriber, suppression, quota_counter, event | on | – | – | none: service only |

The two views run with their owner's rights by design (they are the public read model). Supabase's advisor will flag them as "security definer views"; that is expected. Their `where` clauses are tested (T04).

## Functions

**Staff (callable by `authenticated`, role checked inside):** `publish_cycle`, `withdraw_cycle`, `reinstate_cycle` (admin), `resolve_report`.
**Member:** `set_reminder_consent`, `my_settings`, `create_calendar_token`, `delete_me`.
**Service only:** `go_resolve`, `submit_report`, `submit_listing`, `submit_enquiry`, `subscribe_request`, `subscribe_confirm`, `unsubscribe`, `record_bounce`, `outbox_claim`, `outbox_complete`, `outbox_skip`, `outbox_recover_stuck`, `plan_reminders`, `expire_cycles`, `build_weekly_digest`, `retention_purge`, `consume_quota`, `record_payment`, `track_event`, `calendar_feed`, `email_context`, `pending_versions`, `mark_build`, `mark_version_live`.
**Internal (`app` schema):** `is_staff`, `is_admin`, `cycle_is_public`, `host_allowed`, `url_host`, `cycle_snapshot`, `structural_risk`, `enqueue_build`, `notify_savers`, `set_status`, `site_origin`, `sha256_hex`.

All `security definer` functions pin `search_path = public, pg_temp`.

### Publishing rules (`publish_cycle`)

| Check | Error | Who can override |
|---|---|---|
| Caller is staff | GB020 | – |
| Not withdrawn/archived | GB022 | admin via `reinstate_cycle` first |
| ≥ 1 evidence quote | GB023 | nobody |
| Deadline set, or rolling | GB024 | nobody |
| Risk = max(editor score, structural floor) < 40 | GB025 | admin |
| Fee explained when a fee is charged | GB026 | nobody |
| Risk 20–39: publisher has not edited it since last publication (four-eyes) | GB034 | admin |
| Apply link on the organisation's own domain | GB031 | admin |
| Not quarantined by reports | GB032 | admin |
| Editors may not lower a risk score (trigger) | GB033 | admin |

Structural floor (`app.structural_risk`): fee +50, link off the organisation's domain +25, URL shortener +20. Text-based signals (freemail contact, look-alike names, "processing fee" wording) come from the editor console's `riskScore` and can only push the score up.

## Error codes

| Code | Raised by | Meaning |
|---|---|---|
| GB001 | sign-up trigger | Account without the 18+ declaration |
| GB010 | status guard | Status changed outside the publishing functions |
| GB020 | staff functions | Not staff / not admin |
| GB021–GB026 | `publish_cycle` | See table above |
| GB027 | `withdraw_cycle`, `reinstate_cycle` | Reason missing |
| GB028 | `resolve_report` | Outcome not `confirmed`/`dismissed` |
| GB029 | `reinstate_cycle` | Cycle not withdrawn/quarantined |
| GB030 | member functions | Not signed in |
| GB031–GB034 | publishing | See table above |

User-facing copy for each code: `packages/platform/src/errors.ts`. Test P-ERR fails if a code is raised without copy.

## Retention (run daily by `retention_purge`)

| Data | Kept | Then |
|---|---|---|
| Click member link + token | 90 days | set to null (pseudonymised) |
| Click rows | 13 months | deleted |
| Sent / skipped / dead outbox rows | 30 days | deleted |
| Confirmation tokens in outbox payload | until sent | purged on success |
| Account data | until the member deletes it | `delete_me` removes it immediately |
| Consent ledger | life of the service + limitation period (legal to confirm) | kept as evidence |

## Indexes

`0005_indexes.sql` covers every foreign key used in a hot path plus the burst filter, quota count, digest fan-out and verification queue. `db/test/30_explain.sql` proves the three hottest paths use their indexes.
