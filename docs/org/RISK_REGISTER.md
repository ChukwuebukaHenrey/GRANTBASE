# Risk and blocker register

| ID | Risk / blocker | Impact | Blocks | Mitigation / request | Owner |
|---|---|---|---|---|---|
| R1 | No vendor accounts or keys (Supabase, Cloudflare, Brevo, Paystack, GitHub secrets) | Nothing can be deployed or tested against real services | staging, deploy, email, payments, magic link | Founder completes build-plan step 1; exact list in .env.example | founder |
| R2 | Only the engineering pack was supplied; the earlier research, audits and correction proposals it cites (v3 baseline, review findings GB-R*) are not in the repo | Cannot check pack decisions against their original evidence | A1 conflict analysis | Founder uploads them if they exist; until then the pack is treated as the founder-approved baseline | founder |
| R3 | No Docker/Supabase stack in the build container | Supabase-specific behaviour (Auth, PostgREST, Vault, pg_cron) untested | auth e2e | Staging smoke tests after R1 | J |
| R4 | Creative direction not approved | No final visual design | visual pass (build step 6) | C1 reference board for founder decision | founder |
| R5 | Legal drafts not reviewed by counsel | Cannot publish privacy/terms as final | launch | Build step 9 | founder |
| R6 | Supabase Free pauses projects after 7 days of low activity and has no downloadable backups (B1, VERIFIED via Supabase docs search) | Production on Free = outage + data-loss risk | launch | **Founder cost decision: Supabase Pro ≈ $25/month from launch** (docs/research/VENDORS.md) | founder |
| R7 | Brevo free cap is 300 emails/day; the single-day weekly digest hits it at ~250 subscribers; auth emails may share the cap | Digests/magic links silently deferred past the cap | notifications at scale | Spread digest over days or upgrade Brevo when subscribers > 200; monitor quota_counter | J / founder |
| R8 | 18+-only accounts exclude many first-year students (16–17); NDPA treats under-18s as children needing guardian consent (HYPOTHESIS, counsel to confirm) | Market reach vs legal exposure | legal step 9 | Founder + counsel decide; keep 18+ gate until then | founder |
| R9 | Paystack may send a newer timestamped `Paystack-Signature` header (v2) instead of `x-paystack-signature` (HYPOTHESIS) | Payment webhook rejected → campaigns not activated | payments | Confirm on the live test account at step 1; Worker currently verifies x-paystack-signature | backend |
| R10 | Supabase `verifyOtp({token_hash, type})` magic-link form is not in the main docs example (HYPOTHESIS) | Sign-in could fail in staging | auth | Staging smoke test (manual QA step 1) | J |
