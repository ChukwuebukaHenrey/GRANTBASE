# 06 · Eligibility engine

Code: `packages/eligibility/src/engine.ts` (logic) and `src/ui.ts` (snapshot bridge + user-facing copy). Tests: 19 acceptance tests (AT-01…19), 4 property tests over random rule trees with 6 mutants killed, a 9-row decision table, and 4 UI tests.

## Principles

1. **Deterministic, no AI at match time.** AI may help an editor draft a rule; a person encodes it and a second person verifies it.
2. **Three-valued logic (Kleene).** Every requirement evaluates to T (met), F (definitely not met) or U (can't tell). U always carries a reason and an owner: the **user** (add a profile field), the **source** (organiser unclear) or the **team** (team-level rule).
3. **Never claim more than the source says.** The best verdict is "meets the listed criteria", never "eligible".
4. **Unverified evidence can't exclude anyone.** If a "not eligible" result depends on a rule leaf that is not verified, the verdict becomes "check the official page" (found by property test P-03; fixed with a strict re-evaluation).
5. **Money can't move a verdict.** Sponsorship is not an input (AT-19, P-04).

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
| `meets_listed_criteria` | Root is T and the listing's completeness is `complete` | "You meet the listed criteria" |
| `no_blockers_found` | Root is T but the list may be incomplete, or U only because the user's profile is missing fields | "Nothing rules you out" + "Add to your profile …" |
| `check_official_page` | U from the source side (unverified leaf, contested equivalence, unconvertible grade scale, conflict), or no structured rule, or the rule is not two-person verified | "Check the official page" |
| `not_eligible` | Root is F and stays F when unverified leaves are treated as unknown | "Doesn't match your profile" + failing labels |

Exact copy: `VERDICT_COPY` in `src/ui.ts`; test U-02 forbids "you are eligible", "guaranteed" and similar.

## Domain rules encoded

| Topic | Rule |
|---|---|
| Citizenship vs residence | Separate fields; never inferred from one another (AT-04). |
| Multiple citizenships | Any listed citizenship can satisfy an any-of rule; `quantifier: 'none'` blocks if any matches (AT-03). |
| HND vs bachelor's | Contested equivalence → U unless the organiser lists HND as accepted (AT-05). |
| Grades | 5-point CGPA mapped to class (4.5 first, 3.5 upper second, 2.4 lower second, 1.5 third). Unknown scale → U, never guessed (AT-08). |
| Age with birth year only | Decides only when the answer is the same for every possible birthday that year (AT-13). |
| Licences | Must be valid on the programme's date, not today (AT-07). |
| Teams | Surfaced as team requirements, never block an individual (AT-09). |
| Preferred criteria | Never block; reported as advantages (AT-14). |

## Where it runs

In the browser on `/p/{slug}` ("Check my fit"), against a profile stored in `localStorage` (`gb.profile`). Nothing is sent to the server. Server-side matching (for "opportunities that fit you" emails) needs the `profile_matching` consent, the server-side `profile` table and an NDPA s.37 review of automated decision-making; it is a later phase.

## Editor workflow (later phase; schema ready)

1. Editor A encodes the rule from evidence quotes (`eligibility_spec.encoded_by`).
2. Editor B encodes independently; a diff tool compares; agreement sets `verified = true` and `second_encoded_by`.
3. Publishing snapshots the rule; until verified, every visitor gets "Check the official page".
