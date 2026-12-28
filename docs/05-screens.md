# 05 · Screen specifications

Structural specs: layout, content order, every state and the exact copy. Visual styling (colour, type, spacing, imagery) lives in token **slots**; the founder-approved design (Dec 2026) is mapped to them in [11-visual-handoff.md](11-visual-handoff.md), and what was built versus deferred is in [design/IMPLEMENTED.md](design/IMPLEMENTED.md). The Astro pages in `apps/site/src/pages` implement these specs.

## Global rules

| Rule | Detail |
|---|---|
| Design width | Mobile first at **360 × 640** (most common Android viewport for the audience). Must also work at 320 wide. Desktop is a wider layout of the same content, never extra content. |
| Weight budget | Listing and browse pages ≤ 150 KB transferred on first load, excluding the Pagefind index chunk. One web font family (Stack Sans Headline, Latin subset, 400 + 600, `font-display: swap`, ≈ 37 KB); headings use the system neo-grotesk stack. supabase-js loads only on pages that need a session (saved, account, auth callback, admin) or on the Save tap. |
| Touch targets | ≥ 44 × 44 px (`--tap-min`). |
| Dates | Always WAT and explicit: "Fri 12 Feb 2027, 23:59 WAT". Countdown badge beside it: "Closes in 5 days", "Closes today", "Closes tomorrow", "Rolling" (no fixed deadline), "Deadline not announced" (no date and not rolling), "Closed". The date is rendered at build time; the badge is recomputed in the browser from `data-countdown` (GB-F-024), and a daily rebuild covers visitors without JavaScript. |
| Money | Naira as "₦25,000". Foreign amounts as given, e.g. "US$5,000", never converted. |
| Trust line | Every page footer and every email: "**Grantbase never charges you** to find or apply for an opportunity." |
| Sponsored | Any paid slot has the visible word "Sponsored" above its title and a different background token. Never in "Closing this week" or organic order. |
| Offline / slow | Forms keep their contents on network failure and say so. Static pages work without JavaScript; islands degrade to a sign-in prompt or a link. |
| Accessibility | WCAG 2.2 AA. Every status message uses `role="status"`. Every form field has a visible label. Colour is never the only signal (badges have text). |
| Tone | Plain, direct, second person. No hype ("amazing", "life-changing"), no guarantees of eligibility or success. |

## Screen inventory

| ID | Screen | Route | Render | Auth |
|---|---|---|---|---|
| S1 | Home | `/` | static | – |
| S2 | Discover (browse + search) | `/discover` (`/browse` → 301 with query, ADR-40) | static + filter script (+ Pagefind on search) | – |
| S3 | Listing detail | `/p/{slug}` | static + save, report, fit islands | – |
| S4 | Leaving Grantbase (interstitial) | `/go/{id}` | Worker | – |
| S5 | Link blocked / closed | `/go/{id}` | Worker | – |
| S6 | Saved | `/saved` | island | member |
| S7 | Account (sign-in, reminders, profile, delete) | `/account` | island | – / member |
| S8 | Finish signing in | `/auth/callback` | island | – |
| S9 | Weekly digest sign-up | `/subscribe` | static + form | – |
| S10 | Submit an opportunity | `/submit` | static + form | – |
| S11 | Partner with us | `/advertise` | static + form | – |
| S12 | How we check listings | `/about/verification` | static | – |
| S13 | Privacy, Terms, Advertising policy | `/privacy`, `/terms`, `/about/advertising-policy` | static (Markdown) | – |
| S14 | Confirm / unsubscribe pages | `/confirm`, `/u/{token}` | Worker | – |
| S15 | Not found | `/404` | static | – |
| A1 | Editor console: queues | `/admin` | island | staff |
| A2 | Listing editor | `/admin` (panel) | island | staff |
| A3 | Reports queue | `/admin` (queue) | island | staff |
| A4 | Submissions queue | `/admin` (queue) | island | staff |

---

## S1 Home

Homepage contract (approved design, Dec 2026). Listing previews never exceed 6; only open, published, organic rows are used (`homeSelection` in `packages/catalogue/src/display.ts`); fewer rows → fewer cards, never filler.

```
┌──────────────────────────────┐
│ [logo]            [Menu]     │  header: Discover · How we check listings · Saved · Sign in/Account · [Explore opportunities]
├──────────────────────────────┤
│ ┌ hero (ivory panel) ──────┐ │
│ │ · Free for students, always · │
│ │ Find the next opportunity│ │  H1
│ │ that moves your future   │ │
│ │ forward.                 │ │
│ │ Scholarships, internships│ │  subtitle (highlighted words)
│ │ and grants across every  │ │
│ │ discipline. …            │ │
│ │ [Explore opportunities ↗]│ │  → /discover
│ │ [How it works]           │ │  → /about/verification
│ └──────────────────────────┘ │
│ ┌ What are you looking for? ┐ │  category browser 2×2 → /discover?type=scholarship|grant|internship|fellowship
│ │ [Browse all opportunities]│ │
│ └──────────────────────────┘ │
│ ┌ Opportunity spotlight ───┐ │  forest panel: the open listing closing soonest
│ └──────────────────────────┘ │
│ Search opportunities         │  visible label
│ [ e.g. law scholarship ][Search] │  GET /discover?q=
│ [Sponsored] card             │  only when a home_featured placement is active; labelled, never in organic order
│ Featured opportunities       │  H2, up to 3 cards (mix of types), spotlight not repeated
│ [View all opportunities ↗]   │  → /discover
│ Browse by discipline         │  /discover?discipline=… for fields in the open catalogue
│ Get the weekly digest [Sub]  │  card → /subscribe (link, not a form)
└──────────────────────────────┘
```

| State | Copy / behaviour |
|---|---|
| Normal | As above. |
| No open listings | Spotlight H2 "Nothing to spotlight yet" + "New opportunities appear here once an editor has checked them against the organiser's official page. [Get the weekly digest] to hear when they do."; Featured: "There are no open listings right now. We only show opportunities an editor has checked; new ones are added every week." |
| Only the spotlight is open | Featured: "The spotlight above is the only open listing right now. …" |
| Empty catalogue (pre-launch only) | Build fails (`checkCatalogue` refuses a collapse); the old site stays. |
| After account deletion (`?deleted=1`) | Status line at top: "Your account has been deleted." |

Search placeholder: "e.g. law scholarship".

### Card (shared component)

```
┌──────────────────────────────┐
│ SPONSORED                    │  only for paid placements
│ [Scholarship] [Fee] [Fully funded] │ type pill, fee badge, funding (hidden when unknown)
│ Example Undergraduate        │  title → /p/{slug} (the whole card is the click target)
│ Scholarship                  │
│ Example Foundation           │  organisation (muted)
│ Third-year students from Imo │  brief in whole sentences, wrapping at any width
│ can apply for annual funding.│
│ 300 level · State of origin: Imo │ only recorded restrictions
│ Benefit  Annual tuition award │  complete benefit if recorded
│ Cost  ₦2,000 entry fee       │  complete cost note if recorded
│ Deadline Fri 12 Feb 2027, 23:59 WAT [Closes in 5 days] │
│ Checked 3 Jan 2027 against the official page │ or "Not yet re-checked since publishing"
│                [View details →] │  same link as the title
└──────────────────────────────┘
```
Countdown badge uses the urgent token (clay) when ≤ 7 days. "Application fee" badge uses the danger token. Long unbroken words wrap inside the card at 320 px.

## S2 Discover

Route `/discover` (ADR-40). The page heading is "Discover opportunities". Search: visible label "Search opportunities, topics or organisations", input `q`, [Search]. Type chips (radio group): "All opportunities" + the four home categories + any other live type. Sidebar "Refine results" (desktop) / "Filters ({n} applied)" button opening a modal dialog (mobile; focus kept inside, Esc closes, focus returns to the button): Field of study · Level · Closing (Any time / This week / This month) · Application fee (Any fee status / No application fee / Fee required) · Recipient benefits · Advertising · [Clear all] · [Show results] (mobile). Options list only values that exist in live listings (levels and fields in taxonomy order). Results header "Explore opportunities", count, Sort (Best match during search / Soonest deadline / Recently added). The fee selector maps to `nofee=1` or `fee=1`, with both omitted for any fee status. Everything is mirrored in the URL (`?q=&type=&discipline=&level=&closing=&nofee=1&sort=recent`) so filtered and searched views can be shared on WhatsApp, and restored on back navigation.

Discover searches public catalogue fields on the device. All meaningful terms must match, allowing for common variations in spelling, Nigerian level names and degree abbreviations. “Best match” prioritises titles, organisers and category labels, with earlier deadlines first on ties. The user can still choose deadline or recent order. Pagefind can add exact phrases from the full listing. It cannot override a request for confirmed application costs, funding or pay. Search results always respect the selected filters and do not establish eligibility.

| State | Copy |
|---|---|
| Count | "{n} open" (live region) |
| No results (filters) | "No open opportunities match these filters." "[Clear filters] or [get the weekly digest] so you hear about new ones." (live region) |
| No results (search only) | "No matches for “{q}”." "[Clear the search] or [get the weekly digest] …" |
| No open listings at all | "There are no open listings right now. We only list opportunities an editor has checked against the organiser's official page. [Get the weekly digest] to hear about new ones." |
| Sponsored | One active `browse_inline` placement above the results, labelled "Sponsored", separated by a rule; never inside the organic list. |
| Past deadline since the build | Hidden by the page script. |
| JS disabled | All cards shown; filters inert; the Filters button is not shown. |

## S3 Listing detail

```
Discover › Scholarship
[Closed banner — only when closed]
H1 Programme name
2027 intake · Example Foundation
┌ facts ─────────────────┐ ┌ action card ─────────────────┐
│ summary                │ │ [Apply on the official site] │ → /go/{id}?s=web (primary)
│ Deadline   Fri 12 Feb… │ │ You will leave Grantbase for │
│            [5 days]    │ │ apply.example.org. Grantbase │
│ What you get …         │ │ never charges you.           │
│ Who can apply …        │ │ [Save and remind me]         │
│ Cost to apply Free     │ │ ▸ Check my fit               │
│ Last checked 3 Jan 2027│ └──────────────────────────────┘
└────────────────────────┘
Where this information comes from
  “quote …” — example.org, checked 2027-01-03
Report a problem (radio list + details + Turnstile + Send)
```

Head carries `<meta name="gb-version">` and `<meta name="gb-hash">` (deploy verification) and Event JSON-LD.

| Element | States and copy |
|---|---|
| Layout (approved design) | Header card: type pill · "Open"/"Closed" · countdown · fee badge, H1, "{label} · {organisation}", summary, [Apply on the official site ↗] [Save and remind me], "You will leave Grantbase for {host}. Grantbase never charges you." Then two cards: "About this opportunity" (facts) and "Is this a fit for you?" (Check my fit). Then evidence quotes and Report a problem. |
| Closed banner | "**Applications have closed.** This page shows a past cycle ({label}). Its deadline was {d Mon yyyy}.[ {Programme} usually runs every year — only when `recurring = annual`] [Get the weekly digest] to hear about new opportunities like this one." Apply and Save hidden. The page stays up for as long as the catalogue carries a closed or archived cycle (LOG-25; the catalogue still drops archived cycles — owner R1/R4). |
| Who can apply | "Level: {labels}" or "Level: Not specified by the organiser"; "State of origin: {state names}" only when recorded (never "residents of", never "Any level" for an empty list). |
| Uncertainty label | A fact shown without a matching evidence quote carries the badge "No source quote". |
| Last checked | "3 Jan 2027 against the official page" or "Not yet re-checked since publishing". |
| Save (no JavaScript) | Save is a link to `/account?next=/p/{slug}&save={id}`. |
| Report | Turnstile (`data-action="report"`) loads when the form scrolls near or is focused. "Sending…" while posting; offline: shared offline copy; 403: "Please complete the verification check." |
| Deadline | dated · "Rolling: applications reviewed as they arrive" · "Not announced" |
| Cost to apply | "Free to apply" or danger badge "Fee: {fee_note}" |
| Save (signed out) | Goes to `/account?next=/p/{slug}&save={id}` (supabase-js loads only when Save is tapped) |
| Save (success) | "Saved. We will remind you 7 days and 2 days before the deadline." |
| Save (error) | "Could not save. Please try again." |
| Report options | "The deadline is wrong" · "The link is broken or goes somewhere else" · "Who can apply is wrong" · "This looks like a scam or asks for money" · "Something else" |
| Report success | "Thank you. An editor will check this within 2 working days." |
| Report 429 | "Too many reports from your connection. Try again in a minute." |
| Report other error | "We could not send that. Please try again." |

### Check my fit (panel)

Runs `packages/eligibility` in the browser against the profile stored on the device, with today's date in WAT (`todayWAT`) and the cycle deadline as the "as of" date. Preferred criteria the user meets are listed separately as "Preferred by the organiser (an advantage, not a requirement)". Without JavaScript the panel says: "Check my fit needs JavaScript in your browser. Until then, read the requirements on the official page before you apply." Copy is owned by `packages/eligibility/src/ui.ts` (`VERDICT_COPY`) and tested so no verdict promises eligibility (U-02).

| Verdict | Badge | Line |
|---|---|---|
| meets_listed_criteria | "You meet the listed criteria" (ok) | "Based on what you told us, you meet every requirement the organiser lists. They may still check things we can't, so read the official page before you apply." |
| no_blockers_found | "Nothing rules you out" (neutral) | "We found nothing in the listed requirements that rules you out, but the organiser's list may not be complete. Read the official page before you apply." |
| check_official_page | "Check the official page" (urgent) | "We can't tell from the information we have. Read the requirements on the official page." |
| not_eligible | "Doesn't match your profile" (danger) | "Based on what you told us, one or more listed requirements don't match. If your profile is out of date, update it and check again." + "Doesn't match: {labels}" |
| No profile yet | – | "Add your level, course and state on your [profile] to check your fit. It stays on this device." |

## S4 Interstitial (Worker)

H1 "Check before you continue". Body: "We couldn't confirm this opportunity's status right now ({reason})." then the official URL in a monospace box, button "Continue to the official site" (`rel=noopener noreferrer nofollow`), link "Back to the listing". Shown when the database is unreachable or a risky listing is under 72 hours old.

## S5 Blocked / closed (Worker)

- Blocked (410): H1 "This link is no longer available". "We stopped sending people to this opportunity ({reason}). If you have already applied or paid anyone, check the organiser's official channels." Link "How we check listings".
- Closed (410): H1 "Applications have closed". "The deadline for this opportunity has passed." Link "See the listing and past dates".
- Not found (404): H1 "Not found". "We couldn't find that page." Link "Browse opportunities".

## S6 Saved

| State | Copy |
|---|---|
| Static default (no JavaScript) | The signed-out state below. |
| Loading | "Loading your saved opportunities…" |
| Signed out | "Sign in to see what you saved and get deadline reminders." [Sign in] |
| Empty | "You haven't saved anything yet. Tap **Save and remind me** on any listing." [Browse opportunities] |
| Error | "We could not load your saved list. Check your connection and refresh." |
| Item removed by editors | "{n} saved item(s) were removed from Grantbase. We emailed you about each one." |
| List item | Title (label) → listing · "Deadline 12 Feb 2027, 23:59 WAT" / "Rolling" / "Closed" · [Remove] |
| Calendar card | H2 "Add deadlines to your calendar". "Get a private calendar link that updates when deadlines change. Anyone with the link can see your saved deadlines, so don't share it." [Create calendar link] → "Your calendar link (any older link stops working): {url}" |

## S7 Account

No JavaScript — H1 "Sign in or create an account". "Signing in needs JavaScript turned on in your browser. You can still [browse opportunities] and [get the weekly digest] without an account."

Signed out — H1 "Sign in or create an account". The form asks for the 18+ confirmation and optional deadline reminders. It shows [Continue with Google] when the provider is enabled, and an email address field with [Email me a code]. After sending, [Verify code] checks the six- or eight-digit code on the same page. A first-time Google user sees "Finish creating your account" before accessing member features.

Signed in — "Signed in as {email}". Cards:
1. **Deadline reminders** toggle: "Email me 7 days and 2 days before a saved opportunity closes" → "Reminders on." / "Reminders off. We will not email you about deadlines."
2. **Your profile (for "Check my fit")**: "Saved on this device only. We use it to tell you which listed requirements you match. It is never shared with organisers." Level · Enrolment status (optional) · State of origin · Citizenship · [Save profile on this device] → "Saved on this device."
3. **Sign out or delete**: [Sign out] · ▸ Delete my account: "This deletes your account, saved list and calendar link straight away. We keep a record that you agreed to and withdrew consent, as the law requires. It cannot be undone." [Delete my account permanently] → confirm dialog "Delete your Grantbase account permanently?" → home with "Your account has been deleted."

## S8 Finish signing in

H1 "Finish signing in". "Tap the button to sign in to Grantbase." [Sign me in] → "Signing you in…" → "You are signed in as {email}." [Continue] (→ `next`, which must be a same-origin path: `safeNextPath`, SEC-05) and [This isn't me – sign out] → "Signed out. Nothing was saved to that account." (login-CSRF mitigation: a planted link cannot silently sign someone into another account). Errors: "That link has expired or was already used. [Get a new sign-in link]." / "This sign-in link is incomplete. [Get a new link]."

## S9 Weekly digest

H1 "Get the weekly digest". "Every Thursday morning: new scholarships, internships, fellowships and competitions, and everything closing in the next 7 days. One email a week, no account needed." Email · ☐ "I am 18 or older. Send me the Grantbase weekly digest. I can unsubscribe at any time." (required; age wording pending counsel, docs/legal/README.md) · "We use your email only to send the digest. We never sell or share it." [Subscribe] → "Check your email and tap the link to confirm. If it isn't there in 5 minutes, check Spam or Promotions."

## S10 Submit

Intro: "Know a scholarship, internship or competition Nigerian students should see? Send us the official link. An editor checks every submission against the organiser's own page before it appears. Listing is free and always will be." Fields: I am (student/public · from the organisation · campus ambassador) · Opportunity name · Organisation · Official link (https) · Deadline, if you know it · Your email · Anything else. Note: "We only publish opportunities that are free to apply for, or that state any fee clearly. We will not publish anything we can't confirm on the organiser's own website." Success: "Thank you. Your reference is S-{n}. We review submissions within 5 working days and will email you if we publish it."

## S11 Partner with us

H1 "Reach students who are actively looking". Sections: What you can buy (Featured event, Sponsored listing, Digest slot) · What you can't buy (organic ranking, unverified listings, student contact details) · measurement statement · enquiry form. Success: "Thanks. Your reference is E-{n}. We reply within 2 working days."

## Shared form states (S3 report, S9, S10, S11)

| State | Copy |
|---|---|
| Sending | Button disabled, "Sending…" |
| Validation (browser) | Native messages on the first invalid field |
| 403 Turnstile | "Please complete the verification check." (each widget sets `data-action`: subscribe · submit · enquiry · report, GB-F-038) |
| 422 | Server message, e.g. "A valid email and ticked consent are required." |
| 429 | "Too many requests. Try again in a minute." |
| 503 | "We could not save that right now. Please try again shortly." |
| Other errors | "Something went wrong. Please try again." (report form: "We could not send that. Please try again.") |
| Offline | "You seem to be offline. Your answers are still here; try again when you are connected." |

---

## A1 Editor console — queues

Layout: forest sidebar ("Staff workspace") holding the queue buttons; content on the right (stacked on phones). Tabs: Drafts · In review · Needs re-check (30+ days) · Open reports · Submissions · **+ New listing**. Each row: "{Programme} ({label})" → opens editor · "{status} · deadline {date|rolling}" · risk badge "admin" (≥ 40) or "2nd review" (20–39). Gate when not staff: "This page is for Grantbase editors. [Sign in] with your staff email."

## A2 Listing editor

Sections in this order (each a fieldset):
1. **Programme (stays the same every year)** — Name · URL slug (auto from name, preview "grantbase.ng/p/{slug}") · Type · Fields (1–5) · Organisation · Summary ("40–600 characters, in your own words; never copied") · Official programme page.
2. **This cycle** — Label ("2027 intake") · Deadline (Lagos time) · ☐ Rolling · What you get · Funding · ☐ Charges an application fee · Fee note · Levels · States (blank = all) · Official page for this cycle · Apply link (if different).
3. **Evidence (required to publish)** — "Paste the exact sentence from the official page for each fact. Max 400 characters each." Rows: field · URL · quote. [+ Add evidence].
4. **Risk check** — paste source text (not stored) · contact email on the source · live line "Risk {n}: normal | needs a second editor | admin must publish ({signals})".
5. Actions — [Save draft] [Publish] [Withdraw…]. Publish first runs `validateRule` (packages/eligibility) on the cycle's eligibility rule and refuses while any `error` exists, listing "Error|Warning at {path}: {message}" in an alert region (GB-F-041); copy "Not published: fix the eligibility rule errors listed below first."

| Outcome | Copy |
|---|---|
| Saved | "Saved as draft. Not public until you publish." |
| Published | "Published (version {n}). The site rebuilds within about 5 minutes; {k} saver(s) will be emailed about the change." |
| Withdrawn | prompt "Why are you withdrawing this? (recorded in the audit log; savers are told it was removed)" → "Withdrawn. /go links are blocked now; {k} saver(s) will be emailed." |
| Any GB error | Copy from `packages/platform/src/errors.ts` (e.g. GB023 "Add at least one evidence quote from the official page before publishing.") |
| Slug clash | "That URL slug is taken or invalid." |

## A3 Reports queue

Card per open report: "{field} on {cycle} · {time}" + the reporter's note (rendered as text) + [Confirmed (I fixed or withdrew it)] [Dismissed (listing is correct)]. Empty: "No open reports." SLA: 2 working days; scam reports same day.

## A4 Submissions queue

One line per new submission: "S-{id} · {title} · {organisation} · {host} · {deadline text}". Empty: "No new submissions." Converting a submission = create a listing in A2 (manual in v1).
