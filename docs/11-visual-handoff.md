# 11 · Visual design handoff (waiting for references)

The structure, states and copy are fixed (docs/05-screens.md). Everything visual is a **slot**: a named token with a neutral placeholder value. When the visual references arrive, the designer fills this table; the developer changes `apps/site/src/styles/tokens.css` and `packages/distribution/src/templates.ts` (`EMAIL_TOKENS`) and nothing else.

## Token slots

| Slot | Where used | Placeholder | Constraint |
|---|---|---|---|
| `color.brand.primary` | buttons, links, focus ring, email button | #1F4E79 | ≥ 4.5:1 against surface and against `on-primary` |
| `color.brand.on-primary` | text on buttons | #FFFFFF | – |
| `color.text.primary` / `secondary` | body / muted text | #1A1A1A / #5C5C5C | secondary ≥ 4.5:1 on surface |
| `color.surface.default` / `canvas` | cards / page background | #FFFFFF / #F4F5F7 | – |
| `color.border.default` | card and input borders | #E2E4E8 | ≥ 3:1 for input borders (WCAG 1.4.11) |
| `color.status.warning.text/bg` | "Closes in ≤ 7 days", check-official-page verdict | #8A4B00 / #FFF4E5 | text ≥ 4.5:1 on its bg |
| `color.status.critical.text/bg` | fee badge, blocked pages, not-eligible verdict, delete button | #A1260D / #FDECEA | same |
| `color.status.good.text/bg` | meets-listed-criteria verdict | #1E6B3A / #E8F5EC | same |
| `color.sponsored.bg` | sponsored cards and digest block | #F6F1FF | must be distinguishable from organic cards without relying on colour alone (the "Sponsored" word stays) |
| `font.family.body` / `heading` | all text | system UI stack | one web font family at most; subset Latin; ≤ 40 KB total |
| type scale (`--text-sm/base/lg/xl`) | – | 0.875 / 1 / 1.25 / 1.75 rem | body ≥ 16 px on mobile |
| spacing scale (`--space-*`) | – | 4/8/12/16/24/32 px | keep a 4 px base |
| `radius.card` | cards, buttons | 8 px | – |
| `elevation.card` | cards | none | avoid heavy shadows (low-end GPUs, data saver) |
| `asset.logo.header` | header | text "Grantbase" | SVG, ≤ 4 KB, works at 24 px tall |
| `asset.logo.email` | emails | PNG URL | PNG at 2×, ≤ 20 KB, hosted on grantbase.ng |
| `hero.illustration` | home, below search | none | optional; must not push search below the fold at 360 × 640; ≤ 30 KB |
| favicon / app icons | all | none | 32 px PNG, 180 px Apple touch, SVG |
| OG image | link previews (WhatsApp, X) | none | 1200 × 630, ≤ 100 KB; per-listing OG images are a later phase |

## What the references should cover

1. Home, browse and a listing at 360 px wide, plus one desktop width.
2. The card in four states: normal, closing soon, has a fee, sponsored.
3. Badges and the four fit verdicts.
4. Buttons: primary, secondary, destructive, disabled.
5. One email (the digest) in a light inbox.
6. Logo files.

## Fixed regardless of the visual direction

- Minimum 44 px touch targets; visible focus ring; WCAG 2.2 AA contrast (checked in review with the validator in CI once added).
- "Sponsored" is a word, not just a colour.
- Danger styling is reserved for fees, blocked links, not-eligible and destructive actions; it is never decorative.
- No carousels or auto-playing motion; respect `prefers-reduced-motion`.
- Page weight budget (docs/05-screens.md) applies after re-skin.

## Process when references arrive

1. Designer maps each reference to the slot table and records values here (new column "Final").
2. Contrast check every text/background pair listed in the constraints column.
3. Developer updates the two token files in one PR; screenshot diff of S1–S3 and the digest email at 360 px and 1280 px is attached to the PR.
4. Anything in the references that needs new structure (a new section, component or copy) is raised as a spec change to docs/05-screens.md first.
