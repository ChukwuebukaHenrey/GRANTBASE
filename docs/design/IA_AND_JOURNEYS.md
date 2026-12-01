# Information architecture and journeys (Team C, task C1)

Status: research input. Routes marked **PROPOSAL** are not in docs/05-screens.md and need product approval before anyone builds them. Nothing here is visual design.

Sources: docs/05-screens.md (routes S1-S15, A1-A4), docs/07-notifications.md, docs/08-taxonomy.md (17 disciplines, 18 types, 17 levels), and the placeholder pages in `apps/site/src/pages`. Reference ids (R01...) point to REFERENCE_BOARD.md, whose evidence is search-excerpt level only.

## 1. Sitemap

### 1.1 Routes that exist in docs/05

| Route | Screen | Render | Auth | Primary nav | Footer |
|---|---|---|---|---|---|
| `/` | S1 Home | static | none | logo | no |
| `/browse` | S2 Browse and search | static + filter script + Pagefind | none | Browse | no |
| `/p/{slug}` | S3 Listing detail | static + islands (save, report, fit) | none | no | no |
| `/go/{id}` | S4 interstitial, S5 blocked / closed / not found | Worker | none | no | no |
| `/saved` | S6 Saved | island | member | Saved | no |
| `/account` | S7 Account | island | none / member | Sign in or Account | no |
| `/auth/callback` | S8 Finish signing in | island | none | no | no |
| `/subscribe` | S9 Weekly digest sign-up | static + form | none | Weekly digest | no |
| `/submit` | S10 Submit an opportunity | static + form | none | no | yes |
| `/advertise` | S11 Partner with us | static + form | none | no | yes |
| `/about/verification` | S12 How we check listings | static | none | no | yes |
| `/privacy`, `/terms`, `/about/advertising-policy` | S13 | static (Markdown) | none | no | yes (advertising policy: not linked in the current footer) |
| `/confirm`, `/u/{token}` | S14 confirm / unsubscribe | Worker | none | no | no |
| `/404` | S15 | static | none | no | no |
| `/admin` | A1 queues, A2 editor, A3 reports, A4 submissions (panels, one route) | island | staff | none | none |

### 1.2 Proposed additions (PROPOSAL, need product approval)

| Route | Purpose | Why (evidence) | Build cost |
|---|---|---|---|
| `/scholarships`, `/internships`, `/fellowships`, `/competitions`, `/grants` (one per type code, only where live count passes the visibility rule) | Crawlable category landing pages with a real H1, intro line and filtered card list | Competitors win search on category and country URLs (R01, R02). docs/05 only mirrors filters in `?type=`, which is shareable but weak for search and has no page title or intro. | Low: same cards, static generation per code |
| `/scholarships/{discipline}` e.g. `/scholarships/engineering`, `/internships/computing` | Type x discipline pages. The founder's FUTO audience is mostly engineering and sciences. | Same. Apply the existing `disciplineVisible` rule (15 live, or 3 in 14 days) so no empty-looking page is generated. | Low to medium |
| `/for/{level}` or `/final-year`, `/siwes`, `/nysc` | Journey pages for students by stage | `siwes` is already a type; levels exist in the taxonomy. | Low |
| `/state/{state}` | State-of-origin and state-of-study pages (Imo, Anambra, etc.), since many awards are state-restricted | `eligible_states` is already in the data. | Low to medium |
| `/o/{org-slug}` | Organisation page: all current and past cycles, official site link, verification notes | Supports "usually runs every year" claim; Candid-style profile (R11); lets sponsors and organisers see themselves. | Medium (needs organisation data in the build) |
| `/closing` | "Closing this week and next" as a stable, shareable page (and the digest "web version") | Roundups are the shared unit (R02); also the target for "view in browser" in emails. | Low |
| `/archive` or `/browse?status=closed` | Closed listings, clearly labelled, for "when does this reopen" | Students search last year's programmes; avoids thin 410-like dead ends (R03, R10). | Low |
| `/share/{id}` or share control on S3 | WhatsApp-first sharing with a good link preview | First visit usually arrives via WhatsApp; per-listing OG images are already "a later phase" in docs/11. | Low |
| `/help` or FAQ | Reminders, fit check, how saving works, data use | Monzo-style help (R20). Today these explanations are scattered. | Low |
| `/about` | Who runs Grantbase, how it is funded | Trust; sponsor policy sits only in `/about/advertising-policy`. | Low |
| `/admin/sponsors` (separate staff panel) | Sponsor campaigns, placements, reports | `sponsor_report` is in docs/07 but docs/05 has no admin screen for sponsors or campaigns. | Medium |

### 1.3 Navigation model (structure only)

Current header (Base.astro): Browse, Saved, Weekly digest, Sign in. Four links at 360 px already wrap in the placeholder. docs/05 does not say how navigation behaves on mobile.

PROPOSAL, for the founder's decision, not fixed here:
- Mobile: keep a small number of always-visible items (Browse, Saved, Account), put the digest and the rest in one disclosure menu that works without JavaScript (native `<details>`), and keep search one tap away on every page (today search exists only on Home and Browse).
- Category entry points (type, discipline, state) as a block on Home and as a menu section.
- Footer: add "Advertising policy" and the proposed pages. Keep the trust line.

## 2. Gaps in docs/05 (findings)

| # | Gap or inconsistency | Evidence in the repo | Effect |
|---|---|---|---|
| G1 | No category landing pages (type, discipline, level, state) | Only `/browse?type=...` exists | Weak SEO, weak WhatsApp sharing, nothing to link a campus group to |
| G2 | No organisation pages | No route; org shown as muted text on the card | Cannot show an organiser's history or reassure sponsors |
| G3 | No closed or archive view | Closed banner on S3 only; `/go` returns 410 when closed | "When does it reopen?" has no home; stale links dead-end |
| G4 | The brief says apply goes through an interstitial, but docs/05 S4 shows the interstitial **only** when the database is unreachable or a risky listing is under 72 hours old | S3 action card says "You will leave Grantbase for {host}"; S4 is the fallback | Needs one decision: is the normal path a silent redirect after the on-page notice, or always an interstitial? The designer cannot design the common case until this is resolved. |
| G5 | Profile mismatch: S3 says "Add your level, course and state", but S7's profile form has Level, State of origin, Citizenship (no course) | docs/05 S3 vs S7 | The fit check cannot use course or discipline; copy promises it |
| G6 | No "Share" action on S3, though first visit is often from WhatsApp and S2 says filtered views are shareable | S2 text only | Missing the main growth action |
| G7 | Sponsored: rule is stated (word "Sponsored", different background, never in "Closing this week" or organic order) but no slot positions, counts or page list for browse, category pages, detail or digest | S1, S2, S11, docs/07 | Designer and sponsors cannot agree what is for sale |
| G8 | No copy or layout for S12 (verification), S13 (advertising policy), S14 (confirm, unsubscribe) beyond one-line mentions | Screen inventory only | Trust pages are the ones that must be best written |
| G9 | Two search controls on Browse (filter form and Pagefind box) with no stated interaction; and Home search goes to `/browse?q=` which only Pagefind reads | browse.astro | A student may type in one and expect both to apply |
| G10 | No guidance on mobile filter presentation (one row that wraps, five controls) | S2 says "one row, wraps on mobile" | Five native selects wrapping is hard to scan at 360 px |
| G11 | Saved-state model has only saved / removed; no applied or skipped; no sort | S6 | Members cannot manage a list of 10+ items |
| G12 | Sign-in is by emailed link, which on low-end Android can mean switching apps and losing the tab; return path after sign-in is `?next=` only | S7, S8 | Save-then-sign-in journey is the riskiest in the product |
| G13 | Reminders: copy says 7 and 2 days; nothing says what happens for a listing saved less than 2 days before the deadline, or rolling listings | S3, S7, docs/07 | Silent edge cases |
| G14 | No digest web view, no preference (by discipline or type), no frequency options | S9, docs/07 | One list for 17 disciplines will be mostly irrelevant for many readers (PROPOSAL: choose up to 3 interests) |
| G15 | Admin is one route with panels: no deep link to a listing, no mobile or small-screen intent stated, no sponsors screen | A1-A4 | Editors on laptops probably fine; link sharing between editors impossible |
| G16 | No offline or poor-connection state for the Saved list | Global rule covers forms only | Saved is the page people open on bad networks |
| G17 | No stated loading or error state for the fit-check panel | S3 | Island fails silently without JS |

## 3. Journeys

Each journey lists steps, what each screen must communicate, and failure/edge states. Copy quoted is from docs/05.

### J1 First visit from a WhatsApp link, to listing, fit check, save, reminder, apply

Context: a friend forwards `grantbase.ng/p/{slug}` in a campus group. The student is on a low-end Android, on mobile data, in the WhatsApp in-app browser, and has never heard of Grantbase.

| Step | Screen | What it must communicate | Edge or failure |
|---|---|---|---|
| 1 | WhatsApp preview card | Title, organiser, deadline in the link preview | PROPOSAL: OG image and title carry deadline; without it the preview is a bare URL (docs/11 lists per-listing OG as later) |
| 2 | S3 above the fold at 360x640 | Programme name, organiser, deadline in WAT with countdown, cost to apply (free or fee), one primary action | Page slow: text must render before JS; deadline never hidden behind an island |
| 3 | S3 trust | "Last checked", "Where this information comes from" with the evidence quote, trust line in the footer | Listing closed: closed banner, no Apply or Save, digest link |
| 4 | Check my fit | Opens a panel; if no profile: "Add your level, course and state on your profile to check your fit. It stays on this device." (G5) | No JS: the panel must degrade to a link to the official page, not an empty control |
| 5 | Verdict | One of four verdicts, wording from `VERDICT_COPY`; never "you are eligible" | Verdict "Check the official page" must not look like a failure |
| 6 | Save and remind me | Signed out: sent to `/account?next=/p/{slug}&save={id}` | Context loss: show the listing name and "you will come back here" on S7 (PROPOSAL); G12 |
| 7 | Sign in (S7, S8) | "Check your email for a sign-in link. It works once and expires in 1 hour." | Link opens in a different browser or app; expired link: "That link has expired or was already used. [Get a new sign-in link]." |
| 8 | Back on S3 | "Saved. We will remind you 7 days and 2 days before the deadline." | Save error: "Could not save. Please try again." Network drop: form contents kept |
| 9 | Reminder email at 7 and 2 days | Deadline, listing link, manage reminders, trust line | Deadline changed: `cycle_corrected` email; withdrawn: `cycle_withdrawn` |
| 10 | Apply | Button "Apply on the official site" with "You will leave Grantbase for {host}. Grantbase never charges you." then S4 or direct redirect (G4) | S4 shown: "We couldn't confirm this opportunity's status right now ({reason})." S5 blocked: 410 with "check the organiser's official channels" if already applied or paid |

Must-be-true across the journey: the deadline and cost to apply are visible without scrolling at 360x640; nothing requires a sign-in before reading; copy never implies a guarantee.

### J2 Browse by discipline

Context: a 300-level engineering student wants engineering scholarships and internships.

| Step | Screen | What it must communicate | Edge or failure |
|---|---|---|---|
| 1 | S1 Home | Count of open opportunities, search, category entry (PROPOSAL: discipline list) | Today there is no category entry on Home (G1) |
| 2 | Category page (PROPOSAL) or S2 with `?discipline=engineering` | H1 names the category; count "{n} open"; sort "soonest first" | Discipline under the visibility threshold: not offered |
| 3 | Filters | Type, Field, Level, Closing, No application fee | Combined filters return nothing: "No open opportunities match these filters. [Clear filters] or [get the weekly digest]..." |
| 4 | Card scan | Type, organiser, title, summary clamp, deadline badge, fee badge, funding | Sponsored card appears: word "Sponsored" and different background; never mixed into "Closing" lists |
| 5 | Open a listing | Back button returns to the same filtered list | URL carries filters (docs/05); no infinite scroll |
| 6 | Search text | Pagefind results | "No matches for “{q}”. Check the spelling, or try a broader word like “scholarship”." |

JS disabled: all cards shown, filters inert (docs/05). The category pages must therefore be real static pages, not client filters.

### J3 Subscribe to the weekly digest

| Step | Screen | What it must communicate | Edge or failure |
|---|---|---|---|
| 1 | Entry points: S1 card, empty-filter state, closed banner | Why: "Every Thursday morning ... One email a week, no account needed." | |
| 2 | S9 form | Email, 18+ consent (wording pending counsel), "We never sell or share it." | 403 "Please complete the verification check."; 422 server message; 429 "Too many requests. Try again in a minute."; offline: "You seem to be offline. Your answers are still here..." |
| 3 | Confirmation prompt | "Check your email and tap the link to confirm. If it isn't there in 5 minutes, check Spam or Promotions." | Never arrives: no resend control in docs/05 (PROPOSAL: a resend link after a wait) |
| 4 | S14 confirm | Confirmation state | Expired or reused token state has no spec (G8) |
| 5 | Digest email Thursday | Closing in the next 7 days, new items, sponsored block clearly labelled, one-click unsubscribe, trust line | Fewer than 5 items: not sent (docs/07) |
| 6 | Unsubscribe `/u/{token}` | GET shows a button; POST unsubscribes (docs/07) | Scanner prefetch: handled by design; confirm page needs reassuring copy |

### J4 Sponsor enquiry

Context: a bank, NGO or training provider wants to reach students.

| Step | Screen | What it must communicate | Edge or failure |
|---|---|---|---|
| 1 | S11 Partner with us | "What you can buy" (Featured event, Sponsored listing, Digest slot) and "What you can't buy" (organic ranking, unverified listings, student contact details) | Missing: price, examples of how a sponsored slot looks (PROPOSAL, a real label example) and the measurement statement |
| 2 | `/about/advertising-policy` | The rules in plain language | Not linked from the footer today |
| 3 | Enquiry form | Organisation, contact, goal; Turnstile | Same shared form states |
| 4 | Success | "Thanks. Your reference is E-{n}. We reply within 2 working days." | No automated email stated |
| 5 | Internal | Editor sees the enquiry | No admin screen for enquiries or campaigns in docs/05 (G15) |

Key tension to design for: the page must be attractive to buyers while showing students exactly how sponsored items are labelled. Honest labelling is the product.

### J5 Editor publish and withdraw

| Step | Screen | What it must communicate | Edge or failure |
|---|---|---|---|
| 1 | A1 queues: Drafts, In review, Needs re-check, Open reports, Submissions | What needs me now; risk badge "admin" or "2nd review" | Not staff: "This page is for Grantbase editors. [Sign in] with your staff email." |
| 2 | A2 editor, fieldsets in order: Programme, This cycle, Evidence, Risk check, Actions | Required evidence before publish | GB023 "Add at least one evidence quote from the official page before publishing."; slug clash "That URL slug is taken or invalid." |
| 3 | Risk line | "Risk {n}: normal / needs a second editor / admin must publish ({signals})" | Editor lacks rights: Publish disabled with the reason, not just greyed |
| 4 | Publish | "Published (version {n}). The site rebuilds within about 5 minutes; {k} saver(s) will be emailed about the change." | Site build lag: listing not yet public; state this |
| 5 | Withdraw | Prompt for reason; "Withdrawn. /go links are blocked now; {k} saver(s) will be emailed." | Wrong item withdrawn: no undo in docs/05 (PROPOSAL: re-publish path) |
| 6 | A3 report handling | Confirmed or Dismissed; scam reports same day | SLA 2 working days |

### J6 Returning member checks Saved and acts on reminders (PROPOSAL journey, not in the brief but implied by S6)

Steps: open `/saved` (from the reminder email), see items ordered by deadline, add the calendar link, remove items. Edge states in docs/05: loading, signed out, empty, error, items removed by editors. Gap: no "applied" state and no sort (G11). Offline: nothing specified (G16).

### J7 Report a problem

On S3 pick a reason (including "This looks like a scam or asks for money"), details, Turnstile, Send. Success: "Thank you. An editor will check this within 2 working days." Edge: 429 copy exists. Gap: scam reports promise same-day handling internally but the public copy says 2 working days; decide what to tell the student for scams.

## 4. What I could not do

- No page of any reference was viewed. IA conclusions rest on docs/05, the repo, and search-excerpt evidence (see REFERENCE_BOARD.md section 0).
- No user research was done. Card-sort the filter and category labels with FUTO students before locking them (R20).
- Nothing was tested at 360x640 in a browser.
