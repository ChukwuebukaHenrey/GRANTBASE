---
name: design-principles
description: Apply Grantbase's student-first product principles when designing or reviewing opportunity discovery, listing details, application paths, eligibility, costs, deadlines, sponsorship, privacy, and mobile accessibility.
---

# Grantbase design principles

Grantbase helps Nigerian students decide which opportunities are worth their time and take the next step through the organiser. Use these principles for page structure, interface copy, components, loading and error states, and shared links.

## Ground decisions in the current catalogue

Before designing or reviewing a change, read the affected screen and its shared display rules. Sample real records in the current public catalogue export. Inspect the cycle and version, summary, benefit, fee fields, status, time zone, destination, and evidence quotes with their URLs and retrieval dates. The 29 December 2026 baseline was a 40-record export from public.v_public_cycle. Use a newer public export when available. The examples below are for design review. Recheck their current cycle before using their particulars in public copy.

- [Listing detail and field-level source quotes](../../../apps/site/src/pages/p/%5Bslug%5D.astro)
- [Discover cards](../../../apps/site/src/components/OpportunityCard.astro), [shared display rules](../../../packages/catalogue/src/display.ts), and [deadline and cost helpers](../../../packages/catalogue/src/index.ts)
- [Verification and problem reporting](../../../apps/site/src/pages/about/verification.astro) and [production official-link handling](../../../apps/worker/src/index.ts)

## Make important claims traceable

Put decision-critical facts where the student can see them. Give the organiser, cycle, deadline, eligibility, actual benefit, cost and route a clear source. Use the organiser's current notice or documented authorised portal for that cycle. Pair source quotes with a usable link and date checked. Use distinct language for facts the source confirms, information that is missing, and sources that disagree. Keep the official requirements and a way to report an error or suspicious payment request within reach.

Treat verification as a dated check of specific facts. The organiser decides eligibility, selection, payment and any visa outcome. Preserve conditions, exclusions, limited places, competitive awards and open-status uncertainty in short copy, search results and shared previews. Where a deadline has passed, a check is stale, or a link has been blocked, explain the state and offer a safe next step. An outbound click or a private tracker update cannot establish submission or acceptance. See [fit verdict copy](../../../packages/eligibility/src/ui.ts) and [application return handling](../../../apps/site/src/scripts/application-return.ts).

## Show what a student actually pays or receives

Distinguish Grantbase's free service, the organiser's application or admission charge, the benefit an award provides, and expenses the student may still pay. State the currency, amount, timing and scope of a verified charge. Include relevant waivers, prerequisites such as a paid course application, and likely budget items only with appropriate qualification. Treat an absent or ambiguous fee as unconfirmed. Reserve “Free to apply” for explicit evidence. Use “fully funded” only when the official notice explicitly describes that coverage. A tuition waiver, a stipend, a prize and a reimbursement answer different student questions. Identify which costs are covered, who pays up front, and which expenses still need checking.

Review with [Radboud](https://www.ru.nl/en/education/scholarships/radboud-scholarship-programme) and its [application fee rules](https://www.ru.nl/en/education/application-and-admission/application-fee-for-non-dutch-prior-education), the [EMAI tuition waiver](https://www.upf.edu/web/emai/access-admission), and the [Bridport short story entry fee](https://bridportprize.org.uk/the-competition/short-story/).

## Make the next deadline clear in WAT

Show exact verified times in West Africa Time, including the local calendar date after conversion. Keep organiser time and time zone in the source context. Watch for midnight crossings and daylight saving at the source. Label date-only deadlines “time not stated” and leave countdowns and exact-time reminders for confirmed cutoffs. Identify rolling opportunities and registration observed open without a published closing date on their own terms. Name deadlines by step, such as registration, nomination, funding, application, submission and references. Surface the earliest required action of the applicable route.

Review with [Gates Cambridge's course-dependent dates](https://www.gatescambridge.org/apply/timeline/), where 11:59 pm UK time on 6 January becomes 12:59 am WAT on 7 January, and the date-only [NNPC and TotalEnergies scholarship notice](https://csr-ngscholarship.totalenergies.com/).

## Treat Nigeria fit as specific eligibility

Check nationality, residence, institution and mode of participation separately. Use Nigerian qualifications and stages as the organiser states them, including WAEC, NYSC, HND or degree equivalence, year of study, state restrictions, and who must confirm a grade conversion. Clearly describe travel, location and timing requirements. Keep organiser eligibility distinct from Grantbase account eligibility. A fit check can identify known blockers and what still needs checking. Leave the official requirements and route available regardless of the fit result. See the [eligibility engine](../../../packages/eligibility/src/engine.ts), [ISTA PhD admissions](https://phd.pages.ista.ac.at/phd-application-admission/) and [Checkpoint 01](https://one.checkpointhacks.org/).

## Give the student an exact next step

A student should be able to say what to do first, where to do it, what to prepare, and what must happen before the final deadline. Use a CTA that matches the verified destination. Use an application label for a direct application. Label an organiser information page as such and explain what to click or do on arrival. Give the official portal, email, office or postal address only when verified, and state what to send and to whom. For conditional or indirect routes, explain the sequence, any necessary wait or prerequisite decision, and the next action if a step fails. When the exact route cannot be confirmed, say what is known and provide the safest official place to ask. Preserve the existing official-link safety checks.

Review these routes in detail:

- **Admission first, then scholarship form.** For [Manchester Global Futures](https://www.manchester.ac.uk/study/international/country-specific-information/nigeria/scholarships/), a qualifying unconditional master's offer comes before submission of the emailed scholarship form.
- **Contact a group.** For [ISTA scientific internships](https://phd.pages.ista.ac.at/scientific-internships/), find a relevant research group and send a PDF CV, motivation and proposed dates. The organiser recommends applying four months ahead and the group needs funding.
- **Complete a local step before the portal cutoff.** For [Stipendium Hungaricum in Nigeria](https://education.gov.ng/stipendium-hungaricum-scholarship-2027-2028-academic-year/), submit document copies to Nigeria's Department of Scholarship Awards by its earlier deadline, then meet the online cutoff.
- **Send a physical submission.** For [MEXT teacher training in Nigeria](https://www.ng.emb-japan.go.jp/itpr_en/edu.html), use the embassy's forms and deliver or post a hard copy to the MEXT Selection Committee at the published Abuja address.

## Keep sponsorship separate and protect student privacy

Label every paid placement “Sponsored” before its title in a visually distinct treatment, including shared or distributed versions. Apply the same verification checks as for organic listings. Payment cannot influence organic ranking, closing-soon lists or fit results. Partner reporting uses aggregate metrics. See the [advertising policy](../../../docs/legal/advertising-policy.md), [organic ordering](../../../packages/catalogue/src/display.ts) and [sponsor metrics](../../../packages/commercial/src/index.ts).

Keep discovery, listing facts, fit requirements and outbound routes available without signing in. Keep fit inputs on the device. Collect only what a feature needs, explain why at the point of collection, and preserve consent and deletion controls. Keep profile data, account information and private tracker activity out of public URLs, analytics payloads and sponsor disclosures. Distinguish public access from the 18+ account requirement. See the [account implementation](../../../apps/site/src/pages/account.astro), [usage counters](../../../apps/site/src/scripts/usage.ts) and [privacy notice](../../../docs/legal/privacy.md).

## Make the decision work on a phone

Start with a small phone on slow data, including a direct visit from WhatsApp. Give the title, availability, cost, deadline and next action an obvious reading order. Keep essential facts and official instructions usable before scripts load. Use semantic headings, descriptive link text, labelled inputs, visible and unobscured focus, and comfortably sized touch targets. Support text zoom and reflow, keyboard and screen-reader navigation, and reduced motion. Use text for status and warnings alongside visual cues. Announce actionable state changes and preserve a way back when sign-in, filtering or an outbound link interrupts the journey.

Review at narrow widths and with keyboard, assistive technology and slow or disabled JavaScript as appropriate. Check a direct route, an indirect route, and closed, unknown-fee, missing-time and unavailable-link states. Follow the CTA through to the expected official handoff. Use the [accessibility suite](../../../tests/e2e/a11y.spec.ts), [phone navigation tests](../../../tests/e2e/phone-navigation.spec.ts), [slow connection tests](../../../tests/e2e/slow4g.spec.ts) and [application return tests](../../../tests/e2e/application-return.spec.ts).
