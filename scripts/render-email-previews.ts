// Writes every email template, rendered with sample data, to emails/preview/*.html and *.txt for review.
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildEmail } from '../packages/distribution/src/emails.ts';
import type { OutboxRow } from '../packages/distribution/src/dispatch.ts';

const cycles: Record<string, { programme_name: string; label: string; deadline_at: string | null; page_url: string; go_url: string; status: string }> = {
  a: { programme_name: 'Example Foundation Undergraduate Scholarship', label: '2027 intake', deadline_at: '2027-02-12T22:59:00Z', page_url: 'https://grantbase.ng/p/example-foundation-undergraduate-scholarship', go_url: 'https://grantbase.ng/go/a', status: 'published' },
  b: { programme_name: 'Sample Tech Fellowship', label: 'Cohort 5', deadline_at: '2027-02-08T22:59:00Z', page_url: 'https://grantbase.ng/p/sample-tech-fellowship', go_url: 'https://grantbase.ng/go/b', status: 'published' },
  c: { programme_name: 'Demo Agritech Innovation Challenge', label: '2027', deadline_at: null, page_url: 'https://grantbase.ng/p/demo-agritech-innovation-challenge', go_url: 'https://grantbase.ng/go/c', status: 'published' },
};
const deps = { origin: 'https://grantbase.ng', unsubscribeSecret: 'preview', loadCycle: async (id: string) => cycles[id] ?? null };
const rows: OutboxRow[] = [
  { id: 1, channel: 'email', priority: 'P0', recipient: 'ada@example.com', template: 'subscribe_confirm', payload: { token: 'PREVIEWtokenPREVIEW123' } },
  { id: 2, channel: 'email', priority: 'P1', recipient: 'ada@example.com', template: 'deadline_reminder', payload: { cycle_id: 'a', days: 2 } },
  { id: 3, channel: 'email', priority: 'P1', recipient: 'ada@example.com', template: 'cycle_corrected', payload: { cycle_id: 'a' } },
  { id: 4, channel: 'email', priority: 'P1', recipient: 'ada@example.com', template: 'cycle_withdrawn', payload: { cycle_id: 'b' } },
  { id: 5, channel: 'email', priority: 'P3', recipient: 'ada@example.com', template: 'weekly_digest', payload: { week: '9–15 Feb 2027', new: ['a', 'c'], closing: ['b'], sponsor: { name: 'Example Bootcamp', url: 'https://example.com', line: 'Free data analytics bootcamp for final-year students.' } } },
  { id: 6, channel: 'email', priority: 'P2', recipient: 'partner@example.org', template: 'sponsor_report', payload: { campaign_name: 'Example Bootcamp, February', period: '1–28 Feb 2027', report_url: 'https://grantbase.ng/partners/r/xyz', rows: [['Listing views', '4,210'], ['Digest sends', '1,180'], ['Filtered clicks', '312'], ['Unique clickers', '268']] } },
];
mkdirSync('emails/preview', { recursive: true });
for (const r of rows) {
  const m = await buildEmail(r, deps);
  writeFileSync(`emails/preview/${r.template}.html`, m.html);
  writeFileSync(`emails/preview/${r.template}.txt`, `Subject: ${m.subject}\n\n${m.text}`);
}
console.log(`rendered ${rows.length} templates to emails/preview/`);
