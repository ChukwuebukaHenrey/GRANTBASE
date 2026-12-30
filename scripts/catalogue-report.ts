import { isDeepStrictEqual } from 'node:util';
import { directoryRow, type DirectoryRow } from '../apps/site/src/lib/directory.ts';
import { applicationGuide } from '../packages/catalogue/src/application-guide.ts';
import { isOpen } from '../packages/catalogue/src/display.ts';
import { cyclePath } from '../packages/catalogue/src/routes.ts';
import type { CatalogueRow } from './lib.ts';

export function catalogueReport(rows: CatalogueRow[], databaseCount: number, built_at: string) {
  if (databaseCount !== rows.length || !Number.isFinite(Date.parse(built_at)))
    throw Error('Database count or build time does not match the active catalogue');
  let steps = 0;
  const guideSizes: Record<string,number> = {};
  const seen = new Set<string>();
  for (const { doc } of rows) {
    const guide = applicationGuide(doc);
    if (seen.has(doc.cycle_id) || !isOpen(doc, built_at) || !guide ||
        !(doc.deadline_at || doc.deadline_on || doc.rolling || doc.open_when_checked))
      throw Error('Duplicate, inactive, or unverified listing: ' + cyclePath(doc));
    seen.add(doc.cycle_id);
    guideSizes[doc.version_id] = guide.steps.length;
    steps += guide.steps.length;
  }
  return { built_at, count: rows.length, with_guides: rows.length, steps, guideSizes };
}

export function verifyCatalogue(rows: CatalogueRow[], report: ReturnType<typeof catalogueReport>,
    directory: DirectoryRow[],
    paths: string[], now: string) {
  const expected = catalogueReport(rows, report.count, now);
  if (!isDeepStrictEqual(expected.guideSizes, report.guideSizes) || expected.with_guides !== report.with_guides || expected.steps !== report.steps ||
      !Number.isFinite(Date.parse(report.built_at)) || Date.parse(report.built_at)>Date.parse(now))
    throw Error('Published catalogue report disagrees with the database export');
  const versions = new Map(rows.map(({doc})=>[cyclePath(doc),JSON.parse(JSON.stringify(directoryRow(doc)))]));
  const matches = (listingPaths: string[]) => listingPaths.length === versions.size &&
    new Set(listingPaths).size === versions.size && listingPaths.every(path => versions.has(path));
  if (!matches(paths) || !matches(directory.map(cyclePath)) ||
      directory.some(doc => !isDeepStrictEqual(versions.get(cyclePath(doc)),doc)))
    throw Error('Discover or sitemap disagrees with approved versions');
}
