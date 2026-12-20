import { indexSearch } from '../../../../packages/catalogue/src/discover-search.ts';
import { freeToApply, listingBoundary, reviewExpiry, type PublicDoc } from '../../../../packages/catalogue/src/index.ts';

import { offersRecipientPayment } from '../../../../packages/catalogue/src/recipient-payments.ts';

export const PAGE_SIZE = 24;

// Only the fields shown or filtered on Discover. No evidence, organiser URLs or eligibility rules.
export function directoryRow(d: PublicDoc & { participation_location?: string | null }) {
  return {
    cycle_id: d.cycle_id, programme_slug: d.programme_slug, programme_name: d.programme_name,
    org_name: d.org_name, type: d.type, label: d.label, version_id: Number(d.version_id),
    disciplines: d.disciplines, levels: d.levels, eligible_states: d.eligible_states,
    eligible_nationalities: d.eligible_nationalities ?? [],
    participation_mode: d.participation_mode, participation_location: d.participation_location,
    fee_note: d.fee_note,
    deadline_at: d.deadline_at, deadline_on: d.deadline_on, rolling: d.rolling,
    open_when_checked: d.open_when_checked, last_checked_at: d.last_checked_at,
    benefit: d.benefit, summary: d.summary, funding_level: d.funding_level, free: freeToApply(d), recipientPayment: offersRecipientPayment(d.evidence),
  };
}
export type DirectoryRow = ReturnType<typeof directoryRow>;

// Precompute once per visit, rather than inspecting or sorting every DOM node on each keystroke.
export function indexRows(rows: DirectoryRow[]) {
  return rows.map(doc => {
    const deadline = listingBoundary(doc);
    const end = deadline ?? reviewExpiry(doc);
    return {
      doc, deadline, version: doc.version_id, name: doc.programme_name,
      expires: end ? Date.parse(end) : Infinity, search: indexSearch(doc),
      type: doc.type, disciplines: doc.disciplines, levels: doc.levels,
      states: doc.eligible_states, funding: doc.funding_level, free: doc.free, recipientPayment: doc.recipientPayment,
    };
  });
}
