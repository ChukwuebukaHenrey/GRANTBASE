# 11 · Visual design handoff

The structure, states and copy are fixed (docs/05-screens.md). Everything visual is a **slot**: a named token in `apps/site/src/styles/tokens.css`. The founder-approved design (Framer project `PoIh9qwfE4lTIa3Wtzbq`, design package of 1 Dec 2026, `tokens.json`) was mapped to these slots in task C2; the "Final" column records the shipped values. What was implemented, deferred and still differs from Framer is in [design/IMPLEMENTED.md](design/IMPLEMENTED.md). Email tokens (`packages/distribution/src/templates.ts` `EMAIL_TOKENS`) are owned by the distribution package and were **not** changed in C2.

## Palette (tokens.json)

| Name | Value | Use |
|---|---|---|
| Citron | #C9F36B | accent CTA on dark, active chip, "meets listed criteria" badge, eyebrow pills |
| Forest | #142C25 | footer panel, spotlight, admin sidebar, links, focus ring |
| Ivory | #F5F3E9 | hero and panel surfaces, neutral badges, filter sidebar |
| Clay | #E9B6A2 | "closes within 7 days" badge, closed banner, sponsored label (always with text) |
| Ink | #171B18 | text, primary pill button |
| Muted | #53635A | secondary text on white/ivory only |
| Forest secondary | #253C33 | hover on forest |
| Charcoal | #202820 | reserved |
| White | #FFFFFF | page canvas, cards |

Contrast rules (DESIGN_QA.md, checked): never muted on forest (2.33:1), never white on citron (1.27:1). Shipped pairs: ink/white 17.4, ink/ivory 15.7, muted/white 6.4, muted/ivory 5.7, ink/citron 13.7, ink/clay 9.7, white/forest 14.8, citron/forest 11.7, danger #8E1F0B on #FBE4DE ≥ 7:1, input border #7D8A82 on white ≥ 3:1.

## Token slots

| Slot | Where used | Placeholder | Final | Constraint |
|---|---|---|---|---|
| `color.brand.primary` | links, focus ring | #1F4E79 | forest #142C25 (`--color-brand`); primary button is ink (`--color-action`) | ≥ 4.5:1 against surface and against `on-primary` |
| `color.brand.on-primary` | text on buttons | #FFFFFF | white | – |
| `color.text.primary` / `secondary` | body / muted text | #1A1A1A / #5C5C5C | ink #171B18 / muted #53635A | secondary ≥ 4.5:1 on surface |
| `color.surface.default` / `canvas` | cards / page background | #FFFFFF / #F4F5F7 | white / white; panels ivory (`--color-panel`) | – |
| `color.border.default` | card and input borders | #E2E4E8 | cards #DCD8C8 (decorative); inputs #7D8A82 | ≥ 3:1 for input borders (WCAG 1.4.11) |
| `color.status.warning.text/bg` | "Closes in ≤ 7 days", check-official-page verdict | #8A4B00 / #FFF4E5 | ink / clay | text ≥ 4.5:1 on its bg |
| `color.status.critical.text/bg` | fee badge, blocked pages, not-eligible verdict, delete button | #A1260D / #FDECEA | #8E1F0B / #FBE4DE | same |
| `color.status.good.text/bg` | meets-listed-criteria verdict | #1E6B3A / #E8F5EC | ink / citron | same |
| `color.sponsored.bg` | sponsored cards and digest block | #F6F1FF | #FCF1EC + dashed clay border + "Sponsored" label | must be distinguishable without relying on colour alone (the "Sponsored" word stays) |
| `font.family.body` / `heading` | all text | system UI stack | body: Stack Sans Headline 400/600, self-hosted Latin WOFF2 (SIL OFL 1.1), `font-display: swap`, metric-adjusted fallback; headings: neo-grotesk system stack (Switzer not self-hosted, licence unverified) | one web font family at most; subset Latin; ≤ 40 KB total (shipped: 18.5 + 18.6 KB) |
| type scale (`--text-sm/base/lg/xl`) | – | 0.875 / 1 / 1.25 / 1.75 rem | same, plus `--text-display` 40→82 px and `--text-h2` 28→52 px (fluid) | body ≥ 16 px on mobile |
| spacing scale (`--space-*`) | – | 4/8/12/16/24/32 px | 4/8/12/16/20/24/32/48/64 px; gutter 16 px phone, 30 px ≥ 810 px | keep a 4 px base |
| `radius.card` | cards, buttons | 8 px | cards 18 px, panels 24 px, footer 30 px, buttons/chips pill | – |
| `elevation.card` | cards | none | none; CTA buttons carry a soft two-layer shadow | avoid heavy shadows (low-end GPUs, data saver) |
| `asset.logo.header` | header | text "Grantbase" | `public/brand/grantbase-wordmark-light.svg` (334 B); footer uses `-dark` | SVG, ≤ 4 KB, works at 24 px tall |
| `asset.logo.email` | emails | PNG URL | not changed in C2 (distribution package) | PNG at 2×, ≤ 20 KB, hosted on grantbase.ng |
| `hero.illustration` | home, below search | none | none (approved revision drops the illustration-led hero) | optional |
| favicon / app icons | all | none | `favicon.svg`, `favicon-48.png`, `apple-touch-icon.png` | 32 px PNG, 180 px Apple touch, SVG |
| OG image | link previews (WhatsApp, X) | none | `public/social-share.png` (1200 × 630, 42.8 KB) | 1200 × 630, ≤ 100 KB |

## Routes (ADR-40, orchestrator decision)

`/discover` is the canonical discovery route (design and handoff use it). `/browse` and `/browse.html` answer `301 → /discover` through `apps/site/public/_redirects`; Cloudflare Pages carries the request's query string to the destination (to be confirmed on staging). Category shortcuts link to `/discover?type=<code>`; filter state is mirrored in the URL with `history.replaceState` and restored from the URL on load, on `popstate` and on back-forward cache restore. Listing detail stays `/p/{slug}`. Canonical URLs are extensionless (`canonicalPath`, GB-F-004).

## Fixed regardless of the visual direction

- Minimum 44 px touch targets; visible focus ring; WCAG 2.2 AA contrast.
- "Sponsored" is a word, not just a colour.
- Danger styling is reserved for fees, blocked links, not-eligible and destructive actions; it is never decorative.
- No carousels or auto-playing motion; respect `prefers-reduced-motion` (all transitions are switched off under it).
- Page weight budget (docs/05-screens.md) applies after re-skin.

## Process for later visual changes

1. Map the change to a slot above and record the value in the "Final" column.
2. Contrast check every text/background pair listed in the constraints column.
3. Change `tokens.css` (and `EMAIL_TOKENS` for email); attach 360 px and 1280 px screenshots of S1–S3.
4. Anything that needs new structure (a new section, component or copy) is raised as a spec change to docs/05-screens.md first.
