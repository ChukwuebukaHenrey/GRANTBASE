import { createHash } from 'node:crypto';
import type { CatalogueRow } from '../../../scripts/lib.ts';

// Local staff evidence can restore a quotation only if the public snapshot
// pins its exact bytes. All other fields must come from the current view.
export function channelEvidence(rows: CatalogueRow[], excerpts: unknown): CatalogueRow[] {
  if (!Array.isArray(excerpts)) throw new Error('Invalid staff evidence file');
  const byHash = new Map<string, string>();
  for (const text of excerpts) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Invalid evidence text');
    byHash.set(createHash('sha256').update(text).digest('hex'), text);
  }
  return rows.map(({doc, snapshot_hash}) => {
    const evidence = doc.evidence?.map(ref => {
      const quote = ref.quote_hash && byHash.get(ref.quote_hash);
      if (!quote || (ref.quote !== undefined && ref.quote !== quote)) {
        throw new Error('Missing or changed evidence. Refresh the private staff export.');
      }
      return { ...ref, quote };
    });
    return {doc:{...doc, evidence}, snapshot_hash};
  });
}
