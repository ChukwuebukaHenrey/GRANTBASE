import { createHash } from 'node:crypto';
import { listingBoundary } from '../../catalogue/src/index.ts';
import { eligibilityRuleProblems } from '../../catalogue/src/check.ts';
import { screenCatalogue, type CatalogueRow } from '../../../scripts/lib.ts';
import { composePost } from './editorial.ts';
import type { Card, Post } from './types.ts';

export interface Plan {
  due: string;
  validUntil: string;
  origin: string;
  post: Post;
  sources: { id: string; snapshot: string }[];
}

export function planPost(rows: CatalogueRow[], kind: Card['kind'], due: Date, origin: string): Plan {
  const check = screenCatalogue(rows, null);
  if (check.errors.length || check.excluded.length) throw new Error('Not a valid public catalogue selection');
  if (rows.some(row => eligibilityRuleProblems(row.doc).length)) throw new Error('Invalid eligibility rule');
  const post = composePost(rows.map(row => row.doc), kind, due, origin, false);
  if (post.links.length !== rows.length || post.caption.length > 1024) throw new Error('Incomplete selection or caption too long');
  const end = Math.min(...rows.map(row => Date.parse(listingBoundary(row.doc)!)));
  return {
    due: due.toISOString(), validUntil: new Date(end).toISOString(), origin, post,
    sources: rows.map(({doc,snapshot_hash}) => ({id:doc.cycle_id, snapshot:snapshot_hash})),
  };
}

// Pin the entire reviewed post, its public snapshot versions, schedule and exact PNG bytes.
export function reviewId(plan: Plan, png: Buffer) {
  if (png.length < 24 || !png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) || png.length >= 500_000 ||
      png.readUInt32BE(16) !== 1080 || png.readUInt32BE(20) !== 1350) throw new Error('Invalid card asset');
  return createHash('sha256').update(JSON.stringify(plan)).update(png).digest('hex');
}

export function recheck(plan: Plan, png: Buffer, id: string, current: CatalogueRow[], origin: string, now: Date, release: boolean) {
  if (plan.origin !== origin || plan.post.card.demo) throw new Error('Unreviewed package');
  const due = Date.parse(plan.due);
  if (!Number.isFinite(now.getTime()) || !Number.isFinite(due)) throw new Error('Invalid schedule');
  if (release && now.getTime() < due) throw new Error('Not due yet');
  if (now.getTime() >= Math.min(due + 3_600_000, Date.parse(plan.validUntil))) throw new Error('Release window closed. Generate a fresh preview.');
  const rows = plan.sources.map(({ id }) => {
    const row = current.find(r => r.doc.cycle_id === id);
    if (!row) throw new Error('A reviewed listing is no longer public');
    return row;
  });
  const live = planPost(rows, plan.post.card.kind, new Date(Math.max(due, now.getTime())), origin);
  // Compare all facts and wording, including relative deadline language, at the actual handoff.
  live.due = plan.due;
  if (reviewId(live,png) !== id) throw new Error('Listing or copy changed. Review a fresh preview.');
}
