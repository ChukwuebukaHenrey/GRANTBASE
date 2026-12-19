import { browse } from '../../../../packages/catalogue/src/index.ts';
import { isOpen } from '../../../../packages/catalogue/src/display.ts';
import { DOCS } from '../lib/data';
import { directoryRow } from '../lib/directory';

// Static file, fetched once on first interaction for catalogues larger than a page.
export function GET() {
  const now = new Date().toISOString();
  return Response.json(browse(DOCS, {}, now).filter(d => isOpen(d, now)).map(directoryRow));
}
