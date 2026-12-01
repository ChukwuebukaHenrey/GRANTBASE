# Component inventory (Team C, task C1)

Status: structural research input. No colours, fonts, illustration or high-fidelity treatment is specified or implied; those wait for a founder-approved direction (CREATIVE_DIRECTION_OPTIONS.md) and the token process in docs/11-visual-handoff.md. Copy quoted is from docs/05-screens.md. Items marked PROPOSAL are not in docs/05.

## 1. Rules that apply to every component

| Rule | Detail |
|---|---|
| Standard | WCAG 2.2 AA. Check 1.4.3 text contrast (4.5:1; 3:1 for large text), 1.4.11 non-text contrast (3:1 for input borders, focus ring, icons that carry meaning), 2.4.7 and 2.4.11 focus visible and not obscured, 2.5.8 target size, 3.3.1 / 3.3.3 error identification and suggestion, 4.1.3 status messages. |
| Touch targets | 44 x 44 px minimum (`--tap-min`), including inline text links that are the only way to act (use padding, not font size). At least 8 px between adjacent targets. |
| Colour is never the only signal | Every status has a word. Sponsored = the word "Sponsored" plus a different background. Danger and urgent badges carry text (and optionally an icon with a text alternative). |
| Focus | Visible ring on every interactive element; never removed; not hidden under sticky bars. |
| Status messages | `role="status"` (polite); errors that block a form use `role="alert"` only for the summary after submit. |
| Labels | Every field has a visible label above it. Placeholders are examples only, never labels. |
| No JavaScript | Static pages must work without JS. Islands degrade to a link or a sign-in prompt. Prefer native `<details>`, `<form>`, `<select>`, `<dialog>`-free confirmations. |
| Motion | None required. Respect `prefers-reduced-motion`. No carousels, no autoplay, no skeleton shimmer (data cost, vestibular). |
| Weight | Listing and browse first load at most 150 KB (excluding Pagefind chunk). Icons inline SVG or CSS shapes, each under 1 KB; no icon font. |
| Dates | Always explicit WAT: "Fri 12 Feb 2027, 23:59 WAT". |
| Money | "₦25,000"; foreign amounts as given, never converted. |
| Language | Plain English, second person, no hype, no guarantee (docs/05 tone). |

## 2. Responsive rules

Mobile is the design; wider widths are the same content in a roomier layout, never extra content (docs/05).

| Width | Role | Layout rules |
|---|---|---|
| 320 | Lowest supported | Single column. 16 px side gutters (as `.wrap`). No horizontal scroll at 200% text size. Header collapses to logo plus menu control; badges wrap onto a second line instead of truncating. Filter controls stack full width. |
| 360 x 640 | Design target | Single column. Home: H1, count and search all visible above the fold at 640 px high; an optional hero illustration must not push search below the fold (docs/11). Listing: deadline, cost and the primary action visible without scrolling past the title block. Primary action full width. |
| 768 | Tablet / large phone landscape | Still mostly one column. Cards may sit in two columns when each stays at least 300 px wide. Listing detail: facts and action card may sit side by side only if the action card stays above the fold. Filters in one wrapping row. |
| 1280 | Desktop | Content max width (`--content-max`, 72 rem placeholder). Card grid of 2 or 3. Listing: facts left, sticky action card right (docs/05 diagram). Admin editor may use two columns. Line length 45 to 75 characters for reading text. |

Cross-cutting: zoom to 200% and 400% reflow (1.4.10) must work at 320 CSS px; no fixed heights on text containers; sticky elements must not cover focus or exceed about 56 px at 360x640.

## 3. Inventory

Columns: **States** = the states that must be designed; **A11y** = requirements beyond section 1; **Content limits** = lengths and rules; **Used on** = screens from docs/05.

### 3.1 Global shell

| Component | States | A11y | Content limits | Used on |
|---|---|---|---|---|
| Skip link | hidden, focused | First focusable element; targets `#main` | "Skip to content" | all |
| Site header with logo slot | default; menu closed; menu open (PROPOSAL for small widths) | Landmark `<header>`; logo link has a text alternative ("Grantbase home"); menu control is a button with expanded state, or a native `<details>` | Logo SVG at most 4 KB, legible at 24 px tall (docs/11) | all except admin |
| Primary navigation | default; current page marked; signed-in label changes "Sign in" to "Account" | `<nav aria-label="Main">`; current page uses `aria-current="page"` (text or weight, not colour alone) | Four to five items maximum; labels one or two words | all |
| Persistent search entry (PROPOSAL) | collapsed, focused | A search landmark or labelled input | Placeholder example only | all |
| Footer | default | `<footer>` landmark; links are 44 px high | Trust line verbatim: "Grantbase never charges you to find or apply for an opportunity."; links to verification, submit, partner, advertising policy (missing today), privacy, terms | all public pages |
| Breadcrumb | default | `<nav aria-label="Breadcrumb">`, current item not a link | "Browse › Scholarship" | S3, category pages (PROPOSAL) |

### 3.2 Opportunity data components

| Component | States | A11y | Content limits | Used on |
|---|---|---|---|---|
| Opportunity card | normal; closing soon (7 days or fewer); has fee; sponsored; rolling; closed (in archive, PROPOSAL); long-title clamp; no funding info | Title is the single link (large target); whole-card click is optional; heading level correct for context (h2 or h3); badges are text | Type label and organisation on one line, wraps; title 2 lines then wrap, never truncated without a way to read; summary clamp 2 lines (clamping must not hide content from screen readers) | S1, S2, category pages, saved (a simpler row) |
| Deadline badge ("countdown") | closes in N days; closes tomorrow; closes today; rolling; closed; not announced; urgent (7 days or fewer) | Text always; urgent state needs more than colour (word "Closes in 2 days" already does); do not rely on an icon alone | Values per docs/05: "Closes in 5 days", "Closes today", "Closes tomorrow", "Rolling", "Closed" | cards, detail, saved |
| Deadline block (full date) | dated; rolling ("Rolling: applications reviewed as they arrive"); not announced; closed | Use `<time datetime>` with the WAT date; date is real text, never an image | "Fri 12 Feb 2027, 23:59 WAT" | S3, saved, emails |
| Fee / cost badge | free ("Free to apply"); fee ("Fee: {fee_note}"); on card: "Application fee" | Text; danger styling reserved for fees (docs/11) | `fee_note` may be long: clamp on cards, full on detail | cards, S3 |
| Funding label | fully funded; partly funded; no funding; unknown (hidden today; PROPOSAL "Funding not stated") | Plain text, not colour | "Fully funded" / "Partly funded" / "No funding" | cards, S3 |
| Type label | one of 18 types | Text | Labels from docs/08 | cards, filters |
| Sponsored slot (card variant) | default | The word "Sponsored" precedes the title in reading order; distinguishable without colour; never `aria-hidden` | Same fields as an organic card; "Sponsored" above title; background differs from organic (token `color.sponsored.bg`) | S1 (not inside "Closing this week" or organic order), S2 placements (PROPOSAL positions), digest block |
| Facts list (summary list) | all fields present; some unknown | Use a definition list (`<dl>`) so label and value are associated | Rows: Deadline, What you get, Who can apply, Cost to apply, Last checked | S3 |
| Verdict panel ("Check my fit") | collapsed; loading (island not ready); no profile; meets_listed_criteria; no_blockers_found; check_official_page; not_eligible (with "Doesn't match: {labels}"); error | Native disclosure that works as a link to the official page without JS; verdict is text plus badge, never colour alone; result announced politely | Copy owned by `packages/eligibility/src/ui.ts` (`VERDICT_COPY`); none may promise eligibility (U-02). Do not show scores, percentages, or green ticks that read as approval | S3 |
| Evidence quote | one quote; several quotes; quote from a page that later changed | `<blockquote>` with `cite`; source host as link text; "checked {date}" as text | Quote at most 400 characters per field (editor limit); attribution "— example.org, checked 2027-01-03" | S3, A2 (editing) |
| Verification stamp | "Last checked {date}"; older than 30 days (PROPOSAL: show re-check pending) | Text | Date only; no seal graphic that implies certification | S3, cards (PROPOSAL) |
| Closed banner | shown | `role="status"`; placed directly above the H1 at content width (R16 pattern) | "**Applications have closed.** {Programme} usually runs every year. [Get the weekly digest] to hear when it reopens." Apply and Save hidden | S3 |
| Apply action card | open; open and signed out; closed (hidden); link blocked | The primary button states destination host in nearby text | "Apply on the official site"; "You will leave Grantbase for {host}. Grantbase never charges you." | S3 |
| Save button | default; saving; saved; signed out (goes to sign-in); error | Pressed state exposed (`aria-pressed` or a text change), not an icon swap alone; error via status region | "Save and remind me"; success "Saved. We will remind you 7 days and 2 days before the deadline."; error "Could not save. Please try again." | S3, saved |
| Share control (PROPOSAL) | default; copied | Use native share where available; fallback copy-link with status message | One action: "Share on WhatsApp" plus copy link | S3, category pages |

### 3.3 Discovery and input components

| Component | States | A11y | Content limits | Used on |
|---|---|---|---|---|
| Search field | empty; typing; results; no results; loading index (Pagefind) | Visible label or `role="search"` landmark with visible label; submit button is a real button | Placeholder "Try “engineering scholarship” or “SIWES Lagos”"; zero results copy "No matches for “{q}”. Check the spelling, or try a broader word like “scholarship”." | S1, S2, header (PROPOSAL) |
| Filter bar / filter sheet | closed; open; some applied (with count); none match; JS off (inert) | On mobile an inline wrapping row of five native `<select>`s is the placeholder. A "Filters" button opening a sheet is a PROPOSAL; if used, it needs focus management, a close button, and works as a plain form post without JS | Options listed only if live values exist; filters mirrored in the URL; count "{n} open" in a live region | S2, category pages |
| Select / chips for a filter | default; focused; selected; disabled | Native control preferred (low-end Android keyboards, no JS); each chip needs 44 px height and text | "Any", "This week", "This month" | S2 |
| Applied-filter summary | none; some | Each applied filter removable with its own 44 px button; "Clear filters" link | Visible text of each filter | S2 (PROPOSAL) |
| Result count | normal; zero | `aria-live="polite"` | "{n} open" | S2 |
| Pagination or "show more" | has more; end | Real links, not infinite scroll (breaks back-button, wastes data; R01 caution). A "Show next 20" link with a URL works without JS | Page size about 20 cards to fit the 150 KB budget (PROPOSAL, to be measured) | S2, category pages |
| Sort control | soonest first (default); recently added | Native select or two links | "Deadline soonest first", rolling last; `?sort=recent` | S2 |
| Category tiles (PROPOSAL) | default | Plain links with counts as text | Discipline label from docs/08 plus live count | S1, menu |

### 3.4 Forms and feedback

| Component | States | A11y | Content limits | Used on |
|---|---|---|---|---|
| Text field with label, hint, error | default; focused; filled; invalid (message under the field and linked with `aria-describedby`); disabled; read-only | Visible label; error text starts with a word that is not colour alone ("Error: ..."); 3:1 border; `autocomplete` and `inputmode` set (email, tel); input at least 16 px so iOS and Android do not zoom | One message per field; no placeholder-as-label | S7, S9, S10, S11, report form, A2 |
| Textarea | as above plus character count (A2 summary "40 to 600 characters"; report details) | Count announced politely, not on every keystroke | Limits per field | S3 report, S10, S11, A2 |
| Select | default; focused; invalid | Native element | Options short | S10, S11, A2 |
| Checkbox / consent | unchecked; checked; invalid (required) | Label is the click target; consent wording in full text beside it, linked to privacy | S7 "I am 18 or older"; S9 consent (age wording pending counsel, see docs/legal/README.md) | S7, S9 |
| Radio list | none selected; selected; invalid | Fieldset with legend | Report reasons: "The deadline is wrong", "The link is broken or goes somewhere else", "Who can apply is wrong", "This looks like a scam or asks for money", "Something else" | S3 report, S10 ("I am") |
| Buttons | primary; secondary; destructive; disabled; loading ("Sending…") | 44 px minimum, visible focus ring; disabled state keeps text readable (3:1) and, when possible, remains focusable with an explanation instead of silently doing nothing | Verb first: "Subscribe", "Email me a sign-in link", "Delete my account permanently" | all |
| Turnstile / verification widget | idle; verifying; failed; offline | Must work with keyboard; failure copy: "Please complete the verification check." | Third-party script weight must be counted in the page budget | S3 report, S9, S10, S11 |
| Form status message | sending; success; validation; 403; 422; 429; 503; offline | `role="status"`; text stays after submit; form contents preserved on failure | All shared copy in docs/05 "Shared form states", e.g. offline: "You seem to be offline. Your answers are still here; try again when you are connected." | S3, S9, S10, S11 |
| Page-level status banner | info; success; error | `role="status"` above the H1 (R16 pattern); stays until navigation; not a timed toast | "Your account has been deleted."; "{n} saved item(s) were removed from Grantbase. We emailed you about each one." | S1, S6, others |
| Confirmation dialog | open; confirm; cancel | Native `<dialog>` with focus return, or a dedicated confirm page that works without JS (preferred on low-end devices) | "Delete your Grantbase account permanently?" | S7 |
| Toggle (reminders) | on; off; saving; error | Switch exposed as a checkbox or `role="switch"` with text state, not colour | "Reminders on." / "Reminders off. We will not email you about deadlines." | S7 |
| Disclosure ("Delete my account", "Check my fit") | closed; open | Native `<details>`; summary is 44 px high | Short summary label | S3, S7 |

### 3.5 Pages and trust components

| Component | States | A11y | Content limits | Used on |
|---|---|---|---|---|
| Interstitial ("Leaving Grantbase") | loading status unknown; risky listing under 72 hours; database unreachable; blocked; closed; not found | One H1, one primary action, one way back; official URL in a monospace box that wraps (no horizontal scroll) | H1 "Check before you continue"; button "Continue to the official site"; `rel="noopener noreferrer nofollow"`; blocked H1 "This link is no longer available"; closed "Applications have closed" | S4, S5 |
| Warning / scam notice | default | Text-led warning (R17); icon has a text alternative or is decorative | Short; links to "How we check listings" | S3, S5, S12, footer |
| Empty state | no results; nothing closing this week; saved empty; reports empty; submissions empty | Heading plus a next action as a real link; no illustration required | Copy from docs/05, e.g. "You haven't saved anything yet. Tap **Save and remind me** on any listing." [Browse opportunities] | S1, S2, S6, A3, A4 |
| Loading state | loading saved ("Loading your saved opportunities…"); signing in ("Signing you in…") | Text plus `role="status"`; no spinner-only; no skeleton shimmer | Copy from docs/05 | S6, S8 |
| Error state (page) | could not load; offline | Retry action as a real button or link; explain what is kept | "We could not load your saved list. Check your connection and refresh." | S6, S7 |
| Saved list item | open; rolling; closed; removed by editors | Remove button names the item ("Remove {title}"); 44 px | Title, deadline, remove | S6 |
| Calendar link card | not created; created; regenerated | Link in a read-only field the user can copy; warning text visible | "Anyone with the link can see your saved deadlines, so don't share it." | S6 |
| Account card | reminders; profile; sign out and delete | Each card is a labelled section | Profile saved text "Saved on this device." | S7 |
| Profile form | empty; filled; saved | Fields Level, State of origin, Citizenship (add Course/discipline if G5 is resolved) | "Saved on this device only..." | S7 |
| Sponsor information blocks | buy / cannot buy lists; enquiry | Lists, not tables on mobile | "What you can buy" and "What you can't buy" | S11 |
| Markdown content page | long text | Headings in order, readable line length, anchor links such as `#report` | Plain language | S12, S13 |

### 3.6 Email components (digest and transactional)

| Component | States | A11y / constraint | Used on |
|---|---|---|---|
| Digest container | standard; thin week (not sent below 5 items, docs/07) | Single column, 600 px max, table-based for old Android mail clients, text alternative file | S9 journey |
| Digest item row | new; closing soon; sponsored | Same fields as card; "Sponsored" word and distinct background; link text descriptive | digest |
| Primary email button | default | Bulletproof button with text; 44 px; contrast 4.5:1 | all emails |
| Footer block | all P3 emails | Trust line, one-click unsubscribe link, plain address; required by dispatch rules (docs/07) | all |
| Reminder email | 7 days; 2 days; corrected; withdrawn | One action, deadline in WAT | reminder journey |

### 3.7 Admin console components (A1 to A4)

Desktop-first but must not fail at 360 px. WCAG 2.2 AA applies equally.

| Component | States | A11y | Content limits | Used on |
|---|---|---|---|---|
| Queue tabs | Drafts; In review; Needs re-check; Open reports; Submissions; each with count | Tab pattern or links; current tab marked by text; not colour alone | Counts as numbers | A1 |
| Queue row | normal; risk "2nd review"; risk "admin" | Risk is text | "{Programme} ({label})", "{status} · deadline {date or rolling}" | A1 |
| Listing editor fieldsets | five sections in docs/05 order | One fieldset and legend per section; errors summarised at top and by field; publish button explains why it is disabled | Summary 40 to 600 characters; evidence quote 400 characters | A2 |
| Evidence row editor | add; remove; invalid | Row group labelled with row number; "Add evidence" button | field, URL, quote | A2 |
| Risk meter | normal; second editor; admin only | Text sentence, not just a coloured bar | "Risk {n}: normal / needs a second editor / admin must publish ({signals})" | A2 |
| Action confirmations | Save draft; Publish; Withdraw with reason | Reason prompt required for withdraw; result messages in status region | Copy from docs/05 | A2 |
| Report card | open; confirmed; dismissed | Reporter note rendered as plain text (never HTML) | "{field} on {cycle} · {time}" | A3 |
| Submission line | new | Plain line | "S-{id} · {title} · {organisation} · {host} · {deadline text}" | A4 |
| Staff gate | signed out; not staff | Clear message and sign-in link | "This page is for Grantbase editors. [Sign in] with your staff email." | A1 |
| Sponsor campaign panel (PROPOSAL) | draft; live; ended | Label preview that shows exactly how "Sponsored" renders | placement, dates, report | new |

## 4. Not specified in docs/05 but needed before build (PROPOSAL)

1. A single decision on the common apply path versus the interstitial (IA doc G4).
2. A mobile navigation pattern.
3. A mobile filter pattern (inline selects vs sheet) with a no-JS fallback.
4. Where sponsored cards sit in lists and how many per page.
5. Course or discipline in the member profile so the fit check can use it (G5).
6. Pagination style (links, not infinite scroll).
7. Share control.
8. Offline and slow-network states for Saved.

## 5. Test notes for QA (suggestions)

- Keyboard-only run of S1 to S3, the report form and the sign-in flow.
- 320 px width with 200% text; confirm no horizontal scroll.
- Grayscale screenshot: sponsored, fee, urgent and verdict states must still be distinguishable by their words.
- JavaScript off: Home, Browse (all cards visible), Listing (fit check falls back to a link), Interstitial.
- Throttled slow-3G load against the 150 KB budget.
