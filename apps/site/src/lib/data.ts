// Build-time access to the approved catalogue written by scripts/fetch-catalogue.ts.
import rows from '../data/catalogue.json';
import type { PublicDoc } from '../../../../packages/catalogue/src/index.ts';
import type { Placement } from '../../../../packages/catalogue/src/display.ts';
export type { PublicDoc };
export interface Row { doc: PublicDoc; snapshot_hash: string }
export const ROWS = rows as unknown as Row[];
export const DOCS: PublicDoc[] = ROWS.map((r) => r.doc);

// Active paid placements (v_active_placement). Optional file: until the catalogue step writes
// src/data/placements.json, there are no sponsored slots and nothing sponsored is rendered.
const placementFiles = import.meta.glob<{ default: Placement[] }>('../data/placements.json', { eager: true });
export const PLACEMENTS: Placement[] = Object.values(placementFiles)[0]?.default ?? [];

/**
 * One page per programme slug: the published cycle if there is one, otherwise the most recent closed or archived one,
 * so a programme page keeps working after its cycle closes (LOG-25) for as long as the catalogue carries that cycle.
 */
export function bySlug(): Map<string, Row> {
  const m = new Map<string, Row>();
  for (const r of ROWS) {
    const cur = m.get(r.doc.programme_slug);
    if (!cur || (cur.doc.status !== 'published' && (r.doc.status === 'published' || r.doc.version_id > cur.doc.version_id))) m.set(r.doc.programme_slug, r);
  }
  return m;
}
export { TYPE_LABEL } from '../../../../packages/catalogue/src/index.ts';
