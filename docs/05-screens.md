# 05 · Screen specifications

Structural specs: layout, content order, every state and the exact copy. Visual styling (colour, type, spacing, imagery) is deliberately left as **slots** until the visual references arrive; see [11-visual-handoff.md](11-visual-handoff.md). The Astro pages in `apps/site/src/pages` implement these specs with placeholder styling, so the copy and states below are already wired.

## Global rules

| Rule | Detail |
|---|---|
| Design width | Mobile first at **360 × 640** (most common Android viewport for the audience). Must also work at 320 wide. Desktop is a wider layout of the same content, never extra content. |
| Weight budget | Listing and browse pages ≤ 150 KB transferred on first load, excluding the Pagefind index chunk. No web fonts until the visual design asks for one, and then one family, subset, `font-display: swap`. |
| Touch targets | ≥ 44 × 44 px (`--tap-min`). |
| Dates | Always WAT and explicit: "Fri 12 Feb 2027, 23:59 WAT". Countdown badge beside it: "Closes in 5 days", "Closes today", "Closes tomorrow", "Rolling", "Closed". |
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
| S2 | Browse + search | `/browse` | static + filter script + Pagefind | – |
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

```
┌──────────────────────────────┐
│ [logo]      Browse Saved …   │  header (logo SLOT)
├──────────────────────────────┤
│ Find opportunities you can   │  H1
│ actually apply for.          │
│ 214 open opportunities, each │  live count from build
│ checked against the          │
│ organiser's official page.   │
│ Free, always.                │
│ [ search…            ][Go]   │  submits to /browse?q=
│ (hero illustration SLOT)     │  optional, below search
├──────────────────────────────┤
│ Closing this week            │  H2, ≤ 6 cards, deadline order
│ ┌ card ┐ ┌ card ┐ …          │
├──────────────────────────────┤
│ Recently added               │  H2, ≤ 6 cards, newest version
├──────────────────────────────┤
│ Get the weekly digest  [Sub] │  card
└──────────────────────────────┘
```

| State | Copy / behaviour |
|---|---|
| Normal | As above. |
| Nothing closing this week | "Nothing closes in the next 7 days. [Browse everything open]" |
| Empty catalogue (pre-launch only) | Build fails (`checkCatalogue` refuses a collapse); the old site stays. |
| After account deletion (`?deleted=1`) | Status line at top: "Your account has been deleted." |

Search placeholder: "Try “engineering scholarship” or “SIWES Lagos”".

### Card (shared component)

```
┌──────────────────────────────┐
│ SPONSORED                    │  only for paid placements
│ Scholarship · Example Fdn    │  type label · organisation (muted)
│ Example Undergraduate        │  title → /p/{slug}
│ Scholarship                  │
│ Annual tuition award for …   │  summary (≤ 2 lines, clamp)
│ [Closes in 5 days] [Fee] Fully funded │ badges
└──────────────────────────────┘
```
Countdown badge uses the urgent token when ≤ 7 days. "Application fee" badge uses the danger token. Funding shows "Fully funded" / "Partly funded" / "No funding", hidden when unknown.

## S2 Browse

Filters (one row, wraps on mobile): Type · Field · Level · Closing (Any time / This week / This month) · "No application fee". Options list only values that exist in live listings. Filters update instantly and are mirrored in the URL (`?type=scholarship&closing=week`) so filtered views can be shared on WhatsApp.

| State | Copy |
|---|---|
| Count | "{n} open" (live region) |
| No results | "No open opportunities match these filters. [Clear filters] or [get the weekly digest] so you hear about new ones." |
| Search (Pagefind) no results | "No matches for “{q}”. Check the spelling, or try a broader word like “scholarship”." |
| JS disabled | All cards shown; filters inert. |

Sort: deadline soonest first, rolling last. "Recently added" sort is available via `?sort=recent`.

## S3 Listing detail

```
Browse › Scholarship
[Closed banner — only when closed]
H1 Programme name
2027 intake · Example Foundation
┌ facts ─────────────────┐ ┌ action card ─────────────────┐
│ summary                │ │ [Apply on the official site] │ → /go/{id}?s=web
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
| Closed banner | "**Applications have closed.** {Programme} usually runs every year. [Get the weekly digest] to hear when it reopens." Apply and Save buttons hidden. |
| Deadline | dated · "Rolling: applications reviewed as they arrive" · "Not announced" |
| Cost to apply | "Free to apply" or danger badge "Fee: {fee_note}" |
| Save (signed out) | Goes to `/account?next=/p/{slug}&save={id}` |
| Save (success) | "Saved. We will remind you 7 days and 2 days before the deadline." |
| Save (error) | "Could not save. Please try again." |
| Report options | "The deadline is wrong" · "The link is broken or goes somewhere else" · "Who can apply is wrong" · "This looks like a scam or asks for money" · "Something else" |
| Report success | "Thank you. An editor will check this within 2 working days." |
| Report 429 | "Too many reports from your connection. Try again in a minute." |
| Report other error | "We could not send that. Please try again." |

### Check my fit (panel)

Runs `packages/eligibility` in the browser against the profile stored on the device. Copy is owned by `packages/eligibility/src/ui.ts` (`VERDICT_COPY`) and tested so no verdict promises eligibility (U-02).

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
| Loading | "Loading your saved opportunities…" |
| Signed out | "Sign in to see what you saved and get deadline reminders." [Sign in with email] |
| Empty | "You haven't saved anything yet. Tap **Save and remind me** on any listing." [Browse opportunities] |
| Error | "We could not load your saved list. Check your connection and refresh." |
| Item removed by editors | "{n} saved item(s) were removed from Grantbase. We emailed you about each one." |
| List item | Title (label) → listing · "Deadline 12 Feb 2027, 23:59 WAT" / "Rolling" / "Closed" · [Remove] |
| Calendar card | H2 "Add deadlines to your calendar". "Get a private calendar link that updates when deadlines change. Anyone with the link can see your saved deadlines, so don't share it." [Create calendar link] → "Your calendar link (any older link stops working): {url}" |

## S7 Account

Signed out — H1 "Sign in or create an account". "We'll email you a sign-in link. No password needed." Fields: Email address · ☐ "I am 18 or older" (required) · helper "Accounts are for people aged 18 and over. You can still browse and get the weekly digest without one." · ☑ "Email me deadline reminders for opportunities I save (7 and 2 days before)" · "By continuing you agree to the terms and confirm you have read the privacy notice." · [Email me a sign-in link].
Success: "Check your email for a sign-in link. It works once and expires in 1 hour." Error: "We could not send the link. Check the address and try again in a minute."

Signed in — "Signed in as {email}". Cards:
1. **Deadline reminders** toggle: "Email me 7 days and 2 days before a saved opportunity closes" → "Reminders on." / "Reminders off. We will not email you about deadlines."
2. **Your profile (for "Check my fit")**: "Saved on this device only. We use it to tell you which listed requirements you match. It is never shared with organisers." Level · State of origin · Citizenship · [Save profile on this device] → "Saved on this device."
3. **Sign out or delete**: [Sign out] · ▸ Delete my account: "This deletes your account, saved list and calendar link straight away. We keep a record that you agreed to and withdrew consent, as the law requires. It cannot be undone." [Delete my account permanently] → confirm dialog "Delete your Grantbase account permanently?" → home with "Your account has been deleted."

## S8 Finish signing in

H1 "Finish signing in". "Tap the button to sign in to Grantbase." [Sign me in] → "Signing you in…" → redirect. Errors: "That link has expired or was already used. [Get a new sign-in link]." / "This sign-in link is incomplete. [Get a new link]."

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
| 403 Turnstile | "Please complete the verification check." |
| 422 | Server message, e.g. "A valid email and ticked consent are required." |
| 429 | "Too many requests. Try again in a minute." |
| 503 | "We could not save that right now. Please try again shortly." |
| Offline | "You seem to be offline. Your answers are still here; try again when you are connected." |

---

## A1 Editor console — queues

Tabs: Drafts · In review · Needs re-check (30+ days) · Open reports · Submissions · **+ New listing**. Each row: "{Programme} ({label})" → opens editor · "{status} · deadline {date|rolling}" · risk badge "admin" (≥ 40) or "2nd review" (20–39). Gate when not staff: "This page is for Grantbase editors. [Sign in] with your staff email."

## A2 Listing editor

Sections in this order (each a fieldset):
1. **Programme (stays the same every year)** — Name · URL slug (auto from name, preview "grantbase.ng/p/{slug}") · Type · Fields (1–5) · Organisation · Summary ("40–600 characters, in your own words; never copied") · Official programme page.
2. **This cycle** — Label ("2027 intake") · Deadline (Lagos time) · ☐ Rolling · What you get · Funding · ☐ Charges an application fee · Fee note · Levels · States (blank = all) · Official page for this cycle · Apply link (if different).
3. **Evidence (required to publish)** — "Paste the exact sentence from the official page for each fact. Max 400 characters each." Rows: field · URL · quote. [+ Add evidence].
4. **Risk check** — paste source text (not stored) · contact email on the source · live line "Risk {n}: normal | needs a second editor | admin must publish ({signals})".
5. Actions — [Save draft] [Publish] [Withdraw…].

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
