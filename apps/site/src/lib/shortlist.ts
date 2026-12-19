import { supabase } from './supabase';
import type { PublicDoc } from './data';

// A single long "in" filter can exceed the proxy's URL budget. Follow a stable
// cursor through saves and fetch only a bounded number of public snapshots.
export async function shortlist(memberId: string) {
  const items: Array<{doc: PublicDoc; stage: string}> = [];
  let cursor = '';
  let missing = 0;
  for (;;) {
    let query = supabase.from('save').select('cycle_id,application_stage')
      .eq('member_id', memberId).order('cycle_id').limit(50);
    if (cursor) query = query.gt('cycle_id', cursor);
    const {data: saves, error} = await query;
    if (error) throw error;
    if (!saves.length) break;
    const stages = new Map(saves.map(s => [s.cycle_id, s.application_stage]));
    const {data: records, error: lookup} = await supabase.from('v_public_cycle')
      .select('doc').in('cycle_id', saves.map(s => s.cycle_id));
    if (lookup) throw lookup;
    for (const {doc} of records) items.push({doc, stage: stages.get(doc.cycle_id) ?? 'considering'});
    missing += saves.length - records.length;
    if (saves.length < 50) break;
    const last = saves[saves.length - 1].cycle_id;
    if (!last || last <= cursor) throw new Error('Saved list cursor did not advance');
    cursor = last;
  }
  return {items, missing};
}
