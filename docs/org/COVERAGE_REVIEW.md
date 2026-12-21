# E2E skip audit

Reviewed the 1,422-test Playwright job reported in GitHub run 50698560678, job 156442426111. It recorded 163 skipped checks. The prior 158-skip figure in `TEST_EVIDENCE.md` describes an earlier run and is stale for this inventory.

## Skip reasons

The source has viewport gates in `slow4g.spec.ts`, `detail.spec.ts`, `guard.spec.ts`, `discover.spec.ts`, `global.spec.ts`, `touch.spec.ts`, `weight.spec.ts`, `a11y.spec.ts` and `clock.spec.ts`. These are run selection rules across the three configured Chromium projects, not missing test bodies.

- Mobile-only action bar, filter dialog and phone layout checks skip the desktop project. The checks run in both mobile projects where their layout is present.
- Touch target checks skip desktop and run at both mobile widths.
- Slow network and weight checks run once at their declared mobile design width. Running them at additional widths would duplicate measurements rather than cover a distinct flow.
- Viewport-independent guard, legacy route, width sweep and clock checks run once in the desktop project. The width sweep sets and checks its own five widths.
- Remaining checks run on all three projects unless a test declares one of these explicit boundaries.

No uncovered user flow was identified from the skip rules. Each viewport-bound scenario has an eligible project, and the one-run checks either set their own viewport or are independent of viewport. No tests were changed because removing these gates would duplicate checks without closing a coverage gap.

## Follow-up

Update the older 158-skip row in `TEST_EVIDENCE.md` when recording the next full run, with the run identifier and current count. This audit used the job count supplied for the run; it did not rerun the full browser suite locally.
