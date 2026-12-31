// Run in the job that built the production site. Missing output must fail the job.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { MARKER } from '../lib/fixture.mjs';

const markers = [MARKER, '/guides/tef-2027', '(TEST)', 'Fixture Foundation', '[TEST FIXTURE]', 'fixture-test.supabase.co', 'e2e-home', 'e2e-inline'];
for (const dir of ['apps/site/dist', 'apps/site/public']) {
  const files = readdirSync(dir, { recursive: true }).filter(file => /\.(html|json|js|txt|xml)$/.test(file));
  if (dir === 'apps/site/dist' && !files.some(file => file.endsWith('.html'))) {
    throw new Error('Missing built HTML in ' + dir);
  }
  for (const file of files) {
    const path = join(dir, file);
    const source = readFileSync(path, 'utf8');
    for (const marker of markers) {
      if (source.includes(marker)) throw new Error('Unexpected fixture marker ' + marker + ' in ' + path);
    }
  }
  console.log('Checked ' + files.length + ' files in ' + dir);
}
