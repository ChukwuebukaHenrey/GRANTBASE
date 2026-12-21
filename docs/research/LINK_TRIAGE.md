# Staging organiser link triage · 21 December 2026 UTC

At 03:27 UTC staging recorded an observation for each of 63 eligible listings. The dispatcher requested 36 reviewed URLs and recorded 22 matches, nine reachability-only results and five inconclusive results. It skipped 27 manual URLs. There were zero late checks, reported changes, or 404/410 responses. These counts cover exact official URLs. Application forms and editorial eligibility still need their own review.

## Nine newly enabled checks

| Observation | Listings |
| --- | --- |
| Saved excerpt matched | Europubhealth+, ISTA funded PhD, Diamond Challenge, Perimeter Scholars International, Radboud Scholarship, Manchester Global Futures for Nigeria, and NITDA Digital Literacy for All |
| Reachable only | EMBO Postdoctoral Fellowships and Pulitzer Center Global Reporting Grants |

All nine showed `skipped` in the 20 December 18:48 UTC run. The 21 December observations are their first scheduled-path results after enablement. EMBO still needs editorial confirmation of its saved deadline evidence. The Pulitzer grant is rolling and has no dated deadline to compare. The exact URLs and the access basis are in [the organiser policy review](ORGANISER_LINKS.md).

## Five repeated inconclusive results

All five repeated their 20 December outcome, reached two consecutive inconclusive observations and now qualify for the daily review queue. The checker stores the outcome and count. It discards redirect destinations, response bodies and provider errors, so the specific cause of each partial or unavailable response remains undetermined.

| Listing | Outcome | Editorial action |
| --- | --- | --- |
| Stipendium Hungaricum | Partial | Prioritise the Nigerian document deadline of 28 December, with no stated hour. Preserve the separate Hungarian online cutoff, 15 January 2027 at 14:00 WAT. Verify the official notice manually. [Existing evidence](ACQUISITION.md#first-editorial-checks) |
| Rockefeller SURF | Redirect | Verify the final first-party URL and its current-cycle evidence in a browser. Review the new exact URL and policy before changing the catalogue URL or allowlist. |
| Gates Cambridge | Partial | Recheck the January funding-round wording and course scope against the saved evidence. The earlier review records 7 January 2027 at 00:59 WAT for this listing. [Official timeline](https://www.gatescambridge.org/apply/timeline/) |
| Syntax Hacks | Partial | Recheck the organiser’s cutoff of 17 January 2027 at 23:00 WAT and any Devpost country exceptions manually. [Existing evidence and Devpost rules](ACQUISITION.md#devpost-manual-entries) |
| NNPC / TotalEnergies International Scholarship | Unavailable | Verify the official scholarship notice and current access by hand. Distinguish browser availability, replacement URL and programme status before updating the listing. |

## Six previously outstanding

- Femi Bewaji Undergraduate Scholarship and Hansen Leadership Institute now match their saved excerpts.
- GitHub Skills Introduction to GitHub and the three Microsoft Learn courses for Generative AI, Machine Learning and Web Development now show `skipped`. Their first-party landing pages passed the 20 December editorial review and still require weekly manual checks. The earlier approval for scoped GitHub API collection covers lead ingestion. The four landing pages need a separate access basis for scheduled checks. [Training review](TRAINING_REVIEW.md)

## Other manual pages

The other 23 skipped targets remain in manual review. The Sony competition was withdrawn and is outside the 63 eligible targets. No new policy or permission evidence supports changing the prior decisions. [Organiser policy review](ORGANISER_LINKS.md)

| Blocker | Listings and disposition |
| --- | --- |
| Consent required for linking | Sony World Photography Awards remains withdrawn until the World Photography Organisation grants written consent under §9.2. |
| Automated monitoring barred | freeCodeCamp stays manual under its Acceptable Use terms. |
| Consent or scope unresolved | Universitat Pompeu Fabra, Bristol Think Big, BIF, IBM SkillsBuild, Jobberman and UNICEF Agora need organiser confirmation. BIF also needs review of its canonical non-www host. |
| Exact URL or response unresolved | St. Gallen exceeds the byte cap and identifies a different canonical URL. InterMaths served HTML for robots.txt. DRK, Hult and IDEA WILD identify alternate canonical paths that need their own review. Nottingham returned an invalid robots response. Mercatus remains manual after the earlier partial response. |
| Policy basis incomplete | Mundus Journalism, EUI, GEM, Bridport, Awesome Foundation, FAO Academy, HerTechTrail, Rufford and Wikimedia remain manual. For Wikimedia, confirm the published identification and robot requirements before any approval. |

## Undated registrations

The 23 published undated registrations have current stored editorial evidence as of this review. 3MTT matched in the batch and has the earliest editorial recheck due at **04:18 UTC on 26 December**. The other 22 are due on 27 December UTC.

| Recheck by | Listings |
| --- | --- |
| 27 Dec, 11:45 UTC | AWS Educate, CS50x, GitHub Student Developer Pack, HP LIFE, The Odin Project, Notion for student organisations and VC4A |
| 27 Dec, 18:17 UTC | Awesome Foundation, BIF, FAO Academy, Mercatus, freeCodeCamp, HerTechTrail, IBM SkillsBuild, Hult Prize, Jobberman, DL4ALL and UNICEF Agora |
| 27 Dec, 21:37 UTC | Microsoft Generative AI, Web Development and Machine Learning for Beginners, and GitHub Skills Introduction to GitHub |

The daily approvals queue flags registrations 48 hours before their 168-hour evidence expires. Renewal requires editorial verification of the current intake, eligibility and application path, with refreshed evidence. This review used stored evidence and staging observations. [Editorial queue procedure](../org/LAUNCH_DECISIONS.md#editorial-queue)

## Checker change

The dispatcher deployed on staging in version 47 now requires the existing minimum visible text and document closing tag before accepting a saved excerpt match. A closing tag inside excluded markup does not qualify. This prevents brief or truncated responses from counting as a match even when they contain the saved excerpt. The 03:27 UTC staging batch predates this change. The focused link-check tests and TypeScript checks passed locally.
