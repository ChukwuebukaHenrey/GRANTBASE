# Creative direction options (Team C, task C1)

Status: **options for the founder to choose between. Nothing here is decided.** No palette values, font names to commit to, logo or illustration work, or high-fidelity UI are specified. Once a direction is chosen, fill the slots in docs/11-visual-handoff.md via the process described there.

Evidence caveat: references (R01...) are in REFERENCE_BOARD.md and are graded S (search-excerpt) or U (unverified). No page was viewed. Whichever option you lean towards, open its supporting references in a browser at 360 px on a slow connection first.

## What every option must respect (from docs/05 and docs/11)

360 x 640 first; 150 KB first-load budget; one web font family at most (subset, 40 KB total) or the system stack; no carousels or autoplay; 44 px targets; WCAG 2.2 AA; "Sponsored" is a word; danger styling only for fees, blocked links, not-eligible and destructive actions; fit verdicts never promise eligibility; honest, plain, second-person copy.

## Ruled out in all options (generic AI-SaaS look)

Purple-to-blue or mesh gradients; glassmorphism and blur; decorative dashboards and charts; fake statistics, testimonials or logo walls; floating 3D blobs and stock "student with laptop" imagery; over-rounded pill cards with large soft shadows; emoji as iconography; auto-animating hero sections; stat counters that count up. If a number is shown it must be a real live count ("214 open", computed from the build, docs/05 S1).

---

## Option 1: The Notice Board (editorial, print-led)

**In words.** A well-set public notice. Text does the work: confident headings, tight but readable body, thin rules to divide sections, almost no boxes. Cards become ruled entries on a page: type and organiser in small caps-style text, title large, deadline in a clearly set line of its own. Colour is minimal: paper-like background, one dark ink, one accent used only for actions and focus. Urgency and fees are marked by words and weight, with colour as a second signal. Sponsored entries are set inside a visible, labelled frame so the label reads like a printed "Advertisement" line. Imagery: none by default; if anything, a single small linework mark. Voice: calm, official, helpful.

**Why it could suit Grantbase.** Trust is the product (verification, evidence quotes). A civic-publication feel matches "official evidence" and keeps the page light. It maps to the founder's legacy taste for a serif display face with a sans body, but could be delivered with one family to meet the font rule.

**Supporting references.** GOV.UK components for banner, warning and disclosure (R16, R17, R18); Monzo plain-language standard (R20); Linear changelog's dated, labelled entries (R22); Stripe's fixed section order (R23); Are.na's hairline restraint (R24, low reliability); Opportunity Desk's closing-soon roundups for what to organise (R02).

**Risks and costs.**
- Can read as dry or bureaucratic to a 19-year-old; needs warmth in copy and a few well-judged moments.
- A serif display face costs bytes; the system stack or a single variable font must carry it.
- Dense text without boxes can be harder to scan on slow, small screens if spacing is poor; test at 360 px.
- Looks too much like government and may reduce the sense that this is "for students".

## Option 2: The Campus Pass (bold, warm, colour-blocked)

**In words.** Energetic, local and confident. Flat blocks of strong colour used structurally (one block per deadline state: closing soon, open, closed), large type for deadlines, chunky 44 px+ buttons, big simple icons drawn as basic shapes. Cards are flat colour panels with a thick left or top edge for the type, no shadows. The mood is closer to a student union, a poster on a campus noticeboard, or a transport ticket than to software. Colour carries identity strongly, but every state also has words. Sponsored is a different panel treatment with a prominent "Sponsored" tag. Imagery: optional bold geometric pattern or Nigerian-inspired pattern work, kept small and cached.

**Why it could suit Grantbase.** It will feel "ours" and memorable on WhatsApp previews, and it can borrow from the founder's navy and gold legacy palette (an input, not a decision) to keep continuity. Clear colour blocking helps fast scanning on bright screens in daylight.

**Supporting references.** Jumia's data-light shell lessons (R27) for restraint under the colour; Google News Lite's text-first cards (R29); Welcome to the Jungle's key fact as a tag (R13); Devpost's prominent prize facts (R09); Paystack, Konga and MySchool.ng as local expectations to check against (R26, R28, R04, all grade U, so verify before using).

**Risks and costs.**
- Colour is a heavy lift for accessibility: gold on cream or navy needs checked 4.5:1 contrast; saturated blocks on cheap, low-brightness LCD panels can band or glare.
- Easy to drift into generic fintech or "startup bright" if not tightly controlled.
- If colour carries state, colour-blind users and grayscale screens will lean on the word labels; designers must not cheat.
- Pattern work or illustration adds bytes and commissioning cost; keep optional.
- More branding surface means more to change if the founder later redirects.

## Option 3: The Ledger (utilitarian directory, dense list)

**In words.** A fast, honest index. The main unit is a row, not a card: deadline on the left in a fixed column, title and organiser next, type and fee as plain text tags. Everything lines up so the eye can scan deadlines down the page. Monochrome by default with one functional accent; very little decoration; tabular figures for dates and amounts; no hero, no images. Filters are an always-visible, plain form. Sponsored rows sit in a clearly separate, labelled band at the top or bottom of a list, never in the stream. The design signal is competence and speed.

**Why it could suit Grantbase.** It is the lowest-risk option for data cost and the 150 KB budget, and the most honest about deadlines, which is the thing students are scanning for. It follows how grant and competition databases work (R08, R10, R09) and would age well as the catalogue grows.

**Supporting references.** Grants.gov status vocabulary and URL-carried filters (R08); Kaggle's active-by-default listing (R10); Devpost's status and prize facts (R09); Wellfound's structured-filters-first approach (R12); Google News Lite's text-first data saving (R29); Linear's dated, labelled timeline for "Recently added" (R22).

**Risks and costs.**
- Can feel cold or like a spreadsheet; weakest at building affection and sharing on WhatsApp.
- Rows become cramped at 320 to 360 px if three data points compete; some information must move to a second line.
- Less room to show a distinct brand; harder to defend against competitors who look friendlier.
- Dense lists raise cognitive load for first-time or lower-literacy users.

---

## How the options differ

| Dimension | 1 Notice Board | 2 Campus Pass | 3 Ledger |
|---|---|---|---|
| Primary unit | ruled entry | colour panel | table-like row |
| Dominant feeling | trustworthy, official | energetic, local | fast, competent |
| Use of colour | very low | high, structural | low, functional |
| Type | text-led, one display moment | large, bold | utilitarian, tabular figures |
| Imagery | none or linework | optional geometric pattern | none |
| Page-weight risk | low to medium (font) | medium (pattern, colour work) | lowest |
| Contrast risk | low | highest | low |
| Fits founder's legacy taste | partly (serif, editorial) | strongly (navy, gold) | weakest |
| WhatsApp share appeal | medium | high | low |

A hybrid is possible (for example, the Ledger's row for browse lists with the Notice Board's text voice on detail pages), but pick a lead direction first.

## Decision checklist for the founder

Please answer these; each unblocks a specific piece of work.

1. Which option is the lead direction (1, 2, 3), or which two to blend? If none, what is missing?
2. Is it acceptable to ship with the system font stack for the first release and add one web font later? (docs/11 allows one family, at most 40 KB.)
3. Do you want to keep the navy and gold from the legacy site, keep only one of them, or start fresh? Note the contrast risks.
4. How warm or official should the tone feel (1 to 5)? Who is the main voice: Grantbase as an organisation, or a person?
5. Is the Grantbase name set, and who supplies the logo? Is a text wordmark acceptable for launch? (docs/11 placeholder is text.)
6. Decide the apply path: always an interstitial, or an on-page notice and then redirect, using the interstitial only in risk cases? (IA doc G4.)
7. Approve or decline the PROPOSAL pages: category landing pages (type, discipline, state), organisation pages, `/closing`, archive, help, share. These affect structure before any visual work.
8. Sponsored: how many slots per page, and where? Is a visibly separate band acceptable in lists? (IA doc G7.)
9. Should the fit check include course or discipline in the profile? (IA doc G5.)
10. Will you provide 3 to 5 real student contacts at FUTO for a 20-minute card-sort of filter and category labels?
11. Who will open the 32 reference URLs on a real Android phone on mobile data and tell us which ones hold up? (Evidence grades in REFERENCE_BOARD.md.)
12. Any visual that must not appear (colours, symbols, imagery) for cultural, political or brand reasons?

## Next steps once you choose

1. Record the choice and any exclusions here.
2. Designer maps references to the token slots in docs/11 (adds the "Final" column) and runs the contrast checks.
3. Produce low-fidelity wireframes for S1, S2, S3 and the digest at 360 and 1280 px from COMPONENT_INVENTORY.md, then iterate before any high-fidelity work.
4. Anything needing new structure goes through a spec change to docs/05-screens.md first.
