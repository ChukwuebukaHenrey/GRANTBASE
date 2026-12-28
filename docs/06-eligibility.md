# 06 · Eligibility engine

Code: `packages/eligibility/src/engine.ts` (logic) and `src/ui.ts` (snapshot bridge + user-facing copy). The shared vocabulary in `src/vocab.ts` includes study levels, states and disciplines from `db/migrations/0004_seed_taxonomy.sql` (test V-TAX). Country names and assigned ISO codes are in `src/countries.ts`. Tests: acceptance tests AT-01…19, property tests P-01…P-06 over random rule trees covering every predicate kind (including preferred and corrupted leaves) with 9 mutants killed, a 9-row decision table, regression tests R3-* for audit findings LOG-06…LOG-10, and UI tests.

## Principles

1. **Deterministic, no AI at match time.** AI may help an editor draft a rule; a person encodes it and a second person verifies it.
2. **Three-valued logic (Kleene).** Every requirement evaluates to T (met), F (definitely not met) or U (can't tell). U always carries a reason and an owner: the **user** (add a profile field), the **source** (organiser unclear) or the **team** (team-level rule).
3. **Never claim more than the source says.** The best verdict is "meets the listed criteria", never "eligible".
4. **Unverified evidence can't exclude anyone.** If a "not eligible" result depends on a rule leaf that is not verified, the verdict becomes "check the official page" (found by property test P-03; fixed with a strict re-evaluation).
5. **Money can't move a verdict.** Sponsorship and payment are not inputs (invariant I2). P-04 feeds opportunities that differ only in commercial fields (root, eligibility block, every rule node) through the engine and the snapshot bridge and requires identical output; a mutant that lets `sponsored` change a verdict is killed.
6. **A lookup miss is U, never T/F and never a throw.** Unknown field, operator, node kind or taxonomy value, an unparseable grade (`2:1`), an unmapped credential, `between` without two ordered bounds, a profile `final_year` against numeric levels, and empty or malformed groups all evaluate to U with reason `unsupported_rule` (or a user reason when the profile value is the problem). A rule with no required criteria is U, so it can never say "meets the listed criteria".
7. **Preferred criteria never decide a verdict.** The engine evaluates them separately for `advantages`. Removing every preference from one side of an IF leaves that side unknown. The other side still contributes its required criteria and trace. A wholly preferred group contributes no requirement. A rule with no required criteria returns U.
8. **Dates are Africa/Lagos.** Age is measured on `pred.as_of`, else `ctx.as_of` (the cycle deadline; a timestamp is converted to its WAT date), else `ctx.today`. `ctx.today` must be the WAT calendar date: use `todayWAT(new Date())`, never `toISOString().slice(0, 10)` (UTC). An age rule without `as_of` is still evaluated, but verdicts then depend on the day of the check when the listing has no deadline; `validateRule` warns (`age_without_as_of`).

## Rule format (stored in `eligibility_spec.rule`, published inside the snapshot)

```ts
type Rule =
  | { kind: 'pred'; id: string; label?: string; pred: Pred; evidence?: Evidence; verified?: boolean; strength?: 'required' | 'preferred' }
  | { kind: 'all' | 'any'; children: Rule[] }
  | { kind: 'not'; children: [Rule] }
  | { kind: 'if'; children: [Rule, Rule] };          // if A then B  ≡  not A or B
type Pred =
  | { field: 'citizenship'|'residence_country'|'state_of_origin'|'level'|'licences'|'field_of_study'; value: string[]; quantifier?: 'any'|'none' }
  | { field: 'licence_valid_on'; value: string; as_of: string }
  | { field: 'age'; op: 'gte'|'lte'|'gt'|'lt'|'between'; value: number[]; as_of?: string }
  | { field: 'education_level'; value: string; accepts_equivalents?: string[] }
  | { field: 'enrolment_status'; value: string[] }
  | { field: 'grade_class'; value: string }
  | { field: 'experience_years'; op: Cmp; value: number[] }
  | { field: 'team'; detail?: string };
```

Example (host-community scholarship, AT-18): Nigerian citizen AND state of origin in {RI, BY} AND (level 200L–400L OR enrolled in a postgraduate programme), each leaf with a quote and URL.

## Verdicts

| Verdict | When | Shown as |
|---|---|---|
| `meets_listed_criteria` | Root is T, the listing's completeness is `complete`, and the result does not change when unverified leaves are treated as unknown | "You meet the listed criteria" |
| `no_blockers_found` | Root is T but the list may be incomplete, or U only because the user's profile is missing fields | "Nothing rules you out" + "Add to your profile …" |
| `check_official_page` | U from the source side (unverified leaf, a definite result that depends on an unverified leaf, contested equivalence, unknown vocabulary, unconvertible grade scale, conflict), or no structured rule, or the rule is not two-person verified | "Check the official page" |
| `not_eligible` | Root is F and stays F when unverified leaves are treated as unknown | "Doesn't match your profile" + the leaves that made it false |

**Reasons.** `VerdictResult.failed` and `FitView.reasons` are populated only for `not_eligible`, and name the required leaves that made the root false, following polarity (a satisfied alternative or a satisfied NOT is never listed; a NOT that fails names the leaf it negates). Unknowns are returned in `ask_user_for` / `FitView.ask`, never as failures. `FitView.advantages` lists preferred criteria the user meets.

Exact copy: `VERDICT_COPY` in `src/ui.ts`; test U-02 forbids "you are eligible", "guaranteed" and similar.

## Domain rules encoded

| Topic | Rule |
|---|---|
| Citizenship and residence | Each rule value must be an assigned uppercase ISO 3166-1 alpha-2 code. Any invalid rule code makes the requirement unknown. Profile input accepts case-insensitive codes and unambiguous English country names, including Nigeria. Citizenship and residence are independent. |
| Multiple citizenships | Any known match satisfies an inclusion and blocks an exclusion. With no match, an unresolved citizenship leaves the result unknown. A blank field clears the setting. |
| Enrolment | The supported statuses are `undergraduate`, `graduate` and `postgraduate`. Values are trimmed and compared without regard to case. Unrecognised rule values require a source check. Unknown profile values request clarification. |
| Graduate study levels | A single choice of NYSC, master’s, PhD or postdoc can overlap with a graduate requirement, and vice versa. Without an explicit match both inclusion and exclusion remain unknown. Suggestions keep these opportunities visible. |
| HND vs bachelor's | Contested equivalence → U unless the organiser lists HND as accepted (AT-05). |
| Grades | 5-point CGPA mapped to class (4.5 first, 3.5 upper second, 2.4 lower second, 1.5 third). Unknown scale → U, never guessed (AT-08). |
| Age with birth year only | Decides only when the answer is the same for every possible birthday that year (AT-13). |
| Licences | Must be valid on the programme's date, not today (AT-07). |
| Teams | Surfaced as team requirements, never block an individual (AT-09). |
| Preferred criteria | Never block; reported as advantages (AT-14). |

## `validateRule(rule: unknown): RuleProblem[]` (publish-time contract)

Exported from `src/engine.ts`. Pure, never throws, accepts any input. Returns `[]` for a rule the engine can evaluate with no U caused by the rule itself.

```ts
interface RuleProblem { path: string /* e.g. $.children[1].pred.value */; code: string; message: string; severity: 'error' | 'warning' }
```

Codes: `not_an_object`, `unknown_kind`, `empty_group`, `bad_arity` (NOT needs 1 child, IF needs 2), `missing_id`, `duplicate_id`, `missing_pred`, `unknown_field`, `unknown_op`, `bad_value` (shape, bounds, quantifier), `unknown_value` (code not in the taxonomy: study_level, ng_state, discipline, education level, grade class, ISO country), `bad_date`, `missing_evidence` (any leaf not marked `verified: false` needs `evidence.url` and `evidence.quote`), `unknown_strength`, `no_required_criteria` (error: only preferred leaves), and the warning `age_without_as_of`.

The validator reports `preferred_in_negation` as an error for preferences anywhere inside IF. Move the preference outside the conditional before publishing. A preferred criterion under NOT outside IF produces a warning.

Contract for callers (admin console, catalogue check): refuse to publish or verify a rule when any problem has `severity: 'error'`; show warnings to the editor. The engine remains safe on invalid rules (they give U), so validation is a quality gate, not a safety dependency.

## Where it runs

“Check my fit” runs on both programme and cycle-specific pages. The browser reads the on-device profile from `gb.profile`. Students can add an optional enrolment status in Account and remove it by choosing “Not set”. GrantBase receives no profile data from this check. Server-side matching would require `profile_matching` consent, the server-side `profile` table and an NDPA s.37 review.

## Editor workflow (later phase; schema ready)

1. Editor A encodes the rule from evidence quotes (`eligibility_spec.encoded_by`).
2. Editor B encodes independently; a diff tool compares; agreement sets `verified = true` and `second_encoded_by`.
3. Publishing snapshots the rule; until verified, every visitor gets "Check the official page".
