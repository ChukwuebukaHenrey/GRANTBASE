# Risk and blocker register

| ID | Risk / blocker | Impact | Blocks | Mitigation / request | Owner |
|---|---|---|---|---|---|
| R1 | No vendor accounts or keys (Supabase, Cloudflare, Brevo, Paystack, GitHub secrets) | Nothing can be deployed or tested against real services | staging, deploy, email, payments, magic link | Founder completes build-plan step 1; exact list in .env.example | founder |
| R2 | Only the engineering pack was supplied; the earlier research, audits and correction proposals it cites (v3 baseline, review findings GB-R*) are not in the repo | Cannot check pack decisions against their original evidence | A1 conflict analysis | Founder uploads them if they exist; until then the pack is treated as the founder-approved baseline | founder |
| R3 | No Docker/Supabase stack in the build container | Supabase-specific behaviour (Auth, PostgREST, Vault, pg_cron) untested | auth e2e | Staging smoke tests after R1 | J |
| R4 | Creative direction not approved | No final visual design | visual pass (build step 6) | C1 reference board for founder decision | founder |
| R5 | Legal drafts not reviewed by counsel | Cannot publish privacy/terms as final | launch | Build step 9 | founder |
