// Preloaded only in the fixture build. Keep Astro and its clock-sensitive helpers
// on the same instant as the catalogue, even if CI crosses midnight in Lagos.
import { mock } from 'node:test';
mock.timers.enable({ apis: ['Date'], now: Number(process.env.E2E_BUILT_AT) });
