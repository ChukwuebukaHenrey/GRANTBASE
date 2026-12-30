import { readFileSync } from 'node:fs';
import { applicationGuide, evidenceHash } from '../packages/catalogue/src/application-guide.ts';
import type { PublicDoc } from '../packages/catalogue/src/index.ts';

// Only accepts an existing public export. No service role, network or private data.
const rows: {doc:PublicDoc}[] = JSON.parse(readFileSync(process.argv[2] ?? 'apps/site/src/data/catalogue.json','utf8'));
const open = rows.map(row => row.doc).filter(d=>d.status==='published');
if (!open.length) throw new Error('Cannot measure an empty catalogue.');
let steps=0, guided=0, missing=0, checked=0;
const review: string[]=[];
for (const doc of open) {
  const guide = applicationGuide(doc);
  if (guide) {
    steps+=guide.steps.length;
    guided++;
  } else review.push(doc.programme_slug);
  const lines=(doc as PublicDoc & {source_lines?:Record<string,number>}).source_lines;
  for (const fields of [['eligibility'],['benefit','funding'],['fee'],...(doc.deadline_at||doc.deadline_on ? [['deadline']] : [])]) {
    checked++;
    const found = fields.some(f => {
      const line = lines?.[f];
      return (typeof line === 'number' && Number.isInteger(line) && line > 0) ||
        doc.evidence?.some(e => e.field.split('.')[0]===f && evidenceHash(e));
    });
    if (!found) missing++;
  }
}
console.log(JSON.stringify({published:open.length,withGuides:guided,steps,fieldGroups:checked,missingCitations:missing,review},null,2));
if (review.length || missing) process.exitCode=1;
