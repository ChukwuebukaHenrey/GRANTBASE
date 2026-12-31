import { applicationGuide } from '../packages/catalogue/src/application-guide.ts';
// Runs in apps/site, after Astro and before Pagefind indexes a release.
import { readFileSync, existsSync } from 'node:fs';
import { cyclePath } from '../packages/catalogue/src/routes.ts';
import { readVersionMeta, type CatalogueRow } from './lib.ts';
import { verifyCatalogue } from './catalogue-report.ts';

const read = (path: string) => readFileSync(path, 'utf8');
const rows: CatalogueRow[] = JSON.parse(read('src/data/catalogue.json'));
const meta = 'dist/catalogue-meta.json';
// The empty site is also built in CI, without database credentials.
if (rows.length || existsSync(meta)) {
  const paths = Array.from(read('dist/sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g), m=>new URL(m[1]).pathname)
    .filter(path=>path.startsWith('/p/'));
  const report = JSON.parse(read(meta));
  verifyCatalogue(rows, report, JSON.parse(read('dist/discover-catalogue.json')), paths, new Date().toISOString());
  let steps = 0;
  for (const {doc,snapshot_hash} of rows) {
    const html = read('dist' + cyclePath(doc) + '.html');
    const { hash, version } = readVersionMeta(html);
    const actions = html.match(/\bdata-step="\d+"/g)?.length ?? 0;
    const guide = applicationGuide(doc);
    const notes = html.match(/\bdata-guide-note\b/g)?.length ?? 0;
    const expected = (guide?.preparation?.length ?? 0) + (guide?.documents?.length ?? 0) + (guide?.beforeFunding?.length ?? 0);
    if (hash !== snapshot_hash || version !== Number(doc.version_id) || actions !== guide?.steps.length ||
        notes !== expected || !html.includes('Before you apply'))
      throw Error('Missing or stale listing instructions: ' + cyclePath(doc));
    steps += actions;
  }
  if (steps !== report.steps) throw Error('Rendered step count disagrees with published report');
  console.log('Verified active catalogue, sitemap, Discover and rendered guides:', rows.length, 'listings,', steps, 'steps');
}
