import { freeToApply, listingBoundary, reviewExpiry, TYPE_LABEL, type PublicDoc } from '../../../../packages/catalogue/src/index.ts';
import { disciplineLabel, fundingText, levelLabel, normaliseText, stateLabel } from '../../../../packages/catalogue/src/display.ts';

import { offersRecipientPayment } from '../../../../packages/catalogue/src/recipient-payments.ts';

export const PAGE_SIZE = 24;

// Only the fields shown or filtered on Discover. No evidence, organiser URLs or eligibility rules.
export function directoryRow(d: PublicDoc) {
  return {
    cycle_id: d.cycle_id, programme_slug: d.programme_slug, programme_name: d.programme_name,
    org_name: d.org_name, type: d.type, label: d.label, version_id: Number(d.version_id),
    disciplines: d.disciplines, levels: d.levels, eligible_states: d.eligible_states,
    eligible_nationalities: d.eligible_nationalities ?? [],
    deadline_at: d.deadline_at, deadline_on: d.deadline_on, rolling: d.rolling,
    open_when_checked: d.open_when_checked, last_checked_at: d.last_checked_at,
    benefit: d.benefit, summary: d.summary, funding_level: d.funding_level, free: freeToApply(d), recipientPayment: offersRecipientPayment(d.evidence),
  };
}
export type DirectoryRow = ReturnType<typeof directoryRow>;

export function searchable(d: DirectoryRow) {
  return normaliseText([d.programme_name, d.org_name, d.summary, d.label, d.benefit, fundingText(d.funding_level),
    TYPE_LABEL[d.type], d.type, ...d.disciplines.map(disciplineLabel), ...d.levels.map(levelLabel),
    ...d.eligible_states.map(stateLabel)].filter(Boolean).join(' '));
}

// Precompute once per visit, rather than inspecting or sorting every DOM node on each keystroke.
export function indexRows(rows: DirectoryRow[]) {
  return rows.map(doc => {
    const deadline = listingBoundary(doc);
    const end = deadline ?? reviewExpiry(doc);
    return {
      doc, deadline, version: doc.version_id, name: doc.programme_name,
      expires: end ? Date.parse(end) : Infinity, search: searchable(doc),
      type: doc.type, disciplines: doc.disciplines, levels: doc.levels,
      states: doc.eligible_states, funding: doc.funding_level, free: doc.free, recipientPayment: doc.recipientPayment,
    };
  });
}
