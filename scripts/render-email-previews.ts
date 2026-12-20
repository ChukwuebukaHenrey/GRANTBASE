// Local review only. Fixed dates and synthetic rows keep previews reproducible.
// Load artwork from disk so opening a preview never fetches a production asset.
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildEmail } from '../packages/distribution/src/emails.ts';
import { origin, deps, rows } from './email-samples.ts';
mkdirSync('emails/preview', { recursive: true });
for (const row of rows) {
  const m = await buildEmail(row, deps);
  const file = 'emails/preview/' + row.template + (row.payload.frequency === 'daily' ? '_daily' : '');
  writeFileSync(file + '.html', m.html.replaceAll(`src="${origin}/email/`, 'src="../../apps/site/public/email/'));
  writeFileSync(file + '.txt', `Subject: ${m.subject}\n\n${m.text}`);
}
console.log(`Rendered ${rows.length} previews to emails/preview/`);
