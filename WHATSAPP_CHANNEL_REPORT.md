# GrantBase WhatsApp Channel

**28 December 2026 · Staging review only.** Four of 16 published scholarship records produced individual drafts. GEM and Perimeter also formed a two-item roundup. Twelve records were held. The one scholarship closing within 72 hours lacked clear fee evidence, so no reminder was prepared. No post was sent.

## Student experience

A forwarded image should still answer who can apply, what it covers, when it closes and where to check it. Stack Sans, GrantBase forest green and a lime deadline strip keep those details together. The plane marks new opportunities, the clock brings a near deadline to the top, and numbered sheets distinguish the roundup. The desk respects reduced motion. Every caption includes a cycle-specific link. Timed deadlines use WAT. Date-only listings say “time not stated”.

## Phone proofs

These six fictional examples use reserved domains and a permanent SAMPLE label. All are 1080 × 1350 PNGs.

| Test case | Render | Bytes |
| --- | --- | ---: |
| Long title over five lines | [Climate resilience](docs/whatsapp/long-title.png) | 202,733 |
| Short title | [Ink Award](docs/whatsapp/short-title.png) | 132,177 |
| Close deadline | [Final Year Research](docs/whatsapp/deadline.png) | 150,481 |
| International and date only | [Global Water](docs/whatsapp/international.png) | 162,039 |
| Nigerian award with three eligibility bullets | [Owerri Science](docs/whatsapp/local.png) | 165,271 |
| Three-item weekly comparison | [Roundup](docs/whatsapp/roundup.png) | 227,244 |

[Avatar](docs/whatsapp/avatar.png) · [Banner](docs/whatsapp/banner.png) · [Transparent watermark for dark backgrounds](docs/whatsapp/watermark.png)

## Operating the desk

Use Node from `.nvmrc`, `npm ci` and `npx playwright install chromium`. Run `npm run channel -- demo` for an offline sample gallery. For real previews set the existing GrantBase staging `SUPABASE_URL`, public `SUPABASE_ANON_KEY` and `SITE_ORIGIN=https://grantbase-staging.pages.dev`. No service key, messaging token or paid API is needed.

1. Run `npm run channel -- preview drop`. Use `deadline` or `roundup` for the other formats. Append a future ISO timestamp with time zone to schedule a review. Each printed path opens a local preview. Check its source, eligibility, benefits and deadline against the organiser.
2. Run `npm run channel -- approve <review-id>` only after that review. Keep the ignored `.channel/` directory private on the same trusted machine. Local filesystem access controls who can approve.
3. At the scheduled time, run `npm run channel -- release <review-id>` manually or from a scheduler in the same directory. It rereads public records and checks the deployed page’s version, title, deadline, fee and official URL. A missing page, changed packet, stale record or absent approval stops release.
4. Open `ready/index.html`. Share from a supported device or save the PNG and copy the caption. The Channel owner selects the destination and posts manually. Controls expire at the earlier of the listing cutoff or one hour after the scheduled time. Downloaded files cannot be revoked. Recheck before forwarding.

UTMs identify WhatsApp, the Channel, format and a content code. [Analytics PR #16](https://github.com/ChukwuebukaHenrey/GRANTBASE/pull/16) counts tagged page views in aggregate once deployed. It cannot measure private forwards or completed applications.

## Verification

| Gate | Observed local result |
| --- | --- |
| TypeScript and repository units | `npm run typecheck` exited 0. `npm test` reported 344 passed, 0 failed, 0 skipped, including 12 editorial tests. |
| CLI and browser integration | `npm run test:channel` printed “Offline Channel CLI, review gates, PNG assets and 360 px gallery passed.” Real PNG decoding, synthetic records, simulated share sheet and no external messages. |
| Rejection tests | Missing fields, unsupported benefit amounts, conflicting dates, ineligible or expired records, early, late, altered, duplicate, unapproved and stale-page handoffs were blocked. |
| Mobile review | Inspected six samples and five staging drafts at 360 px with JPEG quality 60–65. No visible clipping. Largest PNG 272,220 bytes. Text palette contrast 6.85–13.33 to 1. Compression was simulated locally. |
| Real catalogue integration | Replayed 16 public Supabase snapshots. All 16 locally built cycle pages matched their approved facts. The workspace proxy refused direct public staging requests. Live delivery and device-specific WhatsApp compression remain unverified. |
| Channel lint | Oxlint 1.99.0 with warnings denied returned `diagnostics: []` for 11 files. |
| Channel dead code | Knip 5.83.1 exited 0 with no output for files, exports, types and duplicates. A temporary unused module triggered a failure and was removed. All nine checked-in PNGs are linked above. |
| Rights | [Licence inventory](LICENSES.md) covers the original artwork, GrantBase symbol, SIL OFL font and rendering tools. No provider marks or third-party textures. Organiser names identify sources only. |

Reproduce the scoped checks from the repository root with `npx --yes oxlint@1.99.0 --deny-warnings packages/channel scripts/whatsapp.ts scripts/test/channel-e2e.mjs tests/channel-fixture.mjs` and `npx --yes knip@5.83.1 --config knip.channel.json --workspace . --include files,exports,types,duplicates --no-progress`.

### Private evidence for staff previews

The 30 December public view carries source links and hashes. On a trusted staff workstation only, save the single JSON array from this staff-only query as `.channel/evidence.json` with access limited to the operator. Use the existing approved SQL console. Keep it out of version control, previews and public builds. Delete the file after the review. Refresh before release if the active set changes. The offline demo needs no export.

```sql
select coalesce(jsonb_agg(distinct e->>'quote'),'[]'::jsonb) as excerpts
from public.v_public_cycle c
join public.publication_version v on v.id=c.version_id and v.cycle_id=c.cycle_id and v.snapshot_hash=c.snapshot_hash
cross join lateral jsonb_array_elements(v.snapshot->'evidence') e
where c.doc->>'type'='scholarship' and length(trim(e->>'quote'))>0;
```

Each excerpt must match the current source digest before the existing factual checks can run. The file cannot supply a URL, claim or approval. Do not publish its contents.
