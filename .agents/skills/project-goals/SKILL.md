---
name: project-goals
description: Measure GrantBase owner intake latency, actionable instructions, source coverage, rejection quality and marginal publishing cost. Use before design, at review, and after staging releases.
---

# GrantBase release scorecard

Use [design principles](../design-principles/SKILL.md) and [empirical research](../empirical-research/SKILL.md). State the date and listing population. Record misses, skipped cases and counts alongside rates. Never turn a missing denominator into a pass.

## Baseline on 29 December 2026, before development

The staging [catalogue view](../../../db/migrations/0002_security.sql) returned 40 records, of which 39 were published. The [Telegram webhook](../../../scripts/register-telegram.ts) accepted callbacks only. One admin was bound. The [approved automation registry](../../../db/migrations/0029_scholarship_approval.sql) had zero entries and zero candidates had been ingested.

| Measure | Observed | Acceptance |
| --- | --- | --- |
| Owner paste to live URL | No paste handler or real completions. Time undefined. | Under 180 seconds for each of 5 distinct eligible links. |
| Specific application steps | 0 of 39 published records carried structured steps. | 100% of published listings with actionable and source-backed instructions. |
| Untraceable facts | 21 of 148 sampled field groups lacked a field-matched citation, all in fee data. Some are uncertainty notes. The exact unsupported claim count is unmeasured. | Zero unsupported factual assertions, including individual steps and exclusions. |
| Bad submissions accepted | 0 of 9 deliberately malformed candidates passed the existing staging SQL readiness check. No pre-existing Telegram link test. | 0 false accepts in both isolated adversarial tests and the live owner intake. |
| Marginal spend | Recorded research spend was $0, no Telegram link publications to divide by. | $0 per verified publication, with a nonzero denominator and no paid request path. |

## Reproduce

1. Count published rows in public.v_public_cycle. For each, inspect doc for application_steps, steps or how_to_apply. Also check any guide displayed by the page, including statically attached editorial guides. Mark a pass only with two or more distinct, source-linked actions naming a channel, prerequisite, document or next decision. A generic link never earns credit.
2. Inspect evidence entries matching eligibility, benefit or funding, deadline for dated cycles, and fee for records with fee_required. Require a nonempty quote and HTTPS URL. Baseline coverage was 39/39, 39/39, 31/31 and 18/39 respectively. This is a screening proxy. For final acceptance follow the exact cited lines on the official pages and check every visible claim, including any title, amount, restriction, funding qualifier or fee. Separate explicit unknowns from claims that something is free.
3. Exercise app.scholarship_ready on the [SA06 mutations](../../../db/test/125_scholarship_approval.sql) with a valid control. Replace the mismatched date test with an expired date as well. Run new end-to-end rejections in an isolated database, then a single harmless failed link in the real chat. Verify that no rejected input produced a public cycle.
4. Use the Telegram message timestamp and first confirmed canonical GET with matching published version, title, fee, URL and deadline. Include all time awaiting a human, a job or deployment. Track duplicates and delayed or failed attempts separately. A build request alone cannot end the timer.
5. Sum provider charges attributable to publication in the same interval and divide by new verified cycles. Compare PG research_run.paid_micros with account usage and quotas. Hold work when a free limit is reached. A simulated run cannot establish live cost.
