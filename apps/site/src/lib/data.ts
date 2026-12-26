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
export const PAID_PLACEMENTS_ENABLED = import.meta.env.PAID_PLACEMENTS_ENABLED === 'true';
export const PLACEMENTS: Placement[] = PAID_PLACEMENTS_ENABLED ? Object.values(placementFiles)[0]?.default ?? [] : [];

/**
 * Legacy programme links select the newest published intake, falling back to the last closed one.
 */
export function bySlug(): Map<string, Row> {
  const m = new Map<string, Row>();
  for (const r of ROWS) {
    const cur = m.get(r.doc.programme_slug);
    const active = r.doc.status === 'published';
    if (!cur || (active !== (cur.doc.status === 'published') ? active : Number(r.doc.version_id) > Number(cur.doc.version_id))) {
      m.set(r.doc.programme_slug, r);
    }
  }
  return m;
}
export { TYPE_LABEL } from '../../../../packages/catalogue/src/index.ts';
