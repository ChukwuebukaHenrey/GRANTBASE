# Grantbase engineering pack — index

Built from the v3 consolidated baseline. Everything here is meant to be implemented as written; where something is a placeholder it says so.

| Doc | Answers |
|---|---|
| [01 Runtime topology](01-runtime.md) | What runs where, which credential it holds, how each part reaches the database, request flows, environments |
| [02 Database](02-database.md) | Tables, access matrix (RLS + grants), functions, publishing rules, error codes, retention, migration policy |
| [03 API](03-api.md) + [openapi.yaml](openapi.yaml) | Every endpoint, request/response shape, errors, rate limits, tokens |
| [04 Accounts and sign-in](04-auth.md) | Magic-link flow, 18+ gate, roles, Supabase settings, deletion |
| [05 Screens](05-screens.md) | Layout, states and exact copy for every public page and the editor console |
| [06 Eligibility engine](06-eligibility.md) | Rule format, verdicts, domain rules, where it runs |
| [07 Notifications](07-notifications.md) | Every email, priorities, quota/reserve, compliance gate, provider |
| [08 Taxonomy](08-taxonomy.md) | Disciplines, opportunity types, study levels, states (generated from the DB) |
| [09 Operations](09-operations.md) | Monitoring, alerts, secrets and rotation, backups, runbooks, headers |
| [10 Testing](10-testing.md) | Commands, coverage, gaps, manual QA script |
| [11 Visual handoff](11-visual-handoff.md) | Design token slots waiting for the visual references |
| [12 Status and build plan](12-build-plan.md) | What is tested vs written-only, vendor checks, build order and estimates |
| [legal/](legal/README.md) | Privacy notice, terms, advertising policy, takedown process — drafts for counsel |

## Decisions carried from the audit (ADRs)

| ADR | Decision |
|---|---|
| 13 | Transactional state (quotas, outbox, dedupe, blocklist) lives only in Postgres, never Workers KV |
| 14 | Every publication is a versioned snapshot with a hash; the live site is verified against it after each deploy |
| 15 | Paid placements are a separate read model; organic queries never touch them |
| 16 | No fake "canary" records in the public catalogue; API provenance uses HMAC references |
| 17 | Domain logic lives in UI-independent packages, tested in Node, reused by Worker, dispatcher and site |
| new | `/go` and emails read the approved snapshot, never the editable row |
| new | Publishing guards are enforced in SQL (risk floor, four-eyes for medium risk, admin for off-domain/quarantine), not only in the UI |
