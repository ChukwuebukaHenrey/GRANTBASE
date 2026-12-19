// Manual review only. node scripts/hack-club-leads.ts [--stdin] > leads.json
import { fetchHackClub, readEvents, reviewHackClub } from '../apps/worker/src/hack-club.ts';

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--stdin')) throw new Error('Usage: node scripts/hack-club-leads.ts [--stdin]');
  const batch = args.length ? reviewHackClub(await readEvents(process.stdin)) : await fetchHackClub();
  console.log(JSON.stringify(batch, null, 2));
}
